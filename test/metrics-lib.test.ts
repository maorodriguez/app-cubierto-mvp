import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DAY_RANGE_MAX,
  breakdownByOrigin,
  byWeekday,
  classify,
  filtersOf,
  formatPct,
  hasFilters,
  legend,
  periodSearch,
  resolvePeriod,
  selectRows,
  series,
  summary,
  type MetricRow,
  type Segment,
  type StatusFilter,
} from '../src/lib/metrics.ts'
import { metricsSearchSchema, scanSearchSchema } from '../src/lib/route-search.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'
import { es } from './helpers.ts'

const TODAY = '2026-10-19' // Monday

const row = (over: Partial<MetricRow> = {}): MetricRow => ({ type: BookingType.reservation, status: BookingStatus.finished, origin: 'telefono', date: '2026-10-10', count: 1, pax: 2, ...over })
const walkIn = (over: Partial<MetricRow> = {}) => row({ type: BookingType.walkIn, status: BookingStatus.seated, origin: null, ...over })

// --- period ---
test('resolvePeriod: default year and valid range', () => {
  assert.deepEqual(resolvePeriod({}, TODAY), { year: 2026, from: '2026-01-01', to: '2026-12-31', ranged: false })
  assert.deepEqual(resolvePeriod({ year: 2025 }, TODAY), { year: 2025, from: '2025-01-01', to: '2025-12-31', ranged: false })
  assert.deepEqual(resolvePeriod({ from: '2026-10-01', to: '2026-10-15' }, TODAY), { year: 2026, from: '2026-10-01', to: '2026-10-15', ranged: true })
  assert.deepEqual(resolvePeriod({ from: '2026-10-05', to: '2026-10-05' }, TODAY).ranged, true) // a single day
})

test('resolvePeriod: invalid ranges are ignored', () => {
  const full = { year: 2026, from: '2026-01-01', to: '2026-12-31', ranged: false }
  assert.deepEqual(resolvePeriod({ from: '2026-10-15', to: '2026-10-01' }, TODAY), full) // start after end
  assert.deepEqual(resolvePeriod({ from: '2026-02-30', to: '2026-03-05' }, TODAY), full) // nonexistent date
  assert.deepEqual(resolvePeriod({ from: '2026-10-01' }, TODAY), full) // one end missing
  assert.deepEqual(resolvePeriod({ from: '2025-12-20', to: '2026-01-05' }, TODAY), full) // outside the year
  assert.deepEqual(resolvePeriod({ year: 2025, from: '2026-10-01', to: '2026-10-15' }, TODAY), { year: 2025, from: '2025-01-01', to: '2025-12-31', ranged: false })
  assert.equal(resolvePeriod({ year: 1850 }, TODAY).year, 2026) // absurd year
  assert.equal(resolvePeriod({ year: 2025.5 }, TODAY).year, 2026)
})

test('resolvePeriod: a saved link with a range and no year takes the year of the range', () => {
  const old = { from: '2025-03-01', to: '2025-03-31' }
  assert.deepEqual(resolvePeriod(old, TODAY), { year: 2025, ...old, ranged: true })
  assert.equal(filtersOf(old, TODAY).year, 2025)
  // A written year wins over the range's, which is then outside it.
  assert.deepEqual(resolvePeriod({ year: 2024, ...old }, TODAY), { year: 2024, from: '2024-01-01', to: '2024-12-31', ranged: false })
  // Not a usable range: today's year, whole.
  for (const bad of [{ from: '2025-03-31', to: '2025-03-01' }, { from: '2025-02-30', to: '2025-03-05' }, { from: '1850-03-01', to: '1850-03-31' }, { from: '2025-03-01' }, { from: '2025-12-01', to: '2026-01-31' }])
    assert.deepEqual(resolvePeriod(bad, TODAY), { year: 2026, from: '2026-01-01', to: '2026-12-31', ranged: false })
})

// --- statuses ---
test('classify: each case', () => {
  assert.equal(classify(row({ status: BookingStatus.seated }), TODAY), 'effective')
  assert.equal(classify(row({ status: BookingStatus.finished }), TODAY), 'effective')
  assert.equal(classify(row({ status: BookingStatus.cancelled }), TODAY), 'cancelled')
  assert.equal(classify(row({ status: BookingStatus.upcoming, date: '2026-10-18' }), TODAY), 'noShow') // yesterday
  assert.equal(classify(row({ status: BookingStatus.upcoming, date: TODAY }), TODAY), 'pending') // today
  assert.equal(classify(row({ status: BookingStatus.upcoming, date: '2026-10-20' }), TODAY), 'pending') // tomorrow
  assert.equal(classify(walkIn(), TODAY), 'effective')
  assert.equal(classify(walkIn({ status: BookingStatus.finished }), TODAY), 'effective')
})

