import type { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_RULES,
  WEEKDAY_ORDER,
  describeExceptionChange,
  describeRuleChange,
  exceptionInputSchema,
  describeScheduleChange,
  rulesInputSchema,
  scheduleInputSchema,
  scheduleOutsideWindow,
  describeSchedule,
  type DateException,
  type DaySchedule,
  type Kind,
  type RuleKey,
  type Rules,
  type WeekSchedule,
} from '../lib/availability.ts'
import { fieldErrors } from '../lib/reservations.ts'
import { parseWeekdays } from '../lib/rotation.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { ChangeLogKind, ScheduleKind } from '../lib/stored-values.ts'
import { msg, type Msg } from '../i18n/core.ts'
import type { Stamp } from '../lib/stamp.ts'
import { stored } from './messages.ts'

export type Failure = { ok: false; error: Msg; fields?: Record<string, Msg>; stale?: true }
export type Saved = { ok: true; changes: number } | Failure

export const ERR_INVALID_SCHEDULE = msg('error.schedule.invalid')
export const ERR_INVALID_RULES = msg('error.rules.invalid')
export const ERR_INVALID_EXCEPTION = msg('error.exception.invalid')
export const ERR_NO_EXCEPTION = msg('error.exception.missing')

const SETTING_KEY: Record<RuleKey, string> = {
  rotationMinutes: 'rotation_minutes',
  anticipationMinutes: 'anticipation_minutes',
  maxAdvanceDays: 'max_advance_days',
}

export function readSchedule(db: DatabaseSync, kind: Kind): WeekSchedule {
  const rows = db.prepare('SELECT weekday, open, start, end FROM schedules WHERE kind = ?').all(kind) as {
    weekday: number
    open: number
    start: string | null
    end: string | null
  }[]
  const week: WeekSchedule = {}
  for (const r of rows) week[r.weekday] = r.open ? { open: true, start: r.start!, end: r.end! } : { open: false }
  return week
}

type ExceptionRow = { date: string; open: number; start: string | null; end: string | null; reason: string | null }

const toException = (r: ExceptionRow): DateException =>
  r.open ? { open: true, start: r.start!, end: r.end!, reason: r.reason } : { open: false, reason: r.reason }

function readException(db: DatabaseSync, date: string): DateException | undefined {
  const r = db.prepare('SELECT date, open, start, end, reason FROM schedule_exceptions WHERE date = ?').get(date) as ExceptionRow | undefined
  return r && toException(r)
}

// Booking intervals of each zone by weekday (only zones that have some).
function readZoneHours(db: DatabaseSync): Rules['zoneHours'] {
  const rows = db.prepare('SELECT s.zone_id, z.name, s.weekdays, s.start, s.end FROM zone_schedules s JOIN zones z ON z.id = s.zone_id').all() as { zone_id: number; name: string; weekdays: string; start: string; end: string }[]
  const hours: Rules['zoneHours'] = {}
  for (const r of rows) {
    const zone = (hours[r.zone_id] ??= { name: r.name, byWeekday: {} })
    for (const d of r.weekdays.split(',').map(Number)) (zone.byWeekday[d] ??= []).push({ start: r.start, end: r.end })
  }
  return hours
}

type Stamps = { service: Partial<Record<number, Stamp>>; bookings: Partial<Record<number, Stamp>>; rules: Partial<Record<RuleKey, Stamp>> }

// Who last saved each stored day and rule value, for the settings screen only: it carries emails, so it stays out of
// getRules, which hosts reach. A deactivated or deleted user still shows.
export function readStamps(db: DatabaseSync): Stamps {
  const stamps: Stamps = { service: {}, bookings: {}, rules: {} }
  const days = db.prepare('SELECT s.kind, s.weekday, s.updated_at AS at, u.email AS email FROM schedules s JOIN users u ON u.id = s.updated_by').all() as { kind: Kind; weekday: number; at: number; email: string }[]
  for (const r of days) stamps[r.kind === ScheduleKind.service ? 'service' : 'bookings'][r.weekday] = { at: r.at, by: r.email }
  const values = db.prepare('SELECT s.key, s.updated_at AS at, u.email AS email FROM settings s JOIN users u ON u.id = s.updated_by').all() as { key: string; at: number; email: string }[]
  for (const key of Object.keys(SETTING_KEY) as RuleKey[]) {
    const r = values.find((v) => v.key === SETTING_KEY[key])
    if (r) stamps.rules[key] = { at: r.at, by: r.email }
  }
  return stamps
}

