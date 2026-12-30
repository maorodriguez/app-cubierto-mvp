import type { DatabaseSync } from 'node:sqlite'
import { checkReservation, reservationWindow, weekdayOf } from '../lib/availability.ts'
import { zoneRejection } from '../lib/zone-hours.ts'
import { zonedToEpoch } from '../lib/block-range.ts'
import { isValidDate, timeIn, todayIn } from '../lib/dates.ts'
import { clashes, rotationFor } from '../lib/rotation.ts'
import type { RotationRule, Rules } from '../lib/availability.ts'
import { fieldErrors, originMsg, reservationEditSchema, reservationSchema, type Reservation } from '../lib/reservations.ts'
import { getRules } from './availability.ts'
import { checkCapacity, zoneOfTable } from './capacity-limits.ts'
import { getBooking, listBookingsByDate } from './bookings.ts'
import { ERR_BLOCKED, blocksDuring, isBlocked } from './blocks.ts'
import { ERR_BLOCKED_CUSTOMER, blockedByPhone, errBlockedCustomer, findOrCreateCustomer } from './customers.ts'
import { DEFAULT_TIMEZONE } from './env.ts'
import { publish } from './events.ts'
import { getOccupation } from './floor-plan.ts'
import { notifyMessage } from './notifications.ts'
import { ERR_OCCUPIED } from './walk-ins.ts'
import { BookingStatus, BookingType, NotificationType } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export type Failure = { ok: false; error: Msg; fields?: Record<string, Msg> }
export type Created = { ok: true; reservation: Reservation } | Failure
export type Changed = Created

export const ERR_INVALID = msg('error.reservation.invalid')
export const ERR_NO_TABLE = msg('error.table.missing')
export const ERR_CAPACITY = msg('error.table.capacity')
export const ERR_PAST = msg('error.reservation.pastDate')
export const ERR_PAST_TIME = msg('error.reservation.pastTime')
export const errTableBusy = (time: string) => msg('error.table.busy', { time })

// Time of the active booking (upcoming or seated) on the same table and day that overlaps `time` within the rotation, or null.
// Only bookings count: walk-ins, cancelled and finished ones do not block the table.
// The earlier of the two bookings holds the table for its own rotation (by party size and zone, else the general one).
function findClash(db: DatabaseSync, q: { tableId: string; date: string; time: string; pax: number; excludeId?: number }, rules: Rules): string | null {
  const taken = db
    .prepare(
      `SELECT id, time, pax FROM bookings WHERE table_id = ? AND date = ? AND type = '${BookingType.reservation}' AND status IN ('${BookingStatus.upcoming}', '${BookingStatus.seated}') ORDER BY time`,
    )
    .all(q.tableId, q.date) as { id: number; time: string; pax: number }[]
  const zoneId = zoneOfTable(db, q.tableId)
  const weekday = weekdayOf(q.date) // both bookings are on the same day
  return taken.find((b) => b.id !== q.excludeId && clashes(b, q, zoneId, rules, weekday))?.time ?? null
}

// The blocks of the table that overlap the time a booking would hold it: from its time for its rotation. Blocks of any other time do not matter.
function blocksForBooking(db: DatabaseSync, rules: Rules, q: { tableId: string; date: string; time: string; pax: number }, now: number, tz: string): number[] {
  const start = zonedToEpoch(q.date, q.time, tz)
  const minutes = rotationFor(rules, { pax: q.pax, zoneId: zoneOfTable(db, q.tableId), weekday: weekdayOf(q.date) })
  return blocksDuring(db, q.tableId, start, start + minutes * 60_000, now)
}
const blockedForBooking = (...a: Parameters<typeof blocksForBooking>): boolean => blocksForBooking(...a).length > 0

const ACTOR = 'Restaurante' // in this change only staff create and cancel bookings

