import type { DatabaseSync } from 'node:sqlite'
import { describeRotationChange, parseWeekdays, rotationRuleInputSchema, type RotationRow } from '../lib/rotation.ts'
import { fieldErrors } from '../lib/reservations.ts'
import { ChangeLogKind } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import { log, type Saved } from './availability.ts'

export const ERR_INVALID_ROTATION = msg('error.rotation.invalid')
export const ERR_NO_ROTATION = msg('error.rotation.missing')
const ERR_NO_ZONE = msg('validation.zoneMissing')

type Row = { id: number; zone_id: number | null; zone_name: string | null; pax_min: number | null; pax_max: number | null; weekdays: string | null; minutes: number; updated_at: number; email: string }
const SELECT = 'SELECT r.id, r.zone_id, z.name AS zone_name, r.pax_min, r.pax_max, r.weekdays, r.minutes, r.updated_at, u.email FROM rotation_rules r LEFT JOIN zones z ON z.id = r.zone_id JOIN users u ON u.id = r.updated_by'

const toRow = (r: Row): RotationRow => ({ id: r.id, zoneId: r.zone_id, zoneName: r.zone_name, paxMin: r.pax_min, paxMax: r.pax_max, weekdays: parseWeekdays(r.weekdays), minutes: r.minutes, stamp: { at: r.updated_at, by: r.email } })

// By zone order (rules without zone first), then by party size and days.
export const listRotationRules = (db: DatabaseSync): RotationRow[] =>
  (db.prepare(`${SELECT} ORDER BY z.position IS NOT NULL, z.position, r.zone_id, r.pax_min, r.pax_max, r.weekdays, r.id`).all() as Row[]).map(toRow)

// Creates the rule or, if one with the same restriction exists, updates its minutes; logs the change (kind rule).
export function saveRotationRule(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): Saved {
  const parsed = rotationRuleInputSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_ROTATION, fields: fieldErrors(parsed.error) }
  const { zoneId, paxMin, paxMax, weekdays, minutes } = parsed.data
  const days = weekdays ? weekdays.join(',') : null
  let zoneName: string | null = null
  if (zoneId !== null) {
    const zone = db.prepare('SELECT name FROM zones WHERE id = ?').get(zoneId) as { name: string } | undefined
    if (!zone) return { ok: false, error: ERR_INVALID_ROTATION, fields: { zone: ERR_NO_ZONE } }
    zoneName = zone.name
  }
  const existing = db
    .prepare('SELECT id, minutes FROM rotation_rules WHERE COALESCE(zone_id, 0) = ? AND COALESCE(pax_min, 0) = ? AND COALESCE(pax_max, 0) = ? AND COALESCE(weekdays, \'\') = ?')
    .get(zoneId ?? 0, paxMin ?? 0, paxMax ?? 0, days ?? '') as { id: number; minutes: number } | undefined
  const description = describeRotationChange({ zoneId, zoneName, paxMin, paxMax, weekdays }, existing?.minutes ?? null, minutes)
  if (!description) return { ok: true, changes: 0 }
  db.exec('BEGIN')
  try {
    if (existing) db.prepare('UPDATE rotation_rules SET minutes = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(minutes, now, userId, existing.id)
    else db.prepare('INSERT INTO rotation_rules (zone_id, pax_min, pax_max, weekdays, minutes, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(zoneId, paxMin, paxMax, days, minutes, now, userId)
    log(db, ChangeLogKind.rule, description, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

export function deleteRotationRule(db: DatabaseSync, id: number, userId: number, now = Date.now()): Saved {
  const row = Number.isInteger(id) ? (db.prepare(`${SELECT} WHERE r.id = ?`).get(id) as Row | undefined) : undefined
  if (!row) return { ok: false, error: ERR_NO_ROTATION }
  const r = toRow(row)
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM rotation_rules WHERE id = ?').run(id)
    log(db, ChangeLogKind.rule, describeRotationChange(r, r.minutes, null)!, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}
