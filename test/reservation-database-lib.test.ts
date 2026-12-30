import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RECORD_FILTERS, RECORD_PAGE_SIZE, hasRecordFilters, normalizeRecordFilters } from '../src/lib/reservation-database.ts'

test('no criteria: default values', () => {
  assert.deepEqual(normalizeRecordFilters({}), DEFAULT_RECORD_FILTERS)
  assert.equal(RECORD_PAGE_SIZE, 25)
  assert.equal(hasRecordFilters(DEFAULT_RECORD_FILTERS), false)
})

test('valid dates, nonexistent dates and inverted range', () => {
  assert.deepEqual(pick(normalizeRecordFilters({ from: '2026-10-01', to: '2026-10-15' }), ['from', 'to']), { from: '2026-10-01', to: '2026-10-15' })
  assert.deepEqual(pick(normalizeRecordFilters({ from: '2026-10-05', to: '2026-10-05' }), ['from', 'to']), { from: '2026-10-05', to: '2026-10-05' })
  assert.deepEqual(pick(normalizeRecordFilters({ from: '2026-02-30', to: '2026-03-05' }), ['from', 'to']), { from: '', to: '2026-03-05' }) // nonexistent: only that one
  assert.deepEqual(pick(normalizeRecordFilters({ from: '2026-10-15', to: '2026-10-01' }), ['from', 'to']), { from: '', to: '' }) // inverted: both
  assert.deepEqual(pick(normalizeRecordFilters({ from: 'ayer' }), ['from', 'to']), { from: '', to: '' })
  assert.equal(normalizeRecordFilters({ from: '2026-10-01' }).from, '2026-10-01') // a single end is valid
})

test('people: minimum and maximum, inconsistent and non-integer', () => {
  assert.deepEqual(pick(normalizeRecordFilters({ min: 4, max: 6 }), ['min', 'max']), { min: 4, max: 6 })
  assert.deepEqual(pick(normalizeRecordFilters({ min: 4, max: 4 }), ['min', 'max']), { min: 4, max: 4 })
  assert.deepEqual(pick(normalizeRecordFilters({ min: 7, max: 3 }), ['min', 'max']), { min: null, max: null })
  assert.deepEqual(pick(normalizeRecordFilters({ min: 0, max: -2 }), ['min', 'max']), { min: null, max: null })
  assert.deepEqual(pick(normalizeRecordFilters({ min: 2.5, max: '5' }), ['min', 'max']), { min: null, max: null })
  assert.deepEqual(pick(normalizeRecordFilters({ min: 3 }), ['min', 'max']), { min: 3, max: null })
})

test('a number too large to be exact is ignored, by the list and by the download', async () => {
  const { searchFromQuery } = await import('../src/server/export.ts')
  const { customersSearchSchema } = await import('../src/lib/route-search.ts')
  const huge = searchFromQuery(new URLSearchParams('min=100000000000000000000&max=100000000000000000000&zone=100000000000000000000'))
  for (const search of [huge, customersSearchSchema.parse(huge)]) assert.deepEqual(pick(normalizeRecordFilters(search), ['min', 'max', 'zone']), { min: null, max: null, zone: null })
})

test('unknown status and origin are ignored', () => {
  assert.equal(normalizeRecordFilters({ status: 'cancelled' }).status, 'cancelled')
  assert.equal(normalizeRecordFilters({ status: 'perdida' }).status, 'all')
  assert.equal(normalizeRecordFilters({ origin: 'instagram' }).origin, 'instagram')
  assert.equal(normalizeRecordFilters({ origin: 'radio' }).origin, 'all')
})

test('zone, table, text and birthday', () => {
  assert.equal(normalizeRecordFilters({ zone: 3 }).zone, 3)
  assert.equal(normalizeRecordFilters({ zone: 'x' }).zone, null)
  assert.equal(normalizeRecordFilters({ zone: 0 }).zone, null)
  assert.equal(normalizeRecordFilters({ table: ' T2 ' }).table, 'T2')
  assert.equal(normalizeRecordFilters({ table: 7 }).table, '')
  assert.equal(normalizeRecordFilters({ q: '  ana ' }).q, 'ana')
  assert.equal(normalizeRecordFilters({ q: 'a'.repeat(300) }).q.length, 100)
  assert.equal(normalizeRecordFilters({ birthday: true }).birthday, true)
  assert.equal(normalizeRecordFilters({ birthday: 'true' }).birthday, false)
})

test('invalid page falls back to the first', () => {
  assert.equal(normalizeRecordFilters({ page: 3 }).page, 3)
  for (const p of [0, -1, 1.5, 'a', null]) assert.equal(normalizeRecordFilters({ page: p }).page, 1)
})

test('hasRecordFilters detects each criterion and does not count the page', () => {
  const base = DEFAULT_RECORD_FILTERS
  for (const patch of [{ q: 'a' }, { from: '2026-01-01' }, { to: '2026-01-01' }, { status: 'cancelled' as const }, { zone: 1 }, { table: 'T1' }, { origin: 'web' as const }, { min: 2 }, { max: 4 }, { birthday: true }])
    assert.equal(hasRecordFilters({ ...base, ...patch }), true, JSON.stringify(patch))
  assert.equal(hasRecordFilters({ ...base, page: 4 }), false)
})

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((k) => [k, o[k]])) as Pick<T, K>
}

test('recordSearch does not write default values', async () => {
  const { recordSearch } = await import('../src/lib/reservation-database.ts')
  assert.deepEqual(Object.values(recordSearch(DEFAULT_RECORD_FILTERS)).filter((v) => v !== undefined), [])
  assert.deepEqual(recordSearch({ ...DEFAULT_RECORD_FILTERS, q: 'ana', status: 'cancelled', zone: 3, min: 2, birthday: true, page: 2 }), {
    q: 'ana', from: undefined, to: undefined, status: 'cancelled', zone: 3, table: undefined, origin: undefined, min: 2, max: undefined, birthday: true, page: 2,
  })
})

test('formatDateTime uses the restaurant\'s time zone', async () => {
  const { formatDateTime } = await import('../src/lib/reservation-database.ts')
  const ms = Date.parse('2026-10-20T03:30:00Z')
  assert.equal(formatDateTime(ms, 'America/Bogota'), '19/10/2026 22:30')
  assert.equal(formatDateTime(ms, 'UTC'), '20/10/2026 03:30')
  assert.equal(formatDateTime(Date.parse('2026-01-01T05:00:00Z'), 'America/Bogota'), '01/01/2026 00:00') // midnight without "24:00"
})
