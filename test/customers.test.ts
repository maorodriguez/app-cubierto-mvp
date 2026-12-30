import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { findOrCreateCustomer, searchCustomers } from '../src/server/customers.ts'

const ana = { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }

test('creates a new customer', () => {
  const db = freshDb()
  const { customer, created } = findOrCreateCustomer(db, { ...ana, email: 'ana@x.co' })
  assert.equal(created, true)
  assert.deepEqual(customer, { id: customer.id, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', email: 'ana@x.co', vip: false, blocked: false })
})

test('the same country code and phone reuses the customer', () => {
  const db = freshDb()
  const a = findOrCreateCustomer(db, ana)
  const b = findOrCreateCustomer(db, { ...ana, phone: '300 123-4567' })
  assert.equal(b.created, false)
  assert.equal(b.customer.id, a.customer.id)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n, 1)
})

test('the same phone with another country code is another customer', () => {
  const db = freshDb()
  const a = findOrCreateCustomer(db, ana)
  const b = findOrCreateCustomer(db, { ...ana, countryCode: '+52' })
  assert.equal(b.created, true)
  assert.notEqual(a.customer.id, b.customer.id)
})

test('booking again does not overwrite name or email', () => {
  const db = freshDb()
  findOrCreateCustomer(db, { ...ana, email: 'ana@x.co' })
  const again = findOrCreateCustomer(db, { ...ana, name: 'Ana P.', email: 'otro@x.co' })
  assert.equal(again.customer.name, 'Ana Pétest')
  assert.equal(again.customer.email, 'ana@x.co')
})

test('fills in the email if the customer had none', () => {
  const db = freshDb()
  findOrCreateCustomer(db, ana)
  const again = findOrCreateCustomer(db, { ...ana, email: 'ana@x.co' })
  assert.equal(again.customer.email, 'ana@x.co')
  assert.equal((db.prepare('SELECT email FROM customers').get() as { email: string }).email, 'ana@x.co')
})

function seed() {
  const db = freshDb()
  findOrCreateCustomer(db, ana)
  findOrCreateCustomer(db, { name: 'Pedro Mótest', countryCode: '+57', phone: '3109876543' })
  findOrCreateCustomer(db, { name: 'Perla Dúñtest', countryCode: '+57', phone: '3000000000' })
  return db
}

test('search by name ignores accents and case', () => {
  const db = seed()
  assert.deepEqual(searchCustomers(db, 'petest').map((c) => c.name), ['Ana Pétest'])
  assert.deepEqual(searchCustomers(db, 'MOTEST').map((c) => c.name), ['Pedro Mótest'])
  assert.deepEqual(searchCustomers(db, 'duntest').map((c) => c.name), ['Perla Dúñtest'])
})

test('matches at the start first, then by name', () => {
  const db = seed()
  assert.deepEqual(searchCustomers(db, 'pe').map((c) => c.name), ['Pedro Mótest', 'Perla Dúñtest', 'Ana Pétest'])
})

test('partial phone search works, also with spaces and dashes', () => {
  const db = seed()
  assert.deepEqual(searchCustomers(db, '3001234').map((c) => c.name), ['Ana Pétest'])
  assert.deepEqual(searchCustomers(db, '300 123-4').map((c) => c.name), ['Ana Pétest'])
  assert.deepEqual(searchCustomers(db, '300').map((c) => c.name).sort(), ['Ana Pétest', 'Perla Dúñtest']) // Pedro is 310...
})

test('maximum 8 results', () => {
  const db = freshDb()
  for (let i = 0; i < 12; i++) findOrCreateCustomer(db, { name: `Cliente ${i}`, countryCode: '+57', phone: `31000000${String(i).padStart(2, '0')}` })
  assert.equal(searchCustomers(db, 'cliente').length, 8)
})

test('fewer than 2 characters returns no results', () => {
  const db = seed()
  assert.deepEqual(searchCustomers(db, ''), [])
  assert.deepEqual(searchCustomers(db, ' a '), [])
  assert.ok(searchCustomers(db, 'an').length > 0)
})

test('the wildcards % and _ are treated as text', () => {
  const db = seed()
  assert.deepEqual(searchCustomers(db, '%%'), [])
  assert.deepEqual(searchCustomers(db, '__'), [])
  assert.deepEqual(searchCustomers(db, 'p%'), [])
})
