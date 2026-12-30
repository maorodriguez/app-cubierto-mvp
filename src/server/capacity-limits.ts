import type { DatabaseSync } from 'node:sqlite'
import { applies, checkLimits, describeLimitChange, limitInputSchema, matches, type CapacityLimit, type LimitKind } from '../lib/capacity-limits.ts'
import { fieldErrors } from '../lib/reservations.ts'
import { log, type Saved } from './availability.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { ChangeLogKind } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export const ERR_INVALID_LIMIT = msg('error.limit.invalid')
export const ERR_NO_LIMIT = msg('error.limit.missing')
const ERR_NO_ZONE = msg('validation.zoneMissing')

type Row = { id: number; kind: LimitKind; weekdays: string | null; date: string | null; start: string; end: string; max: number; zone_id: number | null; pax_min: number | null; pax_max: number | null; zone_name: string | null }

const toLimit = (r: Row): CapacityLimit => ({
  id: r.id,
  kind: r.kind,
  weekdays: r.weekdays === null ? null : r.weekdays.split(',').map(Number),
  date: r.date,
  start: r.start,
  end: r.end,
  max: r.max,
  zoneId: r.zone_id,
  zoneName: r.zone_name,
  paxMin: r.pax_min,
  paxMax: r.pax_max,
})

// The zone name comes along for the texts (listing, messages and tracking).
const SELECT = 'SELECT l.id, l.kind, l.weekdays, l.date, l.start, l.end, l.max, l.zone_id, l.pax_min, l.pax_max, z.name AS zone_name FROM capacity_limits l LEFT JOIN zones z ON z.id = l.zone_id'

// Current limits: day-of-week ones and date ones from today on; weekly first, then by date and time slot.
// Limits for past dates are kept but not listed.
export function listLimits(db: DatabaseSync, today: string): CapacityLimit[] {
  const rows = db
    .prepare(`${SELECT} WHERE l.date IS NULL OR l.date >= ? ORDER BY l.date IS NOT NULL, l.date, l.start, l.end, l.kind, l.id`)
    .all(today) as Row[]
  return rows.map(toLimit)
}

export const listZones = (db: DatabaseSync): { id: number; name: string }[] => db.prepare('SELECT id, name FROM zones ORDER BY position, id').all() as { id: number; name: string }[]

// Creates the limit or, if one with the same type, scope and time slot already exists, updates its maximum; logs the change (kind rule).
export function saveLimit(db: DatabaseSync, input: unknown, userId: number, today: string, now = Date.now()): Saved {
  const parsed = limitInputSchema(today).safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_LIMIT, fields: fieldErrors(parsed.error) }
  const { kind, weekdays, date, start, end, max, zoneId, paxMin, paxMax } = parsed.data
  const days = weekdays ? weekdays.join(',') : null
  let zoneName: string | null = null
  if (zoneId !== null) {
    const zone = db.prepare('SELECT name FROM zones WHERE id = ?').get(zoneId) as { name: string } | undefined
    if (!zone) return { ok: false, error: ERR_INVALID_LIMIT, fields: { zone: ERR_NO_ZONE } }
    zoneName = zone.name
  }
  const existing = db
    .prepare(
      `${SELECT} WHERE l.kind = ? AND COALESCE(l.weekdays, '') = ? AND COALESCE(l.date, '') = ? AND l.start = ? AND l.end = ? AND COALESCE(l.zone_id, 0) = ? AND COALESCE(l.pax_min, 0) = ? AND COALESCE(l.pax_max, 0) = ?`,
    )
    .get(kind, days ?? '', date ?? '', start, end, zoneId ?? 0, paxMin ?? 0, paxMax ?? 0) as Row | undefined
  const description = describeLimitChange({ kind, weekdays, date, start, end, zoneId, zoneName, paxMin, paxMax }, existing?.max ?? null, max)
  if (!description) return { ok: true, changes: 0 }

  db.exec('BEGIN')
  try {
    if (existing) db.prepare('UPDATE capacity_limits SET max = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(max, now, userId, existing.id)
    else {
      db.prepare('INSERT INTO capacity_limits (kind, weekdays, date, start, end, max, zone_id, pax_min, pax_max, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(kind, days, date, start, end, max, zoneId, paxMin, paxMax, now, userId)
    }
    log(db, ChangeLogKind.rule, description, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

export function deleteLimit(db: DatabaseSync, id: number, userId: number, now = Date.now()): Saved {
  const row = Number.isInteger(id) ? (db.prepare(`${SELECT} WHERE l.id = ?`).get(id) as Row | undefined) : undefined
  if (!row) return { ok: false, error: ERR_NO_LIMIT }
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM capacity_limits WHERE id = ?').run(id)
    log(db, ChangeLogKind.rule, describeLimitChange(toLimit(row), row.max, null)!, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

// The zone of a table (null if it does not exist): that of a booking is that of its table.
export const zoneOfTable = (db: DatabaseSync, tableId: string): number | null => ((db.prepare('SELECT zone_id FROM tables WHERE id = ?').get(tableId) as { zone_id: number } | undefined)?.zone_id ?? null)

// Does a booking of `pax` people (on the table `tableId`, which gives its zone) fit at that date and time? Only reads the day's
// bookings if some limit applies to it (`onlyZoneLimits`: only those restricted to a zone, when just the table's zone changes). Non-cancelled bookings count (not walk-ins), excluding the one being edited (`excludeId`).
export function checkCapacity(db: DatabaseSync, r: { date: string; time: string; pax: number; tableId?: string; excludeId?: number; onlyZoneLimits?: boolean }): { error: Msg } | null {
  const zoneId = r.tableId ? zoneOfTable(db, r.tableId) : null
  const candidates = (db.prepare(`${SELECT} WHERE l.date = ? OR l.weekdays IS NOT NULL`).all(r.date) as Row[])
    .map(toLimit)
    .filter((l) => applies(l, r.date) && r.time >= l.start && r.time <= l.end && matches(l, { pax: r.pax, zoneId }) && (!r.onlyZoneLimits || l.zoneId != null))
  if (candidates.length === 0) return null
  const booked = db
    .prepare(
      `SELECT b.time, b.pax, t.zone_id AS zoneId FROM bookings b LEFT JOIN tables t ON t.id = b.table_id WHERE b.type = '${BookingType.reservation}' AND b.date = ? AND b.status <> '${BookingStatus.cancelled}' AND b.id IS NOT ?`,
    )
    .all(r.date, r.excludeId ?? null) as { time: string; pax: number; zoneId: number | null }[]
  return checkLimits(candidates, { ...r, zoneId }, booked)
}