const MIX = [
  row({ status: BookingStatus.finished, count: 5, pax: 12 }),
  row({ status: BookingStatus.seated, count: 1, pax: 2 }),
  row({ status: BookingStatus.cancelled, count: 2, pax: 6 }),
  row({ status: BookingStatus.upcoming, date: '2026-10-01', count: 3, pax: 7 }), // no-shows
  row({ status: BookingStatus.upcoming, date: '2026-10-25', count: 4, pax: 9 }), // pending
  walkIn({ count: 14, pax: 30 }),
]
const total = (rows: MetricRow[]) => rows.reduce((n, r) => n + r.count, 0)
const pick = (segment: Segment, status: StatusFilter) => selectRows(MIX, { segment, status }, TODAY)

test('the four statuses add up to Totales', () => {
  const parts = (['effective', 'cancelled', 'noShow', 'pending'] as const).map((s) => total(pick('bookings', s)))
  assert.deepEqual(parts, [6, 2, 3, 4])
  assert.equal(parts.reduce((a, b) => a + b), total(pick('bookings', 'total')))
  assert.equal(total(pick('bookings', 'total')), 15)
})

test('walk-ins: Totales and Efectivas are all of them; Canceladas, No llegaron and Pendientes, zero', () => {
  assert.equal(total(pick('walkin', 'total')), 14)
  assert.equal(total(pick('walkin', 'effective')), 14)
  for (const s of ['cancelled', 'noShow', 'pending'] as const) assert.equal(total(pick('walkin', s)), 0)
})

test('General combines bookings and walk-ins', () => {
  assert.equal(total(pick('general', 'total')), 29)
  assert.equal(total(pick('general', 'effective')), 20)
})

// --- summary ---
test('summary: total and effective by type, in bookings and people', () => {
  const s = summary(MIX, TODAY)
  assert.deepEqual(s.reservation.total, { bookings: 15, people: 36 })
  assert.deepEqual(s.reservation.effective, { bookings: 6, people: 14 })
  assert.deepEqual(s.walkIn.total, { bookings: 14, people: 30 })
  assert.deepEqual(s.walkIn.effective, { bookings: 14, people: 30 })
})

test('summary: percentage by type over effective ones and 0 without data', () => {
  const s = summary([row({ count: 6 }), walkIn({ count: 14 })], TODAY)
  assert.equal(s.share.reservation, 30)
  assert.equal(s.share.walkIn, 70)
  assert.deepEqual(summary([], TODAY).share, { reservation: 0, walkIn: 0 })
  assert.deepEqual(summary([], TODAY).reservation.total, { bookings: 0, people: 0 })
})

// --- percentages and legend ---
test('formatPct and legend: "30.1%", integers without decimals and no NaN with zero total', () => {
  assert.equal(formatPct(30.0997), '30.1%')
  assert.equal(formatPct(30), '30%')
  assert.equal(formatPct(0), '0%')
  const l = legend([{ key: 'r', label: 'Reservas', value: 1204 }, { key: 'w', label: 'Walk-in', value: 2800 }])
  assert.equal(l.total, 4004)
  assert.deepEqual(l.items.map((i) => i.pctText), ['30.1%', '69.9%'])
  const empty = legend([{ key: 'r', label: 'R', value: 0 }])
  assert.deepEqual({ total: empty.total, p: empty.items[0].pctText, n: empty.items[0].pct }, { total: 0, p: '0%', n: 0 })
})

// --- origin ---
test('breakdownByOrigin: sorted by unit, zeros and percentages', () => {
  const rows = [row({ origin: 'telefono', count: 5, pax: 5 }), row({ origin: 'instagram', count: 3, pax: 30 }), row({ origin: 'web', count: 2, pax: 2 }), walkIn({ count: 9 })]
  const r = breakdownByOrigin(rows, 'bookings')
  assert.deepEqual(r.slice(0, 3).map((x) => [x.origin, x.value, x.pct]), [['telefono', 5, 50], ['instagram', 3, 30], ['web', 2, 20]])
  assert.equal(r.length, 6)
  assert.deepEqual(r.slice(3).map((x) => x.value), [0, 0, 0])
  assert.deepEqual(r.slice(3).map((x) => x.origin), ['google', 'metaads', 'restaurante']) // tie: ORIGINS order
  const p = breakdownByOrigin(rows, 'people')
  assert.equal(p[0].origin, 'instagram') // by people, Instagram leads
  assert.deepEqual({ bookings: p[0].bookings, people: p[0].people }, { bookings: 3, people: 30 })
})

