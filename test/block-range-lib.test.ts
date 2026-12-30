import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeBlock, blockedAt, isActive, isLive, nextBoundary, overlaps, validateRange, zonedToEpoch } from '../src/lib/block-range.ts'
import { esFields } from './helpers.ts'
import { tr } from '../src/i18n/core.ts'

const TZ = 'America/Bogota' // UTC-5, no DST
const at = (date: string, time: string) => zonedToEpoch(date, time, TZ)
const NOW = at('2026-10-19', '10:00')
const range = (over: Record<string, string> = {}) => validateRange({ ...over }, NOW, TZ)
const fieldsOf = (r: ReturnType<typeof range>) => (r.ok ? {} : esFields(r.fields))

test('zonedToEpoch converts wall-clock to the instant in a fixed-offset zone', () => {
  assert.equal(at('2026-10-19', '10:00'), Date.UTC(2026, 9, 19, 15, 0))
  assert.equal(at('2026-10-19', '23:30'), Date.UTC(2026, 9, 20, 4, 30))
})

test('zonedToEpoch follows daylight saving time', () => {
  const ny = (d: string, t: string) => zonedToEpoch(d, t, 'America/New_York')
  assert.equal(ny('2026-03-07', '12:00'), Date.UTC(2026, 2, 7, 17, 0)) // EST, UTC-5
  assert.equal(ny('2026-03-09', '12:00'), Date.UTC(2026, 2, 9, 16, 0)) // EDT, UTC-4
  assert.equal(ny('2026-11-01', '12:00'), Date.UTC(2026, 10, 1, 17, 0)) // back to EST
})

test('no range: an immediate block without end', () => {
  assert.deepEqual(range(), { ok: true, startsAt: null, endsAt: null })
  assert.deepEqual(range({ startDate: '', startTime: '', endDate: ' ', endTime: '' }), { ok: true, startsAt: null, endsAt: null })
})

test('end only, start only and both', () => {
  assert.deepEqual(range({ endDate: '2026-10-19', endTime: '16:00' }), { ok: true, startsAt: null, endsAt: at('2026-10-19', '16:00') })
  assert.deepEqual(range({ startDate: '2026-10-24', startTime: '18:00' }), { ok: true, startsAt: at('2026-10-24', '18:00'), endsAt: null })
  assert.deepEqual(range({ startDate: '2026-10-24', startTime: '18:00', endDate: '2026-10-25', endTime: '02:00' }), {
    ok: true,
    startsAt: at('2026-10-24', '18:00'),
    endsAt: at('2026-10-25', '02:00'),
  })
})

test('a start that is not in the future means "now"', () => {
  assert.deepEqual(range({ startDate: '2026-10-19', startTime: '10:00', endDate: '2026-10-19', endTime: '16:00' }), { ok: true, startsAt: null, endsAt: at('2026-10-19', '16:00') })
  assert.deepEqual(range({ startDate: '2026-10-01', startTime: '09:00' }), { ok: true, startsAt: null, endsAt: null })
})

test('end must be in the future, after the start and within 365 days', () => {
  assert.deepEqual(fieldsOf(range({ endDate: '2026-10-19', endTime: '10:00' })), { end: 'El fin debe ser posterior a la hora actual' }) // now itself is not the future
  assert.deepEqual(fieldsOf(range({ endDate: '2026-10-18', endTime: '23:00' })), { end: 'El fin debe ser posterior a la hora actual' })
  assert.deepEqual(fieldsOf(range({ startDate: '2026-10-24', startTime: '16:00', endDate: '2026-10-24', endTime: '12:00' })), { end: 'El fin debe ser posterior al inicio' })
  assert.deepEqual(fieldsOf(range({ startDate: '2026-10-24', startTime: '16:00', endDate: '2026-10-24', endTime: '16:00' })), { end: 'El fin debe ser posterior al inicio' })
  assert.equal(range({ endDate: '2027-10-19', endTime: '09:00' }).ok, true) // 365 days ahead
  assert.deepEqual(fieldsOf(range({ endDate: '2027-10-21', endTime: '09:00' })), { end: 'No puede ser a más de 365 días' })
  assert.deepEqual(fieldsOf(range({ startDate: '2027-12-01', startTime: '09:00' })), { start: 'No puede ser a más de 365 días' })
})

test('a value needs its date and its time, both valid', () => {
  assert.deepEqual(fieldsOf(range({ endDate: '2026-10-20' })), { end: 'Indica la fecha y la hora' })
  assert.deepEqual(fieldsOf(range({ startTime: '12:00' })), { start: 'Indica la fecha y la hora' })
  assert.deepEqual(fieldsOf(range({ endDate: '2026-02-31', endTime: '12:00' })), { end: 'Indica una fecha y una hora válidas' })
  assert.deepEqual(fieldsOf(range({ endDate: '2026-10-20', endTime: '25:00' })), { end: 'Indica una fecha y una hora válidas' })
  assert.deepEqual(fieldsOf(range({ startDate: 'mañana', startTime: '12:00', endDate: '2026-10-20', endTime: '12:00' })), { start: 'Indica una fecha y una hora válidas' })
})

