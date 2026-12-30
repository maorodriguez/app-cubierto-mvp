import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'

type Db = ReturnType<typeof freshDb>

const limit = (db: Db, o: { kind?: string; weekdays?: string | null; date?: string | null; start?: string; end?: string; max?: number; by?: number } = {}) =>
  db
    .prepare('INSERT INTO capacity_limits (kind, weekdays, date, start, end, max, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
    .run(o.kind ?? 'personas', o.weekdays === undefined ? (o.date ? null : '1,2,3,4,5') : o.weekdays, o.date ?? null, o.start ?? '20:00', o.end ?? '22:00', o.max ?? 40, o.by ?? 1)

test('exactly one of days of the week or date', () => {
  const db = freshDb()
  limit(db) // days
  limit(db, { date: '2026-12-24', weekdays: null }) // date
  assert.throws(() => limit(db, { weekdays: null, date: null, start: '10:00' }), /CHECK/) // none
  assert.throws(() => limit(db, { weekdays: '1,2', date: '2026-12-24', start: '11:00' }), /CHECK/) // both
})

test('format of the days list and the date', () => {
  const db = freshDb()
  limit(db, { weekdays: '0', start: '10:00' })
  limit(db, { weekdays: '0,6', start: '11:00' })
  limit(db, { weekdays: '1,2,3,4,5,6,0', start: '12:00' })
  for (const bad of ['7', 'a', '1,', ',1', '', '1;2']) assert.throws(() => limit(db, { weekdays: bad, start: '13:00' }), /CHECK/, bad)
  for (const bad of ['24/12/2026', 'navidad', '']) assert.throws(() => limit(db, { weekdays: null, date: bad }), /CHECK/, bad)
})

test('time slot with start before end and maximum greater than zero', () => {
  const db = freshDb()
  assert.throws(() => limit(db, { start: '22:00', end: '20:00' }), /CHECK/)
  assert.throws(() => limit(db, { start: '20:00', end: '20:00' }), /CHECK/)
  assert.throws(() => limit(db, { max: 0 }), /CHECK/)
  assert.throws(() => limit(db, { max: -3 }), /CHECK/)
  limit(db, { max: 1 })
})

test('unknown kind and nonexistent user are rejected', () => {
  const db = freshDb()
  assert.throws(() => limit(db, { kind: 'mesas' }), /CHECK/)
  assert.throws(() => limit(db, { by: 99 }), /FOREIGN/)
  limit(db, { kind: 'reservas' })
})

test('unique index per kind, scope and time slot (also with null values)', () => {
  const db = freshDb()
  limit(db)
  assert.throws(() => limit(db, { max: 50 }), /UNIQUE/) // same weekly limit
  limit(db, { kind: 'reservas' }) // another kind
  limit(db, { weekdays: '1,2,3,4' }) // other days
  limit(db, { start: '19:00' }) // another time slot
  limit(db, { weekdays: null, date: '2026-12-24' })
  assert.throws(() => limit(db, { weekdays: null, date: '2026-12-24', max: 9 }), /UNIQUE/) // same date
  limit(db, { weekdays: null, date: '2026-12-25' })
})

test('migration 009 is additive: a database at version 8 keeps its data', () => {
  const files = readdirSync('migrations').sort()
  assert.equal(files[8], '009_capacity_limits.sql')
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of files.slice(0, 8)) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES ('atencion', 1, 1, '12:00', '22:00', 1, 1)")
  db.exec("INSERT INTO schedule_exceptions (date, open, start, end, reason, updated_at, updated_by) VALUES ('2026-12-24', 0, NULL, NULL, 'x', 1, 1)")
  db.exec("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('horario', 'x', 1, 1)")
  db.exec(readFileSync(`migrations/${files[8]}`, 'utf8'))
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
  assert.deepEqual([n('users'), n('schedules'), n('schedule_exceptions'), n('config_log'), n('capacity_limits')], [1, 1, 1, 1, 0])
})
