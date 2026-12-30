import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline, type TimelineInput } from '../src/lib/timeline.ts'
import { zonedToEpoch } from '../src/lib/block-range.ts'

const TZ = 'America/Bogota'
const at = (date: string, time: string) => zonedToEpoch(date, time, TZ)
const SAT = '2026-10-24'

const table = (blocks: { id: number; since: number; endsAt: number | null }[]) => ({
  id: '5S',
  zoneId: 1,
  maxPax: 4,
  block: null,
  blocks: blocks.map((b) => ({ ...b, reason: null })),
})
const row = (input: Partial<TimelineInput> & { tables: TimelineInput['tables'] }, date: string) =>
  buildTimeline({
    zones: [{ id: 1, name: 'Salón Principal' }],
    items: [],
    rotationMinutes: 120,
    window: { start: '12:00', end: '22:00' },
    zoneName: null,
    showCancelled: false,
    date,
    today: '2026-10-19',
    nowMs: at('2026-10-19', '10:00'),
    timezone: TZ,
    ...input,
  }).zones[0].rows[0]

test('a block of 12:00-16:00 draws one band on its date and marks the row blocked', () => {
  const r = row({ tables: [table([{ id: 1, since: at(SAT, '12:00'), endsAt: at(SAT, '16:00') }])] }, SAT)
  assert.deepEqual(r.bands, [{ start: 720, end: 960 }])
  assert.equal(r.block?.id, 1)
})

test('the same block does not show on another date', () => {
  const r = row({ tables: [table([{ id: 1, since: at(SAT, '12:00'), endsAt: at(SAT, '16:00') }])] }, '2026-10-23')
  assert.deepEqual(r.bands, [])
  assert.equal(r.block, null)
  assert.equal(row({ tables: [table([{ id: 1, since: at(SAT, '12:00'), endsAt: at(SAT, '16:00') }])] }, '2026-10-25').block, null)
})

test('a range across midnight draws its part on each date, an open-ended block covers the rest of the day and later ones', () => {
  const t = table([{ id: 1, since: at('2026-10-24', '18:00'), endsAt: at('2026-10-25', '02:00') }])
  assert.deepEqual(row({ tables: [t] }, '2026-10-24').bands, [{ start: 1080, end: 1440 }])
  assert.deepEqual(row({ tables: [t] }, '2026-10-25').bands, [{ start: 0, end: 120 }])
  const open = table([{ id: 2, since: at('2026-10-19', '10:00'), endsAt: null }])
  assert.deepEqual(row({ tables: [open] }, '2026-10-19').bands, [{ start: 600, end: 1440 }])
  assert.deepEqual(row({ tables: [open] }, '2026-12-01').bands, [{ start: 0, end: 1440 }])
  assert.deepEqual(row({ tables: [open] }, '2026-10-18').bands, []) // before it started
})

test('a block that ends exactly at midnight does not touch the next date', () => {
  const t = table([{ id: 1, since: at('2026-10-24', '20:00'), endsAt: at('2026-10-25', '00:00') }])
  assert.deepEqual(row({ tables: [t] }, '2026-10-25').bands, [])
})

test('without the list of blocks the row keeps the block of the table (previous behavior)', () => {
  const r = row({ tables: [{ id: '5S', zoneId: 1, maxPax: 4, block: { id: 1, reason: 'x', since: 1, endsAt: null } }] }, SAT)
  assert.equal(r.block?.reason, 'x')
  assert.deepEqual(r.bands, [])
})

test('on a day with a clock change the bands use wall-clock minutes, like the axis and the bookings', () => {
  const NY = 'America/New_York'
  const z = (d: string, t: string) => zonedToEpoch(d, t, NY)
  const t = table([{ id: 1, since: z('2026-03-08', '03:00'), endsAt: z('2026-03-08', '05:00') }]) // after the jump
  const r = row({ tables: [t], timezone: NY, date: '2026-03-08', today: '2026-03-01', nowMs: z('2026-03-01', '10:00') }, '2026-03-08')
  assert.deepEqual(r.bands, [{ start: 180, end: 300 }])
  const across = table([{ id: 2, since: z('2026-03-07', '22:00'), endsAt: z('2026-03-08', '04:00') }])
  assert.deepEqual(row({ tables: [across], timezone: NY, date: '2026-03-08', today: '2026-03-01', nowMs: z('2026-03-01', '10:00') }, '2026-03-08').bands, [{ start: 0, end: 240 }])
  const fall = table([{ id: 3, since: z('2026-11-01', '03:00'), endsAt: null }])
  assert.deepEqual(row({ tables: [fall], timezone: NY, date: '2026-11-01', today: '2026-10-01', nowMs: z('2026-10-01', '10:00') }, '2026-11-01').bands, [{ start: 180, end: 1440 }])
})
