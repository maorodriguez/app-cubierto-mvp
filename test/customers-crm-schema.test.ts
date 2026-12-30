import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

const add = (db: DatabaseSync, phone: string, extra = '', values = '') =>
  db.prepare(`INSERT INTO customers (name, phone, search, created_at${extra}) VALUES ('Ana', ?, 'ana', 1${values})`).run(phone)

test('vip is 0 by default and rejects values outside 0/1', () => {
  const db = freshDb()
  add(db, '3001111111')
  assert.equal((db.prepare('SELECT vip FROM customers').get() as { vip: number }).vip, 0)
  assert.throws(() => add(db, '3002222222', ', vip', ', 2'), /CHECK/)
  add(db, '3003333333', ', vip', ', 1')
})

test('birthday: invalid format rejected and NULL accepted', () => {
  const db = freshDb()
  add(db, '3001111111')
  add(db, '3002222222', ', birthday', ", '03-14'")
  add(db, '3003333333', ', birthday', ", '12-31'")
  assert.throws(() => add(db, '3004444444', ', birthday', ", '14/03'"), /CHECK/)
  assert.throws(() => add(db, '3005555555', ', birthday', ", '2026-03-14'"), /CHECK/)
  assert.throws(() => add(db, '3006666666', ', birthday', ", '3-14'"), /CHECK/)
})

test('updated_by must be an existing user', () => {
  const db = freshDb()
  add(db, '3001111111')
  db.exec('UPDATE customers SET updated_at = 5, updated_by = 2')
  assert.throws(() => db.exec('UPDATE customers SET updated_by = 999'), /FOREIGN/)
})

test('the migration keeps the customers and adds the email to search', () => {
  // Database at v6 with two customers (one with an email) and a booking; then 007 is applied.
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of ['001_init.sql', '002_notifications.sql', '003_floor_plan.sql', '004_reservations.sql', '005_move_block.sql', '006_availability.sql']) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  }
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO customers (name, phone, email, search, created_at) VALUES ('Ana Pétest', '3001111111', 'Ana@Correo.co', 'ana petest 3001111111', 1)")
  db.exec("INSERT INTO customers (name, phone, search, created_at) VALUES ('Luis', '3002222222', 'luis 3002222222', 1)")
  db.exec(`INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES ('${BookingType.reservation}', '5S', 2, '${BookingStatus.upcoming}', '2026-10-20', '20:00', 'telefono', 1, 1, 1)`)
  db.exec(readFileSync('migrations/007_customers_crm.sql', 'utf8'))
  const rows = db.prepare('SELECT name, vip, birthday, notes, search FROM customers ORDER BY id').all().map((r) => ({ ...r }))
  assert.deepEqual(rows, [
    { name: 'Ana Pétest', vip: 0, birthday: null, notes: null, search: 'ana petest 3001111111 ana@correo.co' },
    { name: 'Luis', vip: 0, birthday: null, notes: null, search: 'luis 3002222222' },
  ])
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE customer_id = 1').get() as { n: number }).n, 1)
})
