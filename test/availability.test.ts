import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields } from './helpers.ts'
import { DEFAULT_RULES } from '../src/lib/availability.ts'
import { getRules, saveRules, saveSchedule } from '../src/server/availability.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
type Day = { mode: 'none' | 'closed' | 'open'; start?: string; end?: string }

// Monday to Sunday in screen order (weekday 1..6, 0).
const ORDER = [1, 2, 3, 4, 5, 6, 0]
const days = (over: Record<number, Day> = {}) => ORDER.map((weekday) => ({ weekday, ...(over[weekday] ?? { mode: 'none' }) }))
const sched = (db: Db, kind: ScheduleKind, over: Record<number, Day> = {}, userId = 1, now = 1000) =>
  saveSchedule(db, { kind, days: days(over) }, userId, now)
const rules = (db: Db, over: Record<string, unknown> = {}, userId = 1, now = 1000) =>
  saveRules(db, { rotationMinutes: 120, anticipationMinutes: 0, maxAdvanceDays: null, ...over }, userId, now)
const log = (db: Db) => db.prepare('SELECT kind, action, user_id, created_at FROM config_log ORDER BY id').all().map((r) => ({ ...r }))
const count = (db: Db, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
const open = (start: string, end: string): Day => ({ mode: 'open', start, end })

test('unconfigured: default values', () => {
  assert.deepEqual(getRules(freshDb()), DEFAULT_RULES)
})

test('save and re-read service hours', () => {
  const db = freshDb()
  assert.deepEqual(sched(db, ScheduleKind.service, { 1: open('12:00', '23:30') }), { ok: true, changes: 1 })
  assert.deepEqual(getRules(db).service, { 1: { open: true, start: '12:00', end: '23:30' } })
  assert.deepEqual(getRules(db).bookings, {})
})

test('a closed day is saved without times and undefined deletes the row', () => {
  const db = freshDb()
  sched(db, ScheduleKind.bookings, { 0: { mode: 'closed' }, 1: open('12:00', '22:00') })
  assert.deepEqual(getRules(db).bookings, { 0: { open: false }, 1: { open: true, start: '12:00', end: '22:00' } })
  assert.deepEqual({ ...(db.prepare('SELECT start, end FROM schedules WHERE weekday = 0').get() as object) }, { start: null, end: null })
  sched(db, ScheduleKind.bookings, { 1: open('12:00', '22:00') }) // Sunday goes back to undefined
  assert.deepEqual(getRules(db).bookings, { 1: { open: true, start: '12:00', end: '22:00' } })
  assert.equal(count(db, 'schedules'), 1)
})

test('start after end is rejected and nothing changes', () => {
  const db = freshDb()
  const res = sched(db, ScheduleKind.service, { 1: open('22:00', '12:00') })
  assert.ok(!res.ok)
  assert.equal(es(res.fields?.['days.0.start']), 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(count(db, 'schedules'), 0)
  assert.equal(count(db, 'config_log'), 0)
})

test('bookings cannot go outside service hours', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 2: open('12:00', '22:00') })
  const res = sched(db, ScheduleKind.bookings, { 2: open('11:00', '23:00') })
  assert.ok(!res.ok)
  assert.match(es(res.fields?.['days.1.start']), /dentro del horario de atención \(12:00 - 22:00\)/)
  assert.equal(sched(db, ScheduleKind.bookings, { 2: open('13:00', '21:00') }).ok, true)
  assert.equal(sched(db, ScheduleKind.bookings, { 2: open('13:00', '21:00'), 3: open('10:00', '11:00') }).ok, true) // Wednesday with no service hours defined: no restriction
})

test('closed service hours do not allow open bookings that day', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 0: { mode: 'closed' } })
  const res = sched(db, ScheduleKind.bookings, { 0: open('12:00', '14:00') })
  assert.ok(!res.ok)
  assert.match(es(res.fields?.['days.6.start']), /cerrado/)
})

test('service hours cannot end up shorter than bookings', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 3: open('11:00', '23:00') })
  sched(db, ScheduleKind.bookings, { 3: open('12:00', '22:00') })
  const res = sched(db, ScheduleKind.service, { 3: open('13:00', '21:00') })
  assert.ok(!res.ok)
  assert.match(es(res.fields?.['days.2.start']), /no cubre el horario de reservas \(12:00 - 22:00\)/)
  assert.deepEqual(getRules(db).service[3], { open: true, start: '11:00', end: '23:00' })
  assert.equal(sched(db, ScheduleKind.service, { 3: open('12:00', '22:00') }).ok, true)
})

