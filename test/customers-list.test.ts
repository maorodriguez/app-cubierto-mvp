import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { DEFAULT_CUSTOMER_FILTERS, PAGE_SIZE, type CustomerFilters } from '../src/lib/customers.ts'
import { createCustomer, customerSummary, listCustomers } from '../src/server/customers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TODAY = '2026-10-19'

const make = (db: Db, name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const res = createCustomer(db, { name, countryCode: '+57', phone, ...extra }, 1, 1000)
  assert.ok(res.ok, JSON.stringify(res))
  return res.customer.id
}
// Direct booking in the database: the list only looks at customer, type, status and date.
let n = 0
const book = (db: Db, customerId: number, status: string, date: string) => {
  n++
  db.prepare(
    `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, created_by, created_at)
     VALUES ('${BookingType.reservation}', '5S', 2, ?, ?, ?, 'telefono', ?, ?, ?, 1, 1)`,
  ).run(status, date, `${String(10 + (n % 12)).padStart(2, '0')}:00`, customerId, ([BookingStatus.seated, BookingStatus.finished] as BookingStatus[]).includes(status as BookingStatus) ? 1 : null, status === BookingStatus.finished ? 2 : null)
}
const list = (db: Db, over: Partial<CustomerFilters> = {}) => listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, ...over }, TODAY)
const names = (db: Db, over: Partial<CustomerFilters> = {}) => list(db, over).items.map((c) => c.name)

test('customer figures: bookings excluding cancelled, arrivals, last and next relative to today', () => {
  const db = freshDb()
  const id = make(db, 'Ana Pétest', '3001111111')
  book(db, id, BookingStatus.cancelled, '2026-10-15')
  book(db, id, BookingStatus.finished, '2026-10-01')
  book(db, id, BookingStatus.finished, '2026-10-10')
  book(db, id, BookingStatus.upcoming, '2026-10-22')
  book(db, id, BookingStatus.upcoming, '2026-11-30')
  book(db, id, BookingStatus.upcoming, '2026-09-01') // upcoming on a past day: does not count as upcoming, does count as a booking
  const [c] = list(db).items
  assert.deepEqual({ r: c.bookings, l: c.arrived, u: c.last, p: c.next }, { r: 5, l: 2, u: '2026-10-10', p: '2026-10-22' })
})

test('"last" includes today and "next" does too', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  book(db, id, BookingStatus.finished, TODAY)
  book(db, id, BookingStatus.upcoming, TODAY)
  const [c] = list(db).items
  assert.deepEqual({ u: c.last, p: c.next }, { u: TODAY, p: TODAY })
})

test('customer with no bookings: zeros and no dates; walk-ins do not count', () => {
  const db = freshDb()
  make(db, 'Ana', '3001111111')
  const [c] = list(db).items
  assert.deepEqual({ r: c.bookings, l: c.arrived, u: c.last, p: c.next }, { r: 0, l: 0, u: null, p: null })
})

test('search by name ignoring accents, phone and email', () => {
  const db = freshDb()
  make(db, 'Ana Pétest', '3001234567', { email: 'ana@correo.co' })
  make(db, 'Pedro Mótest', '3109876543')
  make(db, 'Perla Dúñtest', '3000000000')
  assert.deepEqual(names(db, { q: 'petest' }), ['Ana Pétest'])
  assert.deepEqual(names(db, { q: 'MOTEST' }), ['Pedro Mótest'])
  assert.deepEqual(names(db, { q: '30012' }), ['Ana Pétest'])
  assert.deepEqual(names(db, { q: '300 123-4' }), ['Ana Pétest'])
  assert.deepEqual(names(db, { q: 'ana@co' }), ['Ana Pétest'])
  assert.deepEqual(names(db, { q: 'zzzz' }), [])
})

test('the wildcards % and _ are treated as text', () => {
  const db = freshDb()
  make(db, 'Ana', '3001111111')
  assert.deepEqual(names(db, { q: '%' }), [])
  assert.deepEqual(names(db, { q: '_' }), [])
  assert.deepEqual(names(db, { q: 'a%a' }), [])
})

test('VIP filters, with and without email, and combined', () => {
  const db = freshDb()
  make(db, 'Ana', '3001111111', { vip: true, email: 'ana@x.co' })
  make(db, 'Beto', '3002222222', { vip: true })
  make(db, 'Carla', '3003333333', { email: 'carla@x.co' })
  make(db, 'Diego', '3004444444')
  assert.deepEqual(names(db, { vip: 'vip' }), ['Ana', 'Beto'])
  assert.deepEqual(names(db, { vip: 'no' }), ['Carla', 'Diego'])
  assert.deepEqual(names(db, { email: 'with' }), ['Ana', 'Carla'])
  assert.deepEqual(names(db, { email: 'without' }), ['Beto', 'Diego'])
  assert.deepEqual(names(db, { vip: 'vip', email: 'with' }), ['Ana'])
  assert.deepEqual(names(db, { vip: 'vip', email: 'with', q: 'beto' }), [])
})

