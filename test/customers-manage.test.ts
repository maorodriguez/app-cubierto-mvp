import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import {
  ERR_DUP_PHONE,
  ERR_INVALID_CUSTOMER,
  ERR_NO_CUSTOMER,
  createCustomer,
  findOrCreateCustomer,
  getCustomer,
  searchCustomers,
  setCustomerVip,
  updateCustomer,
} from '../src/server/customers.ts'
import { createReservation } from '../src/server/reservations.ts'

type Db = ReturnType<typeof freshDb>
const NOW = Date.UTC(2026, 9, 19, 15, 0)
const form = (over: Record<string, unknown> = {}) => ({ name: 'Ana Pétest', countryCode: '+57', phone: '300 123-4567', ...over })
const create = (db: Db, over: Record<string, unknown> = {}, userId = 1, now = 1000) => createCustomer(db, form(over), userId, now)
const count = (db: Db) => (db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n
const row = (db: Db, id: number) => db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown>

test('create with all the data', () => {
  const db = freshDb()
  const res = create(db, { email: 'ana@correo.co', birthday: '03-14', notes: 'Mesa tranquila', vip: true })
  assert.ok(res.ok)
  assert.deepEqual(res.customer, {
    id: res.customer.id,
    name: 'Ana Pétest',
    countryCode: '+57',
    phone: '3001234567',
    email: 'ana@correo.co',
    vip: true,
    blocked: false,
    blockedReason: null,
    blockedAt: null,
    blockedBy: null,
    birthday: '03-14',
    notes: 'Mesa tranquila',
  })
})

test('create with only the required fields: no email, birthday or notes and no VIP', () => {
  const db = freshDb()
  const res = create(db)
  assert.ok(res.ok)
  assert.deepEqual({ e: res.customer.email, b: res.customer.birthday, n: res.customer.notes, v: res.customer.vip }, { e: null, b: null, n: null, v: false })
})

test('duplicate phone: rejected on the phone field and nothing is created', () => {
  const db = freshDb()
  create(db)
  assert.deepEqual(create(db, { name: 'Otra Ana', phone: '3001234567' }), { ok: false, error: ERR_DUP_PHONE, fields: { phone: ERR_DUP_PHONE } })
  assert.equal(count(db), 1)
  assert.equal(create(db, { phone: '3001234567', countryCode: '+52' }).ok, true) // a different country code does not clash
})

test('invalid data: one message per field and nothing is saved', () => {
  const db = freshDb()
  const res = createCustomer(db, form({ name: '', phone: '12', email: 'x', birthday: '31-04', notes: 'n'.repeat(501) }), 1, 1000)
  assert.ok(!res.ok)
  assert.equal(res.error, ERR_INVALID_CUSTOMER)
  assert.deepEqual(Object.keys(res.fields!).sort(), ['birthday', 'email', 'name', 'notes', 'phone'])
  assert.equal(count(db), 0)
  assert.equal(createCustomer(db, null, 1).ok, false)
})

test('editing replaces the seven fields, recalculates the search and records who and when', () => {
  const db = freshDb()
  const c = create(db)
  assert.ok(c.ok)
  const res = updateCustomer(db, c.customer.id, form({ name: 'Ana P. Lótest', countryCode: '+52', phone: '5512345678', email: 'ana@nuevo.co', birthday: '12-31', notes: 'Alérgica', vip: true }), 2, 9000)
  assert.ok(res.ok)
  assert.deepEqual(res.customer, { id: c.customer.id, name: 'Ana P. Lótest', countryCode: '+52', phone: '5512345678', email: 'ana@nuevo.co', vip: true, blocked: false, blockedReason: null, blockedAt: null, blockedBy: null, birthday: '12-31', notes: 'Alérgica' })
  const r = row(db, c.customer.id)
  assert.deepEqual({ at: r.updated_at, by: r.updated_by, search: r.search }, { at: 9000, by: 2, search: 'ana p. lotest 5512345678 ana@nuevo.co' })
})

test('bookings stay linked after changing the phone, and the search finds the new phone and not the old one', () => {
  const db = freshDb()
  const made = createReservation(db, { customer: { name: 'Ana Pétest', phone: '3001234567' }, date: '2026-10-20', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono' }, 1, NOW, 'America/Bogota')
  assert.ok(made.ok)
  const id = made.reservation.customer!.id
  assert.ok(updateCustomer(db, id, form({ phone: '3119998888' }), 1, 2000).ok)
  assert.equal((db.prepare('SELECT customer_id AS c FROM bookings').get() as { c: number }).c, id)
  assert.deepEqual(searchCustomers(db, '3119998').map((c) => c.id), [id])
  assert.deepEqual(searchCustomers(db, '3001234'), [])
})

test('keeping the own phone when editing is valid; another customer phone is not', () => {
  const db = freshDb()
  const a = create(db)
  const b = create(db, { name: 'Luis', phone: '3109876543' })
  assert.ok(a.ok && b.ok)
  assert.equal(updateCustomer(db, a.customer.id, form({ email: 'ana@correo.co' }), 1).ok, true)
  assert.deepEqual(updateCustomer(db, a.customer.id, form({ phone: '3109876543' }), 1), { ok: false, error: ERR_DUP_PHONE, fields: { phone: ERR_DUP_PHONE } })
  assert.equal(getCustomer(db, a.customer.id)?.phone, '3001234567')
})

test('clearing the optional fields leaves them without a value', () => {
  const db = freshDb()
  const c = create(db, { email: 'ana@correo.co', birthday: '03-14', notes: 'x' })
  assert.ok(c.ok)
  const res = updateCustomer(db, c.customer.id, form({ email: '', birthday: '', notes: '' }), 1)
  assert.ok(res.ok)
  assert.deepEqual({ e: res.customer.email, b: res.customer.birthday, n: res.customer.notes }, { e: null, b: null, n: null })
})

test('editing a customer that does not exist', () => {
  const db = freshDb()
  assert.deepEqual(updateCustomer(db, 999, form(), 1), { ok: false, error: ERR_NO_CUSTOMER })
  assert.deepEqual(setCustomerVip(db, 999, true, 1), { ok: false, error: ERR_NO_CUSTOMER })
})

test('VIP: set and remove without touching other data, and idempotent without writing', () => {
  const db = freshDb()
  const c = create(db, { email: 'ana@correo.co', birthday: '03-14', notes: 'x' })
  assert.ok(c.ok)
  const on = setCustomerVip(db, c.customer.id, true, 2, 5000)
  assert.ok(on.ok)
  assert.deepEqual({ ...on.customer, vip: false }, { ...c.customer, vip: false }) // everything else untouched
  assert.equal(on.customer.vip, true)
  assert.deepEqual({ at: row(db, c.customer.id).updated_at, by: row(db, c.customer.id).updated_by }, { at: 5000, by: 2 })
  const again = setCustomerVip(db, c.customer.id, true, 1, 9000)
  assert.ok(again.ok)
  assert.equal(row(db, c.customer.id).updated_at, 5000) // without writing
  const off = setCustomerVip(db, c.customer.id, false, 1, 9500)
  assert.ok(off.ok && !off.customer.vip)
})

test('the search finds by email, also the one added later when booking or editing', () => {
  const db = freshDb()
  const c = create(db, { email: 'ana@correo.co' })
  assert.ok(c.ok)
  assert.deepEqual(searchCustomers(db, 'ANA@co').map((x) => x.id), [c.customer.id])
  const luis = findOrCreateCustomer(db, { name: 'Luis Mótest', countryCode: '+57', phone: '3109876543' })
  assert.deepEqual(searchCustomers(db, 'luis@'), [])
  findOrCreateCustomer(db, { name: 'Luis', countryCode: '+57', phone: '3109876543', email: 'Luis@Mail.co' })
  assert.deepEqual(searchCustomers(db, 'luis@mail').map((x) => x.id), [luis.customer.id])
  const m = create(db, { name: 'Marta', phone: '3205550000' })
  assert.ok(m.ok)
  updateCustomer(db, m.customer.id, form({ name: 'Marta', phone: '3205550000', email: 'marta@x.co' }), 1)
  assert.deepEqual(searchCustomers(db, 'marta@x').map((x) => x.id), [m.customer.id])
})

test('customers created when booking end up without VIP, birthday and notes', () => {
  const db = freshDb()
  const res = createReservation(db, { customer: { name: 'Pedro', phone: '3115550000' }, date: '2026-10-20', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono' }, 1, NOW, 'America/Bogota')
  assert.ok(res.ok)
  const c = getCustomer(db, res.reservation.customer!.id)
  assert.deepEqual({ v: c?.vip, b: c?.birthday, n: c?.notes }, { v: false, b: null, n: null })
})

test('booking with a phone already in the database reuses the customer (not rejected)', () => {
  const db = freshDb()
  const c = create(db, { vip: true })
  assert.ok(c.ok)
  const res = createReservation(db, { customer: { name: 'Ana P.', phone: '3001234567' }, date: '2026-10-20', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono' }, 1, NOW, 'America/Bogota')
  assert.ok(res.ok)
  assert.equal(res.reservation.customer?.id, c.customer.id)
  assert.equal(res.reservation.customer?.vip, true)
  assert.equal(count(db), 1)
})
