import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DatabaseSync } from 'node:sqlite'
import { freshDb } from './helpers.ts'

const schedule = (db: DatabaseSync, kind: string, weekday: number, open: number, start: string | null, end: string | null, by = 1) =>
  db.prepare('INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, 1, ?)').run(kind, weekday, open, start, end, by)

test('kind and weekday out of range are rejected', () => {
  const db = freshDb()
  assert.throws(() => schedule(db, 'otro', 1, 1, '12:00', '22:00'), /CHECK/)
  assert.throws(() => schedule(db, 'atencion', 7, 1, '12:00', '22:00'), /CHECK/)
  assert.throws(() => schedule(db, 'atencion', -1, 1, '12:00', '22:00'), /CHECK/)
  schedule(db, 'atencion', 0, 1, '12:00', '22:00') // Sunday
  schedule(db, 'atencion', 6, 1, '12:00', '22:00') // Saturday
})

test('an open day needs times with start before end', () => {
  const db = freshDb()
  assert.throws(() => schedule(db, 'atencion', 1, 1, null, null), /CHECK/)
  assert.throws(() => schedule(db, 'atencion', 1, 1, '12:00', null), /CHECK/)
  assert.throws(() => schedule(db, 'atencion', 1, 1, '22:00', '12:00'), /CHECK/)
  assert.throws(() => schedule(db, 'atencion', 1, 1, '12:00', '12:00'), /CHECK/)
  schedule(db, 'atencion', 1, 1, '12:00', '22:00')
})

test('a closed day needs no times and open outside 0/1 is rejected', () => {
  const db = freshDb()
  schedule(db, 'reservas', 0, 0, null, null)
  assert.throws(() => schedule(db, 'reservas', 1, 2, null, null), /CHECK/)
})

test('a single row per (kind, weekday); the same day may exist in both schedules', () => {
  const db = freshDb()
  schedule(db, 'atencion', 1, 1, '12:00', '22:00')
  assert.throws(() => schedule(db, 'atencion', 1, 1, '13:00', '21:00'), /UNIQUE/)
  schedule(db, 'reservas', 1, 1, '13:00', '21:00')
})

test('the user in schedules must exist', () => {
  const db = freshDb()
  assert.throws(() => schedule(db, 'atencion', 1, 1, '12:00', '22:00', 999), /FOREIGN/)
})

test('settings has a unique key and requires an existing user', () => {
  const db = freshDb()
  const set = (key: string, by = 1) => db.prepare('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, 90, 1, ?)').run(key, by)
  set('rotation_minutes')
  assert.throws(() => set('rotation_minutes'), /UNIQUE/)
  assert.throws(() => set('anticipation_minutes', 999), /FOREIGN/)
  set('anticipation_minutes')
})

test('config_log: kind outside the set and nonexistent user are rejected', () => {
  const db = freshDb()
  const log = (kind: string, user = 1) => db.prepare("INSERT INTO config_log (kind, action, user_id, created_at) VALUES (?, 'x', ?, 1)").run(kind, user)
  log('horario')
  log('regla')
  assert.throws(() => log('otro'), /CHECK/)
  assert.throws(() => log('horario', 999), /FOREIGN/)
})
