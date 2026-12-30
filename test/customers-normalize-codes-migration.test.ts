import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { blockedByPhone, findOrCreateCustomer, createCustomer } from '../src/server/customers.ts'

const FILE = '021_normalize_country_codes.sql'

// A database at version 020 (before the migration), with the helper user.
function before() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) if (f < FILE) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  return db
}
const migrate = (db: DatabaseSync) => db.exec(readFileSync(`migrations/${FILE}`, 'utf8'))
const add = (db: DatabaseSync, id: number, name: string, code: string, phone: string, extra = '', createdAt = id * 100) =>
  db.exec(`INSERT INTO customers (id, name, country_code, phone, search, created_at) VALUES (${id}, '${name}', '${code}', '${phone}', '${name.toLowerCase()} ${phone}', ${createdAt})${extra ? `; UPDATE customers SET ${extra} WHERE id = ${id}` : ''}`)
const book = (db: DatabaseSync, id: number, customerId: number, table: string) =>
  db.exec(`INSERT INTO bookings (id, type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES (${id}, 'reserva', '${table}', 2, 'proxima', '2026-10-25', '20:00', 'telefono', ${customerId}, 1, 1)`)
const rows = (db: DatabaseSync) => db.prepare('SELECT id, country_code AS code, phone, blocked, vip, email FROM customers ORDER BY id').all().map((r) => ({ ...r }))

test('without collision the code is rewritten, others untouched, and the blacklist then works', () => {
  const db = before()
  add(db, 1, 'Ana', '+057', '3001111111', "blocked = 1, blocked_reason = 'Abuso', blocked_at = 5, blocked_by = 1")
  add(db, 2, 'Luis', '+0057', '3002222222')
  add(db, 3, 'Marta', '+52', '5512345678')
  add(db, 4, 'Cero', '+00', '3004444444')
  migrate(db)
  assert.deepEqual(rows(db).map((r) => [r.id, r.code]), [[1, '+57'], [2, '+57'], [3, '+52'], [4, '+0']])
  assert.deepEqual(blockedByPhone(db, '+57', '3001111111'), { id: 1, reason: 'Abuso' })
  assert.equal(blockedByPhone(db, '+57', '3002222222'), null)
  assert.equal(findOrCreateCustomer(db, { name: 'Ana', countryCode: '+57', phone: '3001111111' }).created, false) // reused, not a new unblocked customer
  assert.equal(createCustomer(db, { name: 'Otra', countryCode: '+057', phone: '3002222222' }, 1).ok, false) // duplicate check sees the old row
})

test('with a collision the oldest survives, bookings and tags move, blacklist and VIP are inherited, data is filled', () => {
  const db = before()
  add(db, 1, 'Ana', '+57', '3001111111', "email = NULL")
  add(db, 2, 'Ana B', '+057', '3001111111', "blocked = 1, blocked_reason = 'Abuso', blocked_at = 7, blocked_by = 1, vip = 1, email = 'ana@x.co', birthday = '03-14', notes = 'Mesa tranquila'")
  add(db, 3, 'Ana C', '+0057', '3001111111')
  add(db, 4, 'Luis', '+57', '3002222222')
  db.exec("INSERT INTO tags (id, name, name_key, created_at) VALUES (1, 'Prensa', 'prensa', 1), (2, 'Local', 'local', 1)")
  db.exec('INSERT INTO customer_tags VALUES (1, 1), (2, 1), (2, 2), (3, 2), (4, 1)')
  book(db, 1, 1, '5S')
  book(db, 2, 2, '6S')
  book(db, 3, 3, '7S')
  book(db, 4, 4, '1S')
  migrate(db)
  assert.deepEqual(rows(db), [
    { id: 1, code: '+57', phone: '3001111111', blocked: 1, vip: 1, email: 'ana@x.co' },
    { id: 4, code: '+57', phone: '3002222222', blocked: 0, vip: 0, email: null },
  ])
  const ana = db.prepare('SELECT name, blocked_reason AS reason, blocked_at AS at, blocked_by AS by, birthday, notes, search FROM customers WHERE id = 1').get() as Record<string, unknown>
  assert.deepEqual({ ...ana }, { name: 'Ana', reason: 'Abuso', at: 7, by: 1, birthday: '03-14', notes: 'Mesa tranquila', search: 'ana 3001111111 ana@x.co' })
  assert.deepEqual(db.prepare('SELECT id, customer_id FROM bookings ORDER BY id').all().map((r) => ({ ...r })), [{ id: 1, customer_id: 1 }, { id: 2, customer_id: 1 }, { id: 3, customer_id: 1 }, { id: 4, customer_id: 4 }])
  assert.deepEqual(db.prepare('SELECT customer_id, tag_id FROM customer_tags ORDER BY customer_id, tag_id').all().map((r) => ({ ...r })), [
    { customer_id: 1, tag_id: 1 }, { customer_id: 1, tag_id: 2 }, { customer_id: 4, tag_id: 1 },
  ])
  assert.deepEqual(blockedByPhone(db, '+57', '3001111111'), { id: 1, reason: 'Abuso' })
  assert.equal(findOrCreateCustomer(db, { name: 'Ana', countryCode: '+57', phone: '3001111111' }).customer.id, 1)
})

