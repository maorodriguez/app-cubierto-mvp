import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeKpis } from '../src/lib/kpis.ts'
import { booking, occ, table, walkin } from './booking-fixtures.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

test('empty day: 0/capacity and zeros', () => {
  const k = computeKpis([table('a', 4), table('b', 6)], [])
  assert.deepEqual(k, { seated: 0, capacity: 10, activeWalkins: 0, upcoming: 0, seatedReservations: 0, cancelled: 0 })
})

test('seated people sums walk-ins and bookings over the total capacity', () => {
  const tables = [table('a', 100, occ('walkin', 3)), table('b', 38, occ('reserva', 2)), table('c', 6)]
  const k = computeKpis(tables, [])
  assert.equal(k.seated, 5)
  assert.equal(k.capacity, 144)
})

test('active walk-ins counts tables occupied by walk-ins, not people or bookings', () => {
  const tables = [table('a', 4, occ('walkin', 3)), table('b', 4, occ('walkin', 1)), table('c', 4, occ('reserva', 2))]
  assert.equal(computeKpis(tables, []).activeWalkins, 2)
})

test('upcoming, seated and cancelled bookings of the day, not counting walk-ins', () => {
  const items = [
    ...Array.from({ length: 4 }, () => booking()),
    booking({ status: BookingStatus.seated }),
    booking({ status: BookingStatus.cancelled }),
    booking({ status: BookingStatus.cancelled }),
    booking({ status: BookingStatus.finished }),
    walkin(),
    walkin(),
    walkin({ status: BookingStatus.finished }),
  ]
  const k = computeKpis([], items)
  assert.deepEqual({ u: k.upcoming, s: k.seatedReservations, c: k.cancelled }, { u: 4, s: 1, c: 2 })
})

test('the "right now" part comes from the plan and does not depend on the list', () => {
  const tables = [table('a', 4, occ('walkin', 2))]
  const a = computeKpis(tables, [])
  const b = computeKpis(tables, [booking(), booking({ status: BookingStatus.seated })])
  assert.equal(a.seated, b.seated)
  assert.equal(a.activeWalkins, b.activeWalkins)
  assert.equal(a.upcoming, 0)
  assert.equal(b.upcoming, 1)
})