test('breakdownByOrigin: without data everything is zero and no NaN', () => {
  const r = breakdownByOrigin([], 'bookings')
  assert.equal(r.length, 6)
  assert.ok(r.every((x) => x.value === 0 && x.pct === 0))
})

// --- series ---
test('series: twelve months with zeros', () => {
  const s = series([row({ date: '2026-03-10', count: 4 }), walkIn({ date: '2026-03-20', count: 2 }), row({ date: '2026-12-31', count: 1 })], 'bookings', resolvePeriod({}, TODAY))
  assert.equal(s.granularity, 'month')
  assert.equal(s.points.length, 12)
  assert.deepEqual(s.points.map((p) => es(p.label)).slice(0, 3), ['ene', 'feb', 'mar'])
  assert.deepEqual(s.points[2].values, { reservation: 4, walkIn: 2 })
  assert.deepEqual(s.points[11].values, { reservation: 1, walkIn: 0 })
  assert.deepEqual(s.points[0].values, { reservation: 0, walkIn: 0 })
})

test('series: one point per day in a short range, with zeros', () => {
  const period = resolvePeriod({ from: '2026-10-01', to: '2026-10-15' }, TODAY)
  const s = series([row({ date: '2026-10-01', pax: 7 }), row({ date: '2026-10-15', pax: 3 })], 'people', period)
  assert.equal(s.granularity, 'day')
  assert.equal(s.points.length, 15)
  assert.deepEqual([s.points[0].key, s.points[14].key], ['2026-10-01', '2026-10-15'])
  assert.deepEqual([s.points[0].values.reservation, s.points[14].values.reservation, s.points[5].values.reservation], [7, 3, 0])
})

test('series: 62 days by day and 63 by month', () => {
  assert.equal(DAY_RANGE_MAX, 62)
  assert.equal(series([], 'bookings', resolvePeriod({ from: '2026-01-01', to: '2026-03-03' }, TODAY)).granularity, 'day') // 62 days
  const long = series([], 'bookings', resolvePeriod({ from: '2026-01-01', to: '2026-03-04' }, TODAY)) // 63 days
  assert.deepEqual([long.granularity, long.points.length], ['month', 12])
})

// --- day of the week ---
test('byWeekday: Monday first, Sunday last, with zeros', () => {
  const rows = [
    row({ date: '2026-10-19', origin: 'telefono', count: 3 }), // Monday
    row({ date: '2026-10-25', origin: 'web', count: 2 }), // Sunday
    walkIn({ date: '2026-10-25', count: 5 }),
  ]
  const w = byWeekday(rows, 'bookings')
  assert.deepEqual(w.map((d) => es(d.label)), ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'])
  assert.deepEqual([w[0].byType, w[0].byOrigin.telefono], [{ reservation: 3, walkIn: 0 }, 3])
  assert.deepEqual([w[6].byType, w[6].byOrigin.web], [{ reservation: 2, walkIn: 5 }, 2])
  assert.equal(w[6].byOrigin.telefono, 0)
  assert.deepEqual(w[3].byType, { reservation: 0, walkIn: 0 })
})

test('byWeekday: walk-ins do not count by origin and the people unit sums people', () => {
  const w = byWeekday([walkIn({ date: '2026-10-19', pax: 4 }), row({ date: '2026-10-19', origin: 'google', pax: 6 })], 'people')
  assert.deepEqual(w[0].byType, { reservation: 6, walkIn: 4 })
  assert.equal(Object.values(w[0].byOrigin).reduce((a, b) => a + b, 0), 6)
})

test('period picked: its address still means that year when it is loaded after New Year', () => {
  const picked = [
    { year: 2026, from: '', to: '' },
    { year: 2026, from: '2026-12-01', to: '2026-12-31' },
  ]
  for (const period of picked) {
    for (const schema of [metricsSearchSchema, scanSearchSchema]) {
      const address = schema.parse(JSON.parse(JSON.stringify(periodSearch(period)))) as Parameters<typeof filtersOf>[0]
      const loaded = resolvePeriod(address, '2027-01-01')
      assert.deepEqual([loaded.year, loaded.from, loaded.to], [2026, period.from || '2026-01-01', period.to || '2026-12-31'])
    }
  }
})

test('hasFilters: anything in the address but the default year', () => {
  for (const search of [{}, { year: 2026 }, { year: 2026, from: undefined }]) assert.equal(hasFilters(search, 2026), false, JSON.stringify(search))
  for (const search of [{ year: 2025 }, { from: '2026-12-01' }, { year: 2026, to: '2026-12-31' }, { segment: 'walkin' as const }]) assert.equal(hasFilters(search, 2026), true, JSON.stringify(search))
})