// Validates, rejects overlaps on the same table, saves customer + booking atomically and notifies live.
// Expected errors are returned as a result; only unexpected failures are thrown.
export function createReservation(
  db: DatabaseSync,
  input: unknown,
  userId: number,
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): Created {
  const parsed = reservationSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID, fields: fieldErrors(parsed.error) }
  const r = parsed.data

  // A blacklisted customer (same dialing code + phone, whatever the name) cannot get new reservations; walk-ins and existing bookings are untouched.
  const blocked = blockedByPhone(db, r.customer.countryCode, r.customer.phone)
  if (blocked) {
    const error = blocked.reason ? errBlockedCustomer(blocked.reason) : ERR_BLOCKED_CUSTOMER
    return { ok: false, error, fields: { 'customer.phone': error } }
  }

  const table = db.prepare('SELECT max_pax FROM tables WHERE id = ?').get(r.tableId) as { max_pax: number } | undefined
  if (!table) return { ok: false, error: ERR_NO_TABLE, fields: { tableId: ERR_NO_TABLE } }
  const rules = getRules(db, todayIn(tz, now))
  if (blockedForBooking(db, rules, r, now, tz)) return { ok: false, error: ERR_BLOCKED, fields: { tableId: ERR_BLOCKED } }
  if (r.pax > table.max_pax) return { ok: false, error: ERR_CAPACITY, fields: { pax: ERR_CAPACITY } }
  if (r.date < todayIn(tz, now)) return { ok: false, error: ERR_PAST, fields: { date: ERR_PAST } }
  // New bookings only, whatever the lead time: editing a booking keeps its own rules, and walk-ins do not come through here.
  if (r.date === todayIn(tz, now) && r.time < timeIn(tz, now)) return { ok: false, error: ERR_PAST_TIME, fields: { time: ERR_PAST_TIME } }

  // Availability schedules and rules (if any is configured): closed day, outside hours, anticipation and maximum advance.
  const rejected = checkReservation(rules, { date: r.date, time: r.time }, { date: todayIn(tz, now), time: timeIn(tz, now) })
  if (rejected) return { ok: false, error: rejected.error, fields: { [rejected.field]: rejected.error } }
  const outsideZone = zoneRejection(rules, { date: r.date, time: r.time, zoneId: zoneOfTable(db, r.tableId) })
  if (outsideZone) return { ok: false, error: outsideZone.error, fields: { time: outsideZone.error } }

  // People and booking limits per time slot.
  const full = checkCapacity(db, { date: r.date, time: r.time, pax: r.pax, tableId: r.tableId })
  if (full) return { ok: false, error: full.error, fields: { time: full.error } }

  const clash = findClash(db, { tableId: r.tableId, date: r.date, time: r.time, pax: r.pax }, rules)
  if (clash) return { ok: false, error: errTableBusy(clash) }

  db.exec('BEGIN')
  let id: number
  let customerName: string
  try {
    const { customer } = findOrCreateCustomer(db, r.customer, now)
    customerName = customer.name
    const res = db
      .prepare(
        `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, notes, customer_id, created_by, created_at)
         VALUES ('${BookingType.reservation}', ?, ?, '${BookingStatus.upcoming}', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(r.tableId, r.pax, r.date, r.time, r.origin, r.notes ?? null, customer.id, userId, now)
    id = Number(res.lastInsertRowid)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  const reservation = getBooking(db, id)!
  publish(db, { type: 'booking.changed', booking: reservation })
  notifyMessage(db, NotificationType.created, 'notification.created', { name: customerName, shortDate: r.date, time: r.time, origin: originMsg(r.origin) }, ACTOR, now)
  return { ok: true, reservation }
}

export const ERR_NO_RESERVATION = msg('error.reservation.missing')
export const ERR_NOT_UPCOMING = msg('error.reservation.notUpcoming')
export const ERR_NOT_TODAY = msg('error.reservation.notToday')

type Upcoming = { id: number; table_id: string; date: string }

// Returns the booking if it exists, is of booking type and is still upcoming; otherwise the rejection reason.
function upcoming(db: DatabaseSync, id: number): { ok: true; row: Upcoming } | Failure {
  const row = db.prepare("SELECT id, type, status, table_id, date FROM bookings WHERE id = ?").get(id) as
    | (Upcoming & { type: string; status: string })
    | undefined
  if (!row || row.type !== BookingType.reservation) return { ok: false, error: ERR_NO_RESERVATION }
  if (row.status !== BookingStatus.upcoming) return { ok: false, error: ERR_NOT_UPCOMING }
  return { ok: true, row }
}

// Seats an upcoming booking of today: occupies the table and starts its timer.
export function seatReservation(
  db: DatabaseSync,
  input: { id: number; userId: number },
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): Changed {
  const found = upcoming(db, input.id)
  if (!found.ok) return found
  if (found.row.date !== todayIn(tz, now)) return { ok: false, error: ERR_NOT_TODAY }
  if (isBlocked(db, found.row.table_id, now)) return { ok: false, error: ERR_BLOCKED }
  try {
    db.prepare(`UPDATE bookings SET status = '${BookingStatus.seated}', seated_at = ? WHERE id = ? AND status = '${BookingStatus.upcoming}'`).run(now, input.id)
  } catch (err) {
    // The partial unique index on bookings guarantees a single active occupancy per table.
    if (/UNIQUE/i.test((err as Error).message)) return { ok: false, error: ERR_OCCUPIED }
    throw err
  }
  const reservation = getBooking(db, input.id)!
  publish(db, { type: 'table.changed', tableId: reservation.tableId, occupation: getOccupation(db, reservation.tableId) })
  publish(db, { type: 'booking.changed', booking: reservation })
  return { ok: true, reservation }
}

// Cancels an upcoming booking; it is recorded (who and when) and stops counting for overlaps.
export function cancelReservation(db: DatabaseSync, input: { id: number; userId: number }, now = Date.now()): Changed {
  const found = upcoming(db, input.id)
  if (!found.ok) return found
  db.prepare(`UPDATE bookings SET status = '${BookingStatus.cancelled}', cancelled_at = ?, cancelled_by = ? WHERE id = ? AND status = '${BookingStatus.upcoming}'`).run(
    now,
    input.userId,
    input.id,
  )
  const reservation = getBooking(db, input.id)!
  publish(db, { type: 'booking.changed', booking: reservation })
  notifyMessage(db, NotificationType.cancelled, 'notification.cancelled', { name: reservation.customer?.name ?? msg('notification.unknownCustomer'), shortDate: reservation.date!, time: reservation.time! }, ACTOR, now)
  return { ok: true, reservation }
}

export type DayListing = {
  date: string
  today: string
  items: Reservation[]
  // For the Timeline: the configured rotation, the date's booking hours (with its exception; null if there are none or it is closed)
  // and the restaurant's time zone to convert the walk-ins' times.
  rotationMinutes: number
  rotationRules: RotationRule[] // by party size and zone; the Timeline draws each block with its own rotation
  window: { start: string; end: string } | null
  timezone: string
}

// Bookings and walk-ins of the requested day (or today if the date is missing or invalid).
export function listReservations(
  db: DatabaseSync,
  date: string | undefined,
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): DayListing {
  const today = todayIn(tz, now)
  const day = date && isValidDate(date) ? date : today
  const rules = getRules(db, day)
  const w = reservationWindow(rules, day)
  return {
    date: day,
    today,
    items: listBookingsByDate(db, day),
    rotationMinutes: rules.rotationMinutes,
    rotationRules: rules.rotationRules,
    window: w && w.open ? { start: w.start, end: w.end } : null,
    timezone: tz,
  }
}

export const ERR_BOOKING_STALE = msg('error.booking.stale')
export const ERR_NOT_SEATED = msg('error.table.notOccupied')
export const ERR_SAME_TABLE = msg('error.table.sameTable')

function notifyUpdated(db: DatabaseSync, b: Reservation, now: number) {
  notifyMessage(db, NotificationType.updated, 'notification.updated', { name: b.customer?.name ?? msg('notification.unknownCustomer'), shortDate: b.date!, time: b.time!, table: b.tableId }, ACTOR, now)
}

type Stored = { id: number; type: string; status: string; table_id: string; date: string; time: string; pax: number; origin: string; notes: string | null }

// Edits an upcoming booking replacing date, time, people, table, origin and notes (the customer is not edited).
// Without changes it neither writes nor notifies; it only notifies if date, time, people or table change.
export function updateReservation(
  db: DatabaseSync,
  id: number,
  input: unknown,
  userId: number,
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): Changed {
  const parsed = reservationEditSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID, fields: fieldErrors(parsed.error) }
  const r = parsed.data

  const row = db.prepare('SELECT id, type, status, table_id, date, time, pax, origin, notes FROM bookings WHERE id = ?').get(id) as Stored | undefined
  if (!row || row.type !== BookingType.reservation) return { ok: false, error: ERR_NO_RESERVATION }
  if (row.status !== BookingStatus.upcoming) return { ok: false, error: ERR_NOT_UPCOMING }

  const table = db.prepare('SELECT max_pax FROM tables WHERE id = ?').get(r.tableId) as { max_pax: number } | undefined
  if (!table) return { ok: false, error: ERR_NO_TABLE, fields: { tableId: ERR_NO_TABLE } }
  const tableChanged = r.tableId !== row.table_id
  const timeChanged = r.time !== row.time
  const dateChanged = r.date !== row.date
  const rules = getRules(db, todayIn(tz, now))
  // A booking cannot be moved onto a block, but one that already lies inside a block (it was there first) can still be adjusted
  // on its table as long as it only meets blocks it already met; entering another block is rejected, leaving one is always allowed.
  const meets = tableChanged || dateChanged || timeChanged ? blocksForBooking(db, rules, r, now, tz) : []
  const before = tableChanged || meets.length === 0 ? [] : blocksForBooking(db, rules, { tableId: row.table_id, date: row.date, time: row.time, pax: row.pax }, now, tz)
  if (meets.some((id) => !before.includes(id))) {
    return { ok: false, error: ERR_BLOCKED, fields: { tableId: ERR_BLOCKED } }
  }
  if (r.pax > table.max_pax) return { ok: false, error: ERR_CAPACITY, fields: { pax: ERR_CAPACITY } }
  if (dateChanged && r.date < todayIn(tz, now)) return { ok: false, error: ERR_PAST, fields: { date: ERR_PAST } }

  // Availability rules are only checked if the date or time changes: no retroactive effect.
  if (dateChanged || timeChanged) {
    const rejected = checkReservation(rules, { date: r.date, time: r.time }, { date: todayIn(tz, now), time: timeIn(tz, now) })
    if (rejected) return { ok: false, error: rejected.error, fields: { [rejected.field]: rejected.error } }
  }
  const zoneChanged = tableChanged && zoneOfTable(db, r.tableId) !== zoneOfTable(db, row.table_id)
  // The hours of the table's zone are checked if the date, the time or the zone change.
  if (dateChanged || timeChanged || zoneChanged) {
    const outsideZone = zoneRejection(rules, { date: r.date, time: r.time, zoneId: zoneOfTable(db, r.tableId) })
    if (outsideZone) return { ok: false, error: outsideZone.error, fields: { time: outsideZone.error } }
  }
  const paxChanged = r.pax !== row.pax
  // Capacity limits are checked if the date, time, people or the zone of the table change, not counting the booking being edited.
  // When only the zone changes, no unrestricted limit's count moves, so only the zone limits are consulted.
  if (dateChanged || timeChanged || paxChanged || zoneChanged) {
    const full = checkCapacity(db, { date: r.date, time: r.time, pax: r.pax, tableId: r.tableId, excludeId: id, onlyZoneLimits: !dateChanged && !timeChanged && !paxChanged })
    if (full) return { ok: false, error: full.error, fields: { [dateChanged || timeChanged ? 'time' : paxChanged ? 'pax' : 'tableId']: full.error } }
  }
  const otherChanged = r.origin !== row.origin || (r.notes ?? null) !== row.notes
  if (!tableChanged && !dateChanged && !timeChanged && !paxChanged && !otherChanged) {
    return { ok: true, reservation: getBooking(db, id)! }
  }
  // A change of people can change the rotation the booking holds the table for.
  const rotationChanged =
    paxChanged && rotationFor(rules, { pax: r.pax, zoneId: zoneOfTable(db, r.tableId), weekday: weekdayOf(r.date) }) !==
      rotationFor(rules, { pax: row.pax, zoneId: zoneOfTable(db, row.table_id), weekday: weekdayOf(row.date) })
  if (tableChanged || dateChanged || timeChanged || rotationChanged) {
    const clash = findClash(db, { tableId: r.tableId, date: r.date, time: r.time, pax: r.pax, excludeId: id }, rules)
    if (clash) return { ok: false, error: errTableBusy(clash) }
  }

  db.prepare(
    `UPDATE bookings SET table_id = ?, date = ?, time = ?, pax = ?, origin = ?, notes = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = '${BookingStatus.upcoming}'`,
  ).run(r.tableId, r.date, r.time, r.pax, r.origin, r.notes ?? null, now, userId, id)

  const reservation = getBooking(db, id)!
  publish(db, { type: 'booking.changed', booking: reservation })
  if (tableChanged || dateChanged || timeChanged || paxChanged) notifyUpdated(db, reservation, now)
  return { ok: true, reservation }
}

// Moves a seated group (booking or walk-in) to another free table keeping its start time and its timer.
export function moveBooking(db: DatabaseSync, input: { id: number; seatedAt: number | null; tableId: string; userId: number }, now = Date.now()): Changed {
  const row = db.prepare('SELECT id, type, status, table_id, date, time, pax, seated_at FROM bookings WHERE id = ?').get(input.id) as
    | (Pick<Stored, 'id' | 'type' | 'status' | 'table_id' | 'date' | 'time' | 'pax'> & { seated_at: number | null })
    | undefined
  if (!row) return { ok: false, error: ERR_NO_RESERVATION }
  if (row.status !== BookingStatus.seated) return { ok: false, error: ERR_NOT_SEATED }
  // Same party the screen shows, not the one that got its id (see releaseTable).
  if (row.seated_at !== input.seatedAt) return { ok: false, error: ERR_BOOKING_STALE }

  const dest = db.prepare('SELECT max_pax FROM tables WHERE id = ?').get(input.tableId) as { max_pax: number } | undefined
  if (!dest) return { ok: false, error: ERR_NO_TABLE }
  if (input.tableId === row.table_id) return { ok: false, error: ERR_SAME_TABLE }
  if (isBlocked(db, input.tableId, now)) return { ok: false, error: ERR_BLOCKED }
  if (row.pax > dest.max_pax) return { ok: false, error: ERR_CAPACITY }
  if (db.prepare(`SELECT 1 FROM bookings WHERE table_id = ? AND status = '${BookingStatus.seated}'`).get(input.tableId)) return { ok: false, error: ERR_OCCUPIED }
  if (row.type === BookingType.reservation) {
    const clash = findClash(db, { tableId: input.tableId, date: row.date, time: row.time, pax: row.pax, excludeId: row.id }, getRules(db))
    if (clash) return { ok: false, error: errTableBusy(clash) }
  }

  try {
    db.prepare(`UPDATE bookings SET table_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = '${BookingStatus.seated}'`).run(input.tableId, now, input.userId, row.id)
  } catch (err) {
    // The partial unique index on bookings is the safety net for "one occupancy per table".
    if (/UNIQUE/i.test((err as Error).message)) return { ok: false, error: ERR_OCCUPIED }
    throw err
  }
  const reservation = getBooking(db, row.id)!
  publish(db, { type: 'table.changed', tableId: row.table_id, occupation: null })
  publish(db, { type: 'table.changed', tableId: input.tableId, occupation: getOccupation(db, input.tableId) })
  publish(db, { type: 'booking.changed', booking: reservation })
  if (row.type === BookingType.reservation) notifyUpdated(db, reservation, now)
  return { ok: true, reservation }
}