// Reads the configuration on every operation (few small queries); with no rows, the default values (restricts nothing).
// Date exceptions are only loaded from `today` on: past ones do not affect new bookings.
export function getRules(db: DatabaseSync, today?: string): Rules {
  const settings = new Map(
    (db.prepare('SELECT key, value FROM settings').all() as { key: string; value: number }[]).map((s) => [s.key, s.value] as const),
  )
  const exceptions: Rules['exceptions'] = {}
  if (today) {
    const rows = db.prepare('SELECT date, open, start, end, reason FROM schedule_exceptions WHERE date >= ?').all(today) as ExceptionRow[]
    for (const r of rows) exceptions[r.date] = toException(r)
  }
  return {
    zoneHours: readZoneHours(db),
    rotationRules: (db.prepare('SELECT zone_id, pax_min, pax_max, weekdays, minutes FROM rotation_rules ORDER BY id').all() as { zone_id: number | null; pax_min: number | null; pax_max: number | null; weekdays: string | null; minutes: number }[]).map((r) => ({ zoneId: r.zone_id, paxMin: r.pax_min, paxMax: r.pax_max, weekdays: parseWeekdays(r.weekdays), minutes: r.minutes })),
    service: readSchedule(db, ScheduleKind.service),
    bookings: readSchedule(db, ScheduleKind.bookings),
    exceptions,
    rotationMinutes: settings.get(SETTING_KEY.rotationMinutes) ?? DEFAULT_RULES.rotationMinutes,
    anticipationMinutes: settings.get(SETTING_KEY.anticipationMinutes) ?? DEFAULT_RULES.anticipationMinutes,
    maxAdvanceDays: settings.get(SETTING_KEY.maxAdvanceDays) ?? DEFAULT_RULES.maxAdvanceDays,
  }
}