test('errors can be read in English too', () => {
  const r = range({ endDate: '2026-10-18', endTime: '23:00' })
  assert.ok(!r.ok)
  assert.equal(tr('en', r.fields.end), 'The end must be later than the current time')
})

const B = (since: number, endsAt: number | null, id = 1) => ({ id, reason: null, since, endsAt })

test('a block is live until its end and active from its start: start included, end excluded', () => {
  const b = B(100, 200)
  assert.deepEqual([99, 100, 199, 200, 201].map((n) => isActive(b, n)), [false, true, true, false, false])
  assert.deepEqual([99, 100, 199, 200, 201].map((n) => isLive(b, n)), [true, true, true, false, false])
  assert.equal(isActive(B(100, null), 10 ** 15), true) // no end
})

test('activeBlock picks the one that is active, not the scheduled or the ended', () => {
  const blocks = [B(0, 50, 1), B(60, 100, 2), B(200, null, 3)]
  assert.equal(activeBlock(blocks, 70)?.id, 2)
  assert.equal(activeBlock(blocks, 55), null)
  assert.equal(activeBlock(blocks, 200)?.id, 3)
})

test('overlap is strict: touching at an end does not count', () => {
  const b = B(100, 200)
  assert.deepEqual([[0, 100], [200, 300], [0, 101], [199, 300], [120, 130], [0, 1000]].map(([s, e]) => overlaps(b, s, e)), [false, false, true, true, true, true])
  assert.equal(overlaps(B(100, null), 10 ** 12, 10 ** 12 + 1), true)
})

test('blockedAt checks an instant against start included and end excluded', () => {
  const blocks = [B(100, 200)]
  assert.deepEqual([99, 100, 199, 200].map((n) => blockedAt(blocks, n)), [false, true, true, false])
})

test('nextBoundary is the nearest start or end after now', () => {
  const blocks = [B(100, 200, 1), B(300, null, 2)]
  assert.equal(nextBoundary(blocks, 50), 100)
  assert.equal(nextBoundary(blocks, 100), 200)
  assert.equal(nextBoundary(blocks, 250), 300)
  assert.equal(nextBoundary(blocks, 300), null)
  assert.equal(nextBoundary([], 0), null)
})

test('a wall time that does not exist (clocks go forward) resolves to the next one that does', () => {
  assert.equal(zonedToEpoch('2026-03-08', '02:30', 'America/New_York'), Date.UTC(2026, 2, 8, 7, 30)) // 03:30 EDT
  assert.equal(zonedToEpoch('2026-03-08', '02:00', 'America/New_York'), Date.UTC(2026, 2, 8, 7, 0)) // 03:00 EDT
  assert.equal(zonedToEpoch('2026-03-08', '03:00', 'America/New_York'), Date.UTC(2026, 2, 8, 7, 0)) // the same instant
  assert.equal(zonedToEpoch('2026-03-08', '01:59', 'America/New_York'), Date.UTC(2026, 2, 8, 6, 59)) // still EST
})

test('an ambiguous wall time (clocks go back) takes the first occurrence', () => {
  assert.equal(zonedToEpoch('2026-11-01', '01:30', 'America/New_York'), Date.UTC(2026, 10, 1, 5, 30)) // EDT, not EST
  assert.equal(zonedToEpoch('2026-11-01', '02:00', 'America/New_York'), Date.UTC(2026, 10, 1, 7, 0)) // EST, unambiguous
})

test('zones whose change happens at midnight', () => {
  // Havana: 2026-03-08 00:00 jumps to 01:00 (UTC-5 to UTC-4); 2026-11-01 01:00 goes back to 00:00.
  assert.equal(zonedToEpoch('2026-03-08', '00:30', 'America/Havana'), Date.UTC(2026, 2, 8, 5, 30)) // 01:30 CDT
  assert.equal(zonedToEpoch('2026-03-08', '01:00', 'America/Havana'), Date.UTC(2026, 2, 8, 5, 0))
  assert.equal(zonedToEpoch('2026-03-08', '00:00', 'America/Havana'), Date.UTC(2026, 2, 8, 5, 0))
  assert.equal(zonedToEpoch('2026-11-01', '00:30', 'America/Havana'), Date.UTC(2026, 10, 1, 4, 30)) // first occurrence
  assert.equal(zonedToEpoch('2026-03-07', '23:59', 'America/Havana'), Date.UTC(2026, 2, 8, 4, 59))
})