test('a survivor that is already blacklisted keeps its own reason; an empty base migrates', () => {
  const db = before()
  migrate(db) // nothing to do
  add(db, 1, 'Ana', '+57', '3001111111', "blocked = 1, blocked_reason = 'Primero', blocked_at = 1, blocked_by = 1")
  add(db, 2, 'Ana B', '+057', '3001111111', "blocked = 1, blocked_reason = 'Segundo', blocked_at = 2, blocked_by = 1")
  migrate(db)
  assert.deepEqual(db.prepare('SELECT id, blocked_reason AS reason FROM customers').all().map((r) => ({ ...r })), [{ id: 1, reason: 'Primero' }])
})

test('the survivor can be the old row with an odd code: it is rewritten and absorbs the newer duplicate and its bookings', () => {
  const db = before()
  add(db, 1, 'Ana', '+057', '3001111111')
  add(db, 2, 'Ana B', '+57', '3001111111', "blocked = 1, blocked_reason = 'Abuso', blocked_at = 9, blocked_by = 1")
  book(db, 1, 2, '5S')
  migrate(db)
  assert.deepEqual(rows(db).map((r) => [r.id, r.code, r.blocked]), [[1, '+57', 1]])
  assert.deepEqual(db.prepare('SELECT customer_id FROM bookings').all().map((r) => ({ ...r })), [{ customer_id: 1 }])
  assert.deepEqual(blockedByPhone(db, '+57', '3001111111'), { id: 1, reason: 'Abuso' })
})

test('+0, +00 and +0000 with the same phone merge into +0', () => {
  const db = before()
  add(db, 1, 'A', '+0', '3001111111')
  add(db, 2, 'B', '+00', '3001111111')
  add(db, 3, 'C', '+0000', '3001111111')
  migrate(db)
  assert.deepEqual(rows(db).map((r) => [r.id, r.code]), [[1, '+0']])
})

test('values that do not start with "+0<digit>" are left alone (legacy "57" does not become "+7")', () => {
  const db = before()
  add(db, 1, 'A', '57', '3001111111')
  add(db, 2, 'B', '+57', '3002222222')
  migrate(db)
  assert.deepEqual(rows(db).map((r) => [r.id, r.code]), [[1, '57'], [2, '+57']])
})

test('a blacklisted survivor without a reason takes the reason, who and when of a duplicate that has one', () => {
  const db = before()
  add(db, 1, 'Ana', '+57', '3001111111', 'blocked = 1, blocked_at = 1, blocked_by = 1')
  add(db, 2, 'Ana B', '+057', '3001111111', "blocked = 1, blocked_reason = 'Abuso', blocked_at = 8, blocked_by = 1")
  migrate(db)
  assert.deepEqual(db.prepare('SELECT blocked, blocked_reason AS reason, blocked_at AS at FROM customers').all().map((r) => ({ ...r })), [{ blocked: 1, reason: 'Abuso', at: 8 }])
})

test('running the migration again on migrated data changes nothing', () => {
  const db = before()
  add(db, 1, 'Ana', '+057', '3001111111', "blocked = 1, blocked_reason = 'Abuso', blocked_at = 5, blocked_by = 1, vip = 1")
  add(db, 2, 'Ana B', '+57', '3001111111')
  add(db, 3, 'Luis', '+0057', '3002222222')
  add(db, 4, 'Marta', '+52', '5512345678')
  book(db, 1, 2, '5S')
  migrate(db)
  const snapshot = JSON.stringify([db.prepare('SELECT * FROM customers ORDER BY id').all(), db.prepare('SELECT * FROM bookings').all(), db.prepare('SELECT * FROM customer_tags').all()])
  migrate(db)
  assert.equal(JSON.stringify([db.prepare('SELECT * FROM customers ORDER BY id').all(), db.prepare('SELECT * FROM bookings').all(), db.prepare('SELECT * FROM customer_tags').all()]), snapshot)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_temp_master WHERE name = 'cc_map'").get()!.n, 0)
})