export function log(db: DatabaseSync, kind: ChangeLogKind, m: Msg, userId: number, now: number) {
  const s = stored(m)
  db.prepare('INSERT INTO config_log (kind, action, key, params, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(kind, s.text, s.key, s.params, userId, now)
}

// Saves a schedule replacing its seven days: writes only what changes and logs one entry per change,
// all in one transaction. Without changes it neither writes nor logs.
export function saveSchedule(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): Saved {
  const parsed = scheduleInputSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_SCHEDULE, fields: fieldErrors(parsed.error) }
  const { kind, days } = parsed.data

  const next: WeekSchedule = {}
  for (const d of days) next[d.weekday] = d.mode === 'none' ? undefined : d.mode === 'closed' ? { open: false } : { open: true, start: d.start!, end: d.end! }

  // Bookings must fit within the opening hours, in both directions.
  const other = readSchedule(db, kind === ScheduleKind.service ? ScheduleKind.bookings : ScheduleKind.service)
  const fields: Record<string, Msg> = {}
  days.forEach((d, i) => {
    const mine = next[d.weekday]
    const bad = kind === ScheduleKind.bookings ? scheduleOutsideWindow(mine, other[d.weekday]) : scheduleOutsideWindow(other[d.weekday], mine)
    if (!bad) return
    fields[`days.${i}.start`] = msg(kind === ScheduleKind.bookings ? 'error.schedule.bookingsInsideService' : 'error.schedule.serviceCoversBookings', { schedule: describeSchedule(other[d.weekday]) })
  })
  if (Object.keys(fields).length > 0) return { ok: false, error: ERR_INVALID_SCHEDULE, fields }

  const current = readSchedule(db, kind)
  let changes = 0
  db.exec('BEGIN')
  try {
    for (const weekday of WEEKDAY_ORDER) {
      const before = current[weekday]
      const after = next[weekday]
      const description = describeScheduleChange(kind, weekday, before, after)
      if (!description) continue
      if (!after) db.prepare('DELETE FROM schedules WHERE kind = ? AND weekday = ?').run(kind, weekday)
      else {
        db.prepare(
          `INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (kind, weekday) DO UPDATE SET open = excluded.open, start = excluded.start, end = excluded.end,
             updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        ).run(kind, weekday, after.open ? 1 : 0, after.open ? after.start : null, after.open ? after.end : null, now, userId)
      }
      log(db, ChangeLogKind.schedule, description, userId, now)
      changes++
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes }
}

// Saves rotation, anticipation and maximum days; logs one entry per value that changes.
export function saveRules(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): Saved {
  const parsed = rulesInputSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_RULES, fields: fieldErrors(parsed.error) }
  const next = parsed.data
  const current = getRules(db)

  let changes = 0
  db.exec('BEGIN')
  try {
    for (const key of ['rotationMinutes', 'anticipationMinutes', 'maxAdvanceDays'] as const) {
      const description = describeRuleChange(key, current[key], next[key])
      if (!description) continue
      const value = next[key]
      if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(SETTING_KEY[key])
      else {
        db.prepare(
          `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        ).run(SETTING_KEY[key], value, now, userId)
      }
      log(db, ChangeLogKind.rule, description, userId, now)
      changes++
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes }
}

// Creates or replaces a date's exception; logs the change (kind schedule) only if something changes.
export function saveException(db: DatabaseSync, input: unknown, userId: number, today: string, now = Date.now()): Saved {
  const parsed = exceptionInputSchema(today).safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_EXCEPTION, fields: fieldErrors(parsed.error) }
  const { date, mode, start, end, reason } = parsed.data
  const after: DateException = mode === 'closed' ? { open: false, reason: reason ?? null } : { open: true, start: start!, end: end!, reason: reason ?? null }
  const before = readException(db, date)
  const description = describeExceptionChange(date, before, after)
  if (!description) return { ok: true, changes: 0 }

  db.exec('BEGIN')
  try {
    db.prepare(
      `INSERT INTO schedule_exceptions (date, open, start, end, reason, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (date) DO UPDATE SET open = excluded.open, start = excluded.start, end = excluded.end, reason = excluded.reason,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(date, after.open ? 1 : 0, after.open ? after.start : null, after.open ? after.end : null, after.reason, now, userId)
    log(db, ChangeLogKind.schedule, description, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

// Removes a date's exception (that date goes back to the weekly schedule) and logs it.
export function deleteException(db: DatabaseSync, date: string, userId: number, now = Date.now()): Saved {
  const before = typeof date === 'string' ? readException(db, date) : undefined
  if (!before) return { ok: false, error: ERR_NO_EXCEPTION }
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM schedule_exceptions WHERE date = ?').run(date)
    log(db, ChangeLogKind.schedule, describeExceptionChange(date, before, undefined)!, userId, now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, changes: 1 }
}

export type ExceptionEntry = DateException & { date: string; upcoming: number }

// Exceptions from today on, from the nearest date to the farthest, with the upcoming bookings already on that day.
export function listExceptions(db: DatabaseSync, today: string): ExceptionEntry[] {
  const rows = db
    .prepare(
      `SELECT e.date, e.open, e.start, e.end, e.reason, COUNT(b.id) AS upcoming
       FROM schedule_exceptions e
       LEFT JOIN bookings b ON b.date = e.date AND b.type = '${BookingType.reservation}' AND b.status = '${BookingStatus.upcoming}'
       WHERE e.date >= ?
       GROUP BY e.date ORDER BY e.date`,
    )
    .all(today) as (ExceptionRow & { upcoming: number })[]
  return rows.map((r) => ({ ...toException(r), date: r.date, upcoming: r.upcoming }))
}
