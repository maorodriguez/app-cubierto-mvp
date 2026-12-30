import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_WINDOW, blockInterval, buildTimeline, hhmm, type TimelineInput } from '../src/lib/timeline.ts'
import { booking, walkin } from './booking-fixtures.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const TZ = 'America/Bogota'
const DATE = '2026-10-19'
const at = (h: number, m = 0) => Date.UTC(2026, 9, 19, h + 5, m) // Bogotá local time on Oct 19
const ZONES = [
  { id: 1, name: 'Salón Principal' },
  { id: 2, name: 'Terraza' },
]
const TABLES = [
  { id: '5S', zoneId: 1, maxPax: 4, block: null },
  { id: '6S', zoneId: 1, maxPax: 4, block: null },
  { id: '1J', zoneId: 2, maxPax: 2, block: null },
]

const build = (over: Partial<TimelineInput> = {}) =>
  buildTimeline({
    zones: ZONES,
    tables: TABLES,
    items: [],
    rotationMinutes: 120,
    window: { start: '12:00', end: '22:00' },
    zoneName: null,
    showCancelled: false,
    date: DATE,
    today: DATE,
    nowMs: at(20, 40),
    timezone: TZ,
    ...over,
  })
const row = (t: ReturnType<typeof build>, id: string) => t.zones.flatMap((z) => z.rows).find((r) => r.table.id === id)!
const span = (t: ReturnType<typeof build>, id: string) => row(t, id).blocks.map((b) => [hhmm(b.start), hhmm(b.end), b.lane, b.conflict])

test('axis: with schedule, without schedule, extended by an early block and by one that goes past 24:00', () => {
  const t = build()
  assert.deepEqual([t.start, t.end, t.slots], [720, 1320, 20]) // 12:00–22:00, one column every 30 min
  const without = build({ window: null })
  assert.deepEqual([hhmm(without.start), hhmm(without.end)], [DEFAULT_WINDOW.start, DEFAULT_WINDOW.end])
  const early = build({ items: [walkin({ time: '10:30', tableId: '5S', seatedAt: at(10, 30), id: 901 })] })
  assert.equal(hhmm(early.start), '10:30')
  const late = build({ items: [booking({ time: '23:00', tableId: '5S', id: 902 })] }) // 23:00 + 120 min goes past 24:00
  assert.equal(hhmm(late.end), '24:00') // clipped at the end of the day
})

test('axis: rounded to 30-minute columns', () => {
  const t = build({ window: { start: '12:10', end: '21:50' } })
  assert.deepEqual([hhmm(t.start), hhmm(t.end)], ['12:00', '22:00'])
})

test('upcoming booking: from its time for the rotation (120 and 90)', () => {
  const items = [booking({ id: 1, time: '20:00', tableId: '5S' })]
  assert.deepEqual(span(build({ items }), '5S'), [['20:00', '22:00', 0, false]])
  assert.deepEqual(span(build({ items, rotationMinutes: 90 }), '5S'), [['20:00', '21:30', 0, false]])
})

test('seated booking that ran over its time: extends until now, only today', () => {
  const items = [booking({ id: 1, time: '18:00', status: BookingStatus.seated, seatedAt: at(18, 5), tableId: '5S' })]
  assert.deepEqual(span(build({ items, nowMs: at(20, 30) }), '5S'), [['18:00', '20:30', 0, false]])
  assert.deepEqual(span(build({ items, nowMs: at(19, 0) }), '5S'), [['18:00', '20:00', 0, false]]) // still within its time
  assert.deepEqual(span(build({ items, nowMs: at(20, 30), today: '2026-10-20' }), '5S'), [['18:00', '20:00', 0, false]]) // another day: does not grow
})

test('walk-in: seated grows with the time, released ends at its end time and the minimum is 30 minutes', () => {
  const seated = [walkin({ id: 2, time: '19:15', seatedAt: at(19, 15), tableId: '5S' })]
  assert.deepEqual(span(build({ items: seated, nowMs: at(20, 40) }), '5S'), [['19:15', '20:40', 0, false]])
  const released = [walkin({ id: 3, time: '19:15', status: BookingStatus.finished, seatedAt: at(19, 15), finishedAt: at(20, 10), tableId: '5S' })]
  assert.deepEqual(span(build({ items: released }), '5S'), [['19:15', '20:10', 0, false]])
  const justFreed = [walkin({ id: 4, time: '20:40', seatedAt: at(20, 40), tableId: '5S' })]
  assert.deepEqual(span(build({ items: justFreed, nowMs: at(20, 40) }), '5S'), [['20:40', '21:10', 0, false]]) // minimum 30 min
  const otherDate = [walkin({ id: 5, date: '2026-10-18', time: '19:00', seatedAt: 1, tableId: '5S' })]
  assert.deepEqual(span(build({ items: otherDate, date: '2026-10-18' }), '5S'), [['19:00', '21:00', 0, false]]) // no end: rotation
})

