import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

const addCustomer = (db: DatabaseSync, code: string, phone: string) =>
  db
    .prepare("INSERT INTO customers (name, country_code, phone, search, created_at) VALUES ('Ana', ?, ?, 'ana', 1)")
    .run(code, phone)

test('customers rejects duplicate dial code + phone and accepts the same phone with another dial code', () => {
  const db = freshDb()
  addCustomer(db, '+57', '3001234567')
  assert.throws(() => addCustomer(db, '+57', '3001234567'), /UNIQUE/)
  addCustomer(db, '+52', '3001234567')
})

test('the default dial code is +57', () => {
  const db = freshDb()
  db.exec("INSERT INTO customers (name, phone, search, created_at) VALUES ('Luis', '3000000000', 'luis', 1)")
  assert.equal((db.prepare('SELECT country_code AS c FROM customers').get() as { c: string }).c, '+57')
})

test('origin outside the set is rejected and the six values are accepted', () => {
  const db = freshDb()
  const insert = (origin: string | null) =>
    db
      .prepare(`INSERT INTO bookings (type, table_id, pax, status, date, time, origin, created_by, created_at) VALUES ('${BookingType.reservation}', '1S', 2, '${BookingStatus.upcoming}', '2026-10-20', '20:00', ?, 1, 1)`)
      .run(origin)
  assert.throws(() => insert('paloma'))
  for (const o of ['telefono', 'instagram', 'web', 'google', 'metaads', 'restaurante']) insert(o)
})

test('nonexistent customer_id is rejected', () => {
  const db = freshDb()
  assert.throws(() =>
    db.exec(`INSERT INTO bookings (type, table_id, pax, status, customer_id, created_by, created_at) VALUES ('${BookingType.reservation}', '1S', 2, '${BookingStatus.upcoming}', 999, 1, 1)`),
  )
})

test('the migration fills date and time of existing walk-ins', () => {
  // Database at v3 with a seated walk-in at 2026-10-20 02:30 UTC (21:30 on the 19th in Bogotá), then 004 is applied.
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of ['001_init.sql', '002_notifications.sql', '003_floor_plan.sql']) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  const seatedAt = Date.UTC(2026, 9, 20, 2, 30)
  db.prepare(`INSERT INTO bookings (type, table_id, pax, status, seated_at, created_by, created_at) VALUES ('${BookingType.walkIn}', '1S', 2, '${BookingStatus.seated}', ?, 1, ?)`).run(seatedAt, seatedAt)
  db.exec(readFileSync('migrations/004_reservations.sql', 'utf8'))
  const row = db.prepare('SELECT date, time FROM bookings').get() as { date: string; time: string }
  assert.deepEqual({ ...row }, { date: '2026-10-19', time: '21:30' })
})