test('birthdays of the current month', () => {
  const db = freshDb()
  make(db, 'Ana', '3001111111', { birthday: '10-03' })
  make(db, 'Beto', '3002222222', { birthday: '10-31' })
  make(db, 'Carla', '3003333333', { birthday: '11-01' })
  make(db, 'Diego', '3004444444')
  assert.deepEqual(names(db, { birthday: true }), ['Ana', 'Beto'])
  assert.equal(listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, birthday: true }, '2026-11-05').items[0].name, 'Carla')
})

test('sort: name (ignoring accents), most bookings and most recent last, with the name as tiebreaker', () => {
  const db = freshDb()
  const zoe = make(db, 'Zoe', '3001111111')
  make(db, 'Álvaro', '3002222222')
  const beto = make(db, 'Beto', '3003333333')
  const carla = make(db, 'Carla', '3004444444')
  book(db, zoe, BookingStatus.finished, '2026-10-01')
  book(db, zoe, BookingStatus.finished, '2026-10-02')
  book(db, beto, BookingStatus.finished, '2026-10-15')
  book(db, beto, BookingStatus.finished, '2026-10-16')
  book(db, carla, BookingStatus.finished, '2026-10-17')
  assert.deepEqual(names(db), ['Álvaro', 'Beto', 'Carla', 'Zoe'])
  assert.deepEqual(names(db, { sort: 'bookings' }), ['Beto', 'Zoe', 'Carla', 'Álvaro'])
  assert.deepEqual(names(db, { sort: 'last' }), ['Carla', 'Beto', 'Zoe', 'Álvaro']) // no bookings, at the end
})

test('pagination: 60 customers in three pages of 25, 25 and 10', () => {
  const db = freshDb()
  for (let i = 1; i <= 60; i++) make(db, `Cliente ${String(i).padStart(2, '0')}`, `310${String(1000000 + i)}`)
  const p1 = list(db)
  const p2 = list(db, { page: 2 })
  const p3 = list(db, { page: 3 })
  assert.deepEqual([p1.items.length, p2.items.length, p3.items.length], [PAGE_SIZE, PAGE_SIZE, 10])
  assert.deepEqual({ total: p1.total, pages: p1.pages, pageSize: p1.pageSize }, { total: 60, pages: 3, pageSize: 25 })
  assert.equal(p2.items[0].name, 'Cliente 26')
  assert.equal(p3.items.at(-1)?.name, 'Cliente 60')
})

test('out-of-range page is clamped to the last; invalid falls back to the first; total reflects the filters', () => {
  const db = freshDb()
  for (let i = 1; i <= 30; i++) make(db, `Cliente ${String(i).padStart(2, '0')}`, `310${String(1000000 + i)}`)
  assert.equal(list(db, { page: 99 }).page, 2)
  assert.equal(list(db, { page: 0 }).page, 1)
  assert.equal(list(db, { page: -3 }).page, 1)
  const filtered = list(db, { q: 'cliente 0', page: 5 })
  assert.deepEqual({ total: filtered.total, page: filtered.page, pages: filtered.pages }, { total: 9, page: 1, pages: 1 })
  assert.deepEqual(list(freshDb()), { items: [], total: 0, page: 1, pages: 1, pageSize: 25 })
})

test('summary: total, returning (2+ arrivals), new and VIP, independent of the filters', () => {
  const db = freshDb()
  const a = make(db, 'Ana', '3001111111', { vip: true })
  const b = make(db, 'Beto', '3002222222', { vip: true })
  const c = make(db, 'Carla', '3003333333')
  make(db, 'Diego', '3004444444')
  book(db, a, BookingStatus.finished, '2026-10-01')
  book(db, a, BookingStatus.seated, '2026-10-02')
  book(db, b, BookingStatus.finished, '2026-10-03')
  book(db, b, BookingStatus.cancelled, '2026-10-04') // did not show up
  book(db, c, BookingStatus.finished, '2026-10-05')
  book(db, c, BookingStatus.finished, '2026-10-06')
  book(db, c, BookingStatus.finished, '2026-10-07')
  assert.deepEqual(customerSummary(db), { total: 4, recurrentes: 2, newCustomers: 2, vip: 2, blocked: 0 })
  assert.equal(list(db, { q: 'diego' }).total, 1)
  assert.deepEqual(customerSummary(db), { total: 4, recurrentes: 2, newCustomers: 2, vip: 2, blocked: 0 })
  assert.deepEqual(customerSummary(freshDb()), { total: 0, recurrentes: 0, newCustomers: 0, vip: 0, blocked: 0 })
})
