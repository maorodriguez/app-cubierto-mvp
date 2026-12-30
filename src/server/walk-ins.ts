import type { DatabaseSync } from 'node:sqlite'
import { publish } from './events.ts'
import { getBooking } from './bookings.ts'
import { ERR_BLOCKED, isBlocked } from './blocks.ts'
import { DEFAULT_TIMEZONE } from './env.ts'
import { getOccupation } from './floor-plan.ts'
import { timeIn, todayIn } from '../lib/dates.ts'
import type { Occupation } from '../lib/floor-plan.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: Msg }

export const ERR_NO_TABLE = msg('error.table.missing')
export const ERR_OCCUPIED = msg('error.table.occupied')
export const ERR_CAPACITY = msg('error.table.capacity')
export const ERR_PAX = msg('error.walkin.pax')
export const ERR_RELEASE_STALE = msg('error.table.releaseStale')

export function seatWalkIn(
  db: DatabaseSync,
  input: { tableId: string; pax: number; userId: number },
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): Result<{ occupation: Occupation }> {
  const { tableId, pax, userId } = input
  if (!Number.isInteger(pax) || pax < 1) return { ok: false, error: ERR_PAX }
  const table = db.prepare('SELECT max_pax FROM tables WHERE id = ?').get(tableId) as { max_pax: number } | undefined
  if (!table) return { ok: false, error: ERR_NO_TABLE }
  if (isBlocked(db, tableId, now)) return { ok: false, error: ERR_BLOCKED }
  if (pax > table.max_pax) return { ok: false, error: ERR_CAPACITY }
  try {
    db.prepare(
      `INSERT INTO bookings (type, table_id, pax, status, seated_at, date, time, created_by, created_at) VALUES ('${BookingType.walkIn}', ?, ?, '${BookingStatus.seated}', ?, ?, ?, ?, ?)`,
    ).run(tableId, pax, now, todayIn(tz, now), timeIn(tz, now), userId, now)
  } catch (err) {
    // The partial unique index is what guarantees a single active occupancy per table.
    if (/UNIQUE/i.test((err as Error).message)) return { ok: false, error: ERR_OCCUPIED }
    throw err
  }
  const occupation = getOccupation(db, tableId)!
  publish(db, { type: 'table.changed', tableId, occupation })
  publish(db, { type: 'booking.changed', booking: getBooking(db, occupation.bookingId)! })
  return { ok: true, occupation }
}

// Only the party the screen shows is released: a stale screen must not finish the one seated after it.
// `seatedAt` is checked too because an undone walk-in's id is handed to the next one.
export function releaseTable(
  db: DatabaseSync,
  input: { tableId: string; bookingId: number; seatedAt: number | null; userId: number },
  now = Date.now(),
): Result<{ released: boolean }> {
  const { tableId, bookingId, seatedAt, userId } = input
  if (!db.prepare('SELECT 1 FROM tables WHERE id = ?').get(tableId)) return { ok: false, error: ERR_NO_TABLE }
  const active = db.prepare(`SELECT id, seated_at FROM bookings WHERE table_id = ? AND status = '${BookingStatus.seated}'`).get(tableId) as { id: number; seated_at: number | null } | undefined
  if (!active || active.id !== bookingId || active.seated_at !== seatedAt) return { ok: false, error: ERR_RELEASE_STALE }
  db.prepare(`UPDATE bookings SET status = '${BookingStatus.finished}', finished_at = ?, finished_by = ? WHERE id = ?`).run(now, userId, active.id)
  publish(db, { type: 'table.changed', tableId, occupation: null })
  publish(db, { type: 'booking.changed', booking: getBooking(db, active.id)! })
  return { ok: true, released: true }
}
