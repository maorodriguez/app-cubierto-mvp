import type { DatabaseSync } from 'node:sqlite'
import { describeZoneHoursChange, zoneHoursInputSchema, type ZoneHoursRow } from '../lib/zone-hours.ts'
import { fieldErrors } from '../lib/reservations.ts'
import { ChangeLogKind } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import { log, type Saved } from './availability.ts'

export const ERR_INVALID_ZONE_HOURS = msg('error.zoneHours.invalid')
export const ERR_NO_ZONE_HOURS = msg('error.zoneHours.missing')
const ERR_NO_ZONE = msg('validation.zoneMissing')

type Row = { id: number; zone_id: number; zone_name: string; weekdays: string; start: string; end: string; updated_at: number; email: string }
const SELECT = 'SELECT s.id, s.zone_id, z.name AS zone_name, s.weekdays, s.start, s.end, s.updated_at, u.email FROM zone_schedules s JOIN zones z ON z.id = s.zone_id JOIN users u ON u.id = s.updated_by'

const toRow = (r: Row): ZoneHoursRow => ({ id: r.id, zoneId: r.zone_id, zoneName: r.zone_name, weekdays: r.weekdays.split(',').map(Number), start: r.start, end: r.end, stamp: { at: r.updated_at, by: r.email } })

// By zone order, then by start time.
export const listZoneHours = (db: DatabaseSync): ZoneHoursRow[] => (db.prepare(`${SELECT} ORDER BY z.position, z.id, s.start, s.end, s.id`).all() as Row[]).map(toRow)

// Adds an interval for a zone and some weekdays; the same interval again changes nothing. Logs the creation (kind schedule).
export function saveZoneHours(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): Saved {
  const parsed = zoneHoursInputSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_ZONE_HOURS, fields: fieldErrors(parsed.error) }
  const { zoneId, weekdays, start, end } = parsed.data
  const zone = db.prepare('SELECT name FROM zones WHERE id = ?').get(zoneId) as { name: string } | undefined
  if (!zone) return { ok: false, error: ERR_INVALID_ZONE_HOURS, fields: { zone: ERR_NO_ZONE } }
  const days = weekdays.join(',')
  if (db.prepare('SELECT 1 FROM zone_schedules WHERE zone_id = ? AND weekdays = ? AND start = ? AND end = ?').get(zoneId, days, start, end)) return { ok: true, changes: 0 }
  db.exec('BEGIN')
  try {
    db.prepare('INSERT INTO zone_schedules (zone_id, weekdays, start, end, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)').run(zoneId, days, start, end, now, userId)
    log(db, ChangeLogKind.schedule, describeZoneHoursChange(zone.name, weekdays, { start, end }, true), userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

export function deleteZoneHours(db: DatabaseSync, id: number, userId: number, now = Date.now()): Saved {
  const row = Number.isInteger(id) ? (db.prepare(`${SELECT} WHERE s.id = ?`).get(id) as Row | undefined) : undefined
  if (!row) return { ok: false, error: ERR_NO_ZONE_HOURS }
  const r = toRow(row)
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM zone_schedules WHERE id = ?').run(id)
    log(db, ChangeLogKind.schedule, describeZoneHoursChange(r.zoneName, r.weekdays, r, false), userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}
