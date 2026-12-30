import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { createCustomer, searchCustomers, setCustomerVip } from '../src/server/customers.ts'
import { createReservation } from '../src/server/reservations.ts'
import { getBooking, listBookingsByDate } from '../src/server/bookings.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'

const NOW = Date.UTC(2026, 9, 19, 15, 0)
const reserve = (db: ReturnType<typeof freshDb>, phone: string, tableId: string, name = 'Cliente') => {
  const res = createReservation(db, { customer: { name, phone }, date: '2026-10-20', time: '20:00', pax: 2, tableId, origin: 'telefono' }, 1, NOW, 'America/Bogota')
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation
}

test('the booking summary carries vip true or false depending on the customer', () => {
  const db = freshDb()
  const vip = createCustomer(db, { name: 'Ana VIP', countryCode: '+57', phone: '3001111111', vip: true }, 1)
  assert.ok(vip.ok)
  const a = reserve(db, '3001111111', '5S', 'Ana VIP')
  const b = reserve(db, '3002222222', '6S', 'Luis')
  assert.equal(a.customer?.vip, true)
  assert.equal(b.customer?.vip, false)
  assert.equal(getBooking(db, a.id)?.customer?.vip, true)
  assert.deepEqual(listBookingsByDate(db, '2026-10-20').map((x) => x.customer?.vip), [true, false])
})

test('a walk-in carries no customer or flag', () => {
  const db = freshDb()
  const res = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, 'America/Bogota')
  assert.ok(res.ok)
  assert.equal(getBooking(db, res.occupation.bookingId)?.customer, null)
})

test('the VIP change shows when re-reading the booking', () => {
  const db = freshDb()
  const r = reserve(db, '3003333333', '5S')
  assert.equal(r.customer?.vip, false)
  setCustomerVip(db, r.customer!.id, true, 1)
  assert.equal(getBooking(db, r.id)?.customer?.vip, true)
})

test('searchCustomers returns vip', () => {
  const db = freshDb()
  createCustomer(db, { name: 'Ana VIP', countryCode: '+57', phone: '3001111111', vip: true }, 1)
  createCustomer(db, { name: 'Ana Normal', countryCode: '+57', phone: '3002222222' }, 1)
  assert.deepEqual(searchCustomers(db, 'ana').map((c) => [c.name, c.vip]), [['Ana Normal', false], ['Ana VIP', true]])
})