test('no changes: nothing is written or logged', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 1: open('12:00', '22:00') }, 1, 1000)
  const before = log(db).length
  assert.deepEqual(sched(db, ScheduleKind.service, { 1: open('12:00', '22:00') }, 2, 5000), { ok: true, changes: 0 })
  assert.equal(log(db).length, before)
  assert.equal((db.prepare('SELECT updated_by AS u, updated_at AS t FROM schedules').get() as { u: number; t: number }).u, 1)
})

test('one log entry per changed day, with text, user and time', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 1: open('12:00', '22:00'), 2: open('12:00', '22:00'), 3: open('12:00', '22:00') }, 1, 1000)
  assert.equal(count(db, 'config_log'), 3)
  sched(db, ScheduleKind.service, { 1: open('12:00', '23:30'), 2: open('12:00', '22:00'), 3: { mode: 'closed' } }, 2, 2000)
  assert.deepEqual(log(db).slice(3), [
    { kind: 'horario', action: 'Horario de atención · lunes: 12:00 - 22:00 → 12:00 - 23:30', user_id: 2, created_at: 2000 },
    { kind: 'horario', action: 'Horario de atención · miércoles: 12:00 - 22:00 → cerrado', user_id: 2, created_at: 2000 },
  ])
})

test('stores who and when on each row', () => {
  const db = freshDb()
  sched(db, ScheduleKind.service, { 1: open('12:00', '22:00') }, 2, 7000)
  assert.deepEqual({ ...(db.prepare('SELECT updated_by AS u, updated_at AS t FROM schedules').get() as object) }, { u: 2, t: 7000 })
})

test('rules: save, re-read and log', () => {
  const db = freshDb()
  assert.deepEqual(rules(db, { rotationMinutes: 90, anticipationMinutes: 60, maxAdvanceDays: 30 }, 2, 3000), { ok: true, changes: 3 })
  const r = getRules(db)
  assert.deepEqual({ rot: r.rotationMinutes, ant: r.anticipationMinutes, max: r.maxAdvanceDays }, { rot: 90, ant: 60, max: 30 })
  assert.deepEqual(log(db), [
    { kind: 'regla', action: 'Rotación: 120 → 90 min', user_id: 2, created_at: 3000 },
    { kind: 'regla', action: 'Anticipación mínima: 0 → 1 hora', user_id: 2, created_at: 3000 },
    { kind: 'regla', action: 'Máximo de días de antelación: sin límite → 30 días', user_id: 2, created_at: 3000 },
  ])
})

test('invalid rules: one message per field and nothing changes', () => {
  const db = freshDb()
  const res = rules(db, { rotationMinutes: 10, anticipationMinutes: -5, maxAdvanceDays: 0 })
  assert.ok(!res.ok)
  assert.deepEqual(Object.keys(res.fields!).sort(), ['anticipationMinutes', 'maxAdvanceDays', 'rotationMinutes'])
  assert.equal(count(db, 'settings'), 0)
  assert.equal(count(db, 'config_log'), 0)
})

test('removing the maximum days deletes the value and is logged', () => {
  const db = freshDb()
  rules(db, { maxAdvanceDays: 30 })
  assert.deepEqual(rules(db, { maxAdvanceDays: null }, 1, 2000), { ok: true, changes: 1 })
  assert.equal(getRules(db).maxAdvanceDays, null)
  assert.equal(log(db).at(-1)?.action, 'Máximo de días de antelación: 30 → sin límite')
})

test('saving the default values over nothing does not log and going back to the default value does', () => {
  const db = freshDb()
  assert.deepEqual(rules(db), { ok: true, changes: 0 })
  rules(db, { rotationMinutes: 90 })
  assert.deepEqual(rules(db, { rotationMinutes: 120 }, 1, 2000), { ok: true, changes: 1 })
  assert.equal(getRules(db).rotationMinutes, 120)
})

test('non-object inputs are rejected without throwing', () => {
  const db = freshDb()
  assert.equal(saveSchedule(db, null, 1).ok, false)
  assert.equal(saveSchedule(db, { kind: 'x', days: [] }, 1).ok, false)
  assert.equal(saveRules(db, 'hola', 1).ok, false)
})
