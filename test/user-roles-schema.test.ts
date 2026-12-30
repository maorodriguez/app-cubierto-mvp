import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

test('a new user is an administrator and active by default', () => {
  const db = freshDb()
  assert.deepEqual({ ...(db.prepare('SELECT role, active FROM users WHERE id = 1').get() as object) }, { role: 'admin', active: 1 })
})

test('invalid role and status are rejected', () => {
  const db = freshDb()
  const add = (email: string, role: string, active: number) => db.prepare('INSERT INTO users (email, password_hash, role, active) VALUES (?, ?, ?, ?)').run(email, 'h', role, active)
  add('h@x.co', 'host', 1)
  add('i@x.co', 'admin', 0)
  assert.throws(() => add('j@x.co', 'dueño', 1), /CHECK/)
  assert.throws(() => add('k@x.co', 'host', 2), /CHECK/)
})

test('migration 010 is additive: a database at version 9 keeps its data and its users become active administrators', () => {
  const files = readdirSync('migrations').sort()
  assert.equal(files[9], '010_user_roles.sql')
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of files.slice(0, 9)) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x'), (2, 'b@x.co', 'x')")
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  db.exec(`INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES ('${BookingType.reservation}', '5S', 2, '${BookingStatus.upcoming}', '2026-10-19', '20:00', 'telefono', 1, 2, 1)`)
  db.exec(readFileSync(`migrations/${files[9]}`, 'utf8'))
  const rows = db.prepare('SELECT id, role, active FROM users ORDER BY id').all().map((r) => ({ ...r }))
  assert.deepEqual(rows, [{ id: 1, role: 'admin', active: 1 }, { id: 2, role: 'admin', active: 1 }])
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
  assert.deepEqual([n('users'), n('customers'), n('bookings')], [2, 1, 1])
  assert.equal((db.prepare('SELECT created_by FROM bookings').get() as { created_by: number }).created_by, 2) // still attributed
})