test('walk-in released past midnight ends at 24:00', () => {
  const b = walkin({ time: '23:30', status: BookingStatus.finished, seatedAt: at(23, 30), finishedAt: at(25, 10), tableId: '5S' })
  const i = blockInterval(b, { rotationMinutes: 120, date: DATE, today: DATE, nowMs: at(23, 50), timezone: TZ })
  assert.deepEqual([hhmm(i.start), hhmm(i.end)], ['23:30', '24:00'])
})

test('cancelled: hidden and without conflict; with the Canceladas filter they are drawn', () => {
  const items = [booking({ id: 1, time: '20:00', tableId: '5S' }), booking({ id: 2, time: '20:30', status: BookingStatus.cancelled, tableId: '5S' })]
  const t = build({ items })
  assert.equal(row(t, '5S').blocks.length, 1)
  assert.equal(row(t, '5S').blocks[0].conflict, false)
  const visibles = build({ items, showCancelled: true })
  assert.deepEqual(row(visibles, '5S').blocks.map((b) => [b.booking.id, b.cancelled, b.conflict]), [[1, false, false], [2, true, false]]) // a cancelled one does not generate a conflict
})

test('conflict: a walk-in over a booking marks both and stacks them in lanes', () => {
  const items = [walkin({ id: 10, time: '20:00', seatedAt: at(20, 0), tableId: '5S' }), booking({ id: 11, time: '20:30', tableId: '5S' })]
  const t = build({ items, nowMs: at(20, 40) })
  assert.deepEqual(row(t, '5S').blocks.map((b) => [b.booking.id, b.lane, b.conflict]), [[10, 0, true], [11, 1, true]])
  assert.equal(row(t, '5S').lanes, 2)
  assert.equal(row(t, '6S').lanes, 1) // the other rows do not change
})

test('conflict: they touch at an end without overlapping', () => {
  const items = [booking({ id: 1, time: '18:00', tableId: '5S' }), booking({ id: 2, time: '20:00', tableId: '5S' })] // 18–20 and 20–22
  const t = build({ items })
  assert.deepEqual(row(t, '5S').blocks.map((b) => [b.conflict, b.lane]), [[false, 0], [false, 0]])
})

test('three overlapping blocks use three lanes; a free one goes back to lane 0', () => {
  const items = [
    booking({ id: 1, time: '19:00', tableId: '5S' }),
    walkin({ id: 2, time: '19:30', seatedAt: at(19, 30), tableId: '5S' }),
    booking({ id: 3, time: '20:00', tableId: '5S' }),
    booking({ id: 4, time: '21:00', tableId: '6S' }),
  ]
  const t = build({ items, nowMs: at(20, 40) })
  assert.deepEqual(row(t, '5S').blocks.map((b) => b.lane).sort(), [0, 1, 2])
  assert.equal(row(t, '5S').lanes, 3)
  assert.deepEqual(row(t, '6S').blocks.map((b) => [b.lane, b.conflict]), [[0, false]])
})

test('tables without blocks and blocked table', () => {
  const blocked = TABLES.map((t) => (t.id === '1J' ? { ...t, block: { id: 1, reason: 'derrame', since: 1, endsAt: null } } : t))
  const t = build({ tables: blocked })
  assert.deepEqual([row(t, '5S').blocks.length, row(t, '5S').lanes], [0, 1])
  assert.deepEqual(row(t, '1J').block, { id: 1, reason: 'derrame', since: 1, endsAt: null })
  assert.deepEqual(t.zones.map((z) => [z.name, z.rows.map((r) => r.table.id)]), [['Salón Principal', ['5S', '6S']], ['Terraza', ['1J']]])
})

test('zone filter: only that zone and its axis ignores the others', () => {
  const items = [booking({ id: 1, time: '10:00', tableId: '5S' }), booking({ id: 2, time: '19:00', tableId: '1J' })]
  const t = build({ items, zoneName: 'Terraza' })
  assert.deepEqual(t.zones.map((z) => z.name), ['Terraza'])
  assert.equal(hhmm(t.start), '12:00') // the 10:00 block belongs to the Salón and does not extend the axis
})

test('now line: only today and within the axis', () => {
  assert.equal(build({ nowMs: at(20, 40) }).nowMinute, 20 * 60 + 40)
  assert.equal(build({ nowMs: at(20, 40), date: '2026-10-20' }).nowMinute, null) // another date
  assert.equal(build({ nowMs: at(9, 0) }).nowMinute, null) // before the axis
  assert.equal(build({ nowMs: at(23, 0) }).nowMinute, null) // after the axis
})

test('no bookings or tables: empty but valid axis', () => {
  const t = build({ tables: [], zones: [] })
  assert.deepEqual([t.zones.length, t.slots], [0, 20])
})

test('hhmm', () => {
  assert.equal(hhmm(0), '00:00')
  assert.equal(hhmm(1440), '24:00')
  assert.equal(hhmm(1205), '20:05')
})
