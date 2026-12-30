import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'

type Db = ReturnType<typeof freshDb>

const exception = (db: Db, date: string, open: number, start: string | null, end: string | null, reason: string | null = null, by = 1) =>
  db.prepare('INSERT INTO schedule_exceptions (date, open, start, end, reason, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, 1, ?)').run(date, open, start, end, reason, by)

test('a single exception per date', () => {
  const db = freshDb()
  exception(db, '2026-12-24', 0, null, null, 'Nochebuena')
  assert.throws(() => exception(db, '2026-12-24', 1, '12:00', '16:00'), /UNIQUE|PRIMARY/)
  exception(db, '2026-12-31', 1, '12:00', '16:00')
})

test('a closed day needs no hours and the reason is optional', () => {
  const db = freshDb()
  exception(db, '2026-12-24', 0, null, null)
  exception(db, '2026-12-25', 0, null, null, 'Navidad')
  assert.deepEqual(db.prepare('SELECT reason FROM schedule_exceptions ORDER BY date').all().map((r) => (r as { reason: string | null }).reason), [null, 'Navidad'])
  assert.throws(() => exception(db, '2026-12-26', 2, null, null), /CHECK/)
})

test('an open day needs hours with start before end', () => {
  const db = freshDb()
  assert.throws(() => exception(db, '2026-12-24', 1, null, null), /CHECK/)
  assert.throws(() => exception(db, '2026-12-24', 1, '12:00', null), /CHECK/)
  assert.throws(() => exception(db, '2026-12-24', 1, '16:00', '12:00'), /CHECK/)
  assert.throws(() => exception(db, '2026-12-24', 1, '12:00', '12:00'), /CHECK/)
  exception(db, '2026-12-24', 1, '12:00', '16:00')
})

test('the date must have a date format and the user must exist', () => {
  const db = freshDb()
  assert.throws(() => exception(db, '24/12/2026', 0, null, null), /CHECK/)
  assert.throws(() => exception(db, 'navidad', 0, null, null), /CHECK/)
  assert.throws(() => exception(db, '2026-12-24', 0, null, null, null, 99), /FOREIGN/)
})

test('migration 008 is additive: a database at version 7 keeps its data', () => {
  const files = readdirSync('migrations').sort()
  assert.equal(files[7], '008_schedule_exceptions.sql')
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of files.slice(0, 7)) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES ('atencion', 1, 1, '12:00', '22:00', 1, 1)")
  db.exec("INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('rotation_minutes', 90, 1, 1)")
  db.exec("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('horario', 'x', 1, 1)")
  db.exec(readFileSync(`migrations/${files[7]}`, 'utf8'))
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
  assert.deepEqual([n('users'), n('schedules'), n('settings'), n('config_log'), n('schedule_exceptions')], [1, 1, 1, 1, 0])
})
