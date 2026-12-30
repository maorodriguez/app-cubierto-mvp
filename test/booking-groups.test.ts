import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupByHour, zoneSummary } from '../src/lib/booking-groups.ts'
import { booking, walkin } from './booking-fixtures.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

test('groups by time from earliest to latest', () => {
  const groups = groupByHour([booking({ time: '21:00' }), booking({ time: '19:30' }), walkin({ time: '21:00' }), booking({ time: '19:30' })])
  assert.deepEqual(groups.map((g) => [g.time, g.items.length]), [['19:30', 2], ['21:00', 2]])
})

test('the counters count walk-ins, bookings and people excluding cancelled ones', () => {
  const [g] = groupByHour([
    walkin({ time: '20:00', pax: 2 }),
    booking({ time: '20:00', pax: 4 }),
    booking({ time: '20:00', pax: 6, status: BookingStatus.cancelled }),
  ])
  assert.deepEqual({ w: g.walkIns, r: g.bookings, p: g.people, n: g.items.length }, { w: 1, r: 1, p: 6, n: 3 })
})

test('a group with only cancelled ones keeps its rows and has zero counters', () => {
  const [g] = groupByHour([booking({ time: '22:00', status: BookingStatus.cancelled })])
  assert.deepEqual({ w: g.walkIns, r: g.bookings, p: g.people, n: g.items.length }, { w: 0, r: 0, p: 0, n: 1 })
})

test('an empty list produces no groups', () => {
  assert.deepEqual(groupByHour([]), [])
})

test('summary by zone: bookings, distinct tables, people and walk-ins', () => {
  const items = [
    booking({ pax: 3, tableId: '1S' }),
    booking({ pax: 4, tableId: '2S' }),
    walkin({ pax: 2, tableId: '3S' }),
    booking({ pax: 6, tableId: '1S', status: BookingStatus.cancelled }), // not counted
    booking({ pax: 2, tableId: '1J', zoneName: 'Terraza' }),
  ]
  assert.deepEqual(zoneSummary(['Salón Principal', 'Segundo Piso', 'Terraza'], items), [
    { zone: 'Salón Principal', bookings: 2, tables: 3, people: 9, walkIns: 1 },
    { zone: 'Segundo Piso', bookings: 0, tables: 0, people: 0, walkIns: 0 },
    { zone: 'Terraza', bookings: 1, tables: 1, people: 2, walkIns: 0 },
  ])
})

test('a table with a booking and a walk-in counts only once', () => {
  const [s] = zoneSummary(['Salón Principal'], [booking({ tableId: '1S' }), walkin({ tableId: '1S' })])
  assert.equal(s.tables, 1)
})
