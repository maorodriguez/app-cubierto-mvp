import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chairPositions, formatElapsed, zoneOccupancy, type PlanTable } from '../src/lib/floor-plan.ts'
import { BookingType } from '../src/lib/stored-values.ts'

const table = (id: string, maxPax: number, pax?: number): PlanTable => ({
  id,
  zoneId: 1,
  shape: 'square',
  x: 10,
  y: 10,
  w: 9,
  h: 9,
  rotation: 0,
  minPax: 1,
  maxPax,
  occupation: pax === undefined ? null : { bookingId: 1, type: BookingType.walkIn, pax, seatedAt: 0, customerName: null, scheduledTime: null },
  block: null,
  blocks: [],
})

test('formatElapsed gives HH:MM:SS', () => {
  assert.equal(formatElapsed(0), '00:00:00')
  assert.equal(formatElapsed((1 * 3600 + 2 * 60 + 5) * 1000), '01:02:05')
  assert.equal(formatElapsed(59_999), '00:00:59')
  assert.equal(formatElapsed(100 * 3600 * 1000), '100:00:00')
})

test('formatElapsed is never negative', () => {
  assert.equal(formatElapsed(-5000), '00:00:00')
})

test('zoneOccupancy sums seated people and maximum capacity', () => {
  assert.deepEqual(zoneOccupancy([table('a', 4, 3), table('b', 6), table('c', 6)]), { seated: 3, capacity: 16 })
  assert.deepEqual(zoneOccupancy([]), { seated: 0, capacity: 0 })
})

test('chairPositions gives one chair per person in each shape', () => {
  for (const shape of ['square', 'circle', 'rectangle'] as const) {
    for (const n of [1, 2, 3, 4, 6]) assert.equal(chairPositions(shape, n).length, n, `${shape} ${n}`)
    assert.deepEqual(chairPositions(shape, 0), [])
  }
})

test('the chairs sit on the edge of the table box', () => {
  for (const shape of ['square', 'circle', 'rectangle'] as const) {
    for (const c of chairPositions(shape, 6)) {
      assert.ok(c.x >= -0.001 && c.x <= 100.001 && c.y >= -0.001 && c.y <= 100.001, `${shape} ${c.x},${c.y}`)
    }
  }
  // on tables with sides, half on top and half on bottom
  const rect = chairPositions('rectangle', 5)
  assert.equal(rect.filter((c) => c.y === 0).length, 3)
  assert.equal(rect.filter((c) => c.y === 100).length, 2)
})
