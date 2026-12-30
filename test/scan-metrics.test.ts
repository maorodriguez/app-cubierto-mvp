import { platform, restaurant, switchPage } from './survey-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createSessionToken } from '../src/server/session.ts'
import { recordScan } from '../src/server/qr-scans.ts'
import { resolvePeriod, scanSummary } from '../src/lib/metrics.ts'
import { scanSearchSchema } from '../src/lib/route-search.ts'
import { todayIn } from '../src/lib/dates.ts'

const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string }
g.__platform = platform
type Fn = (o?: { data: unknown }) => Promise<any>
const api = (await import('../src/server/api.ts')) as unknown as Record<'getScanYears' | 'getScanFigures', Fn>

// 4 scans on Monday October 19 at 13 h and 2 on Tuesday 20 at 20 h.
const rows = { byDate: [{ date: '2026-10-19', count: 4 }, { date: '2026-10-20', count: 2 }], byHour: [{ hour: 13, count: 4 }, { hour: 20, count: 2 }] }
const sum = (points: { count: number }[]) => points.reduce((n, p) => n + p.count, 0)

test('scan figures: the three charts add up to the total, with every month, weekday and hour', () => {
  const s = scanSummary(rows, resolvePeriod({}, '2026-10-21'))
  assert.equal(s.total, 6)
  assert.equal(s.peakHour, 13)
  assert.deepEqual([s.evolution.length, s.weekdays.length, s.hours.length], [12, 7, 24])
  assert.deepEqual([sum(s.evolution), sum(s.weekdays), sum(s.hours)], [6, 6, 6])
  assert.deepEqual(s.weekdays.map((p) => p.count), [4, 2, 0, 0, 0, 0, 0])
  assert.equal(s.evolution[9].count, 6)
})

test('scan figures: a tie takes the earliest hour; no scans has none; 62 days go by day and 63 by month', () => {
  const year = resolvePeriod({}, '2026-10-21')
  assert.equal(scanSummary({ byDate: [{ date: '2026-10-19', count: 4 }], byHour: [{ hour: 20, count: 2 }, { hour: 13, count: 2 }] }, year).peakHour, 13)
  const empty = scanSummary({ byDate: [], byHour: [] }, year)
  assert.deepEqual([empty.total, empty.peakHour, sum(empty.hours)], [0, null, 0])
  const days = (to: string) => scanSummary(rows, resolvePeriod({ year: 2026, from: '2026-10-01', to }, '2026-10-21'))
  assert.deepEqual([days('2026-12-01').granularity, days('2026-12-01').evolution.length], ['day', 62])
  assert.deepEqual([days('2026-12-02').granularity, days('2026-12-02').evolution.length], ['month', 12])
  assert.equal(sum(days('2026-12-01').evolution), 6)
})

test('the search of /metrics/qr keeps only the period', () => {
  assert.deepEqual(scanSearchSchema.parse({ year: 2025, from: '2025-01-01', to: '2025-02-01', segment: 'walkin' }), { year: 2025, from: '2025-01-01', to: '2025-02-01' })
})

test('each session reads its own restaurant, page on or off; a host and no session are refused', async () => {
  const [a, b] = [restaurant('escaneos-a'), restaurant('escaneos-b')]
  const at = (iso: string) => Date.parse(iso)
  // 01:30 UTC on October 20 is 20:30 on the 19th in Bogotá.
  for (const iso of ['2026-10-20T01:30:00Z', '2026-10-20T01:40:00Z', '2026-10-19T18:00:00Z']) recordScan(a.db, 'America/Bogota', at(iso))
  recordScan(a.db, 'America/Bogota', at('2025-03-01T18:00:00Z'))
  recordScan(b.db, 'America/Bogota', at('2024-03-01T18:00:00Z'))
  const read = async () => ({ years: await api.getScanYears(), figures: await api.getScanFigures({ data: { year: 2026 } }) })

  g.__session = createSessionToken(a.userId, a.id)
  const off = await read()
  assert.deepEqual(off.years, { years: [2025, 2026], today: todayIn('America/Bogota') })
  assert.deepEqual(off.figures.byDate, [{ date: '2026-10-19', count: 3 }])
  assert.deepEqual(off.figures.byHour, [{ hour: 13, count: 1 }, { hour: 20, count: 2 }])
  assert.equal(off.figures.period.from, '2026-01-01')
  assert.equal(off.figures.today, todayIn('America/Bogota'))
  assert.deepEqual((await api.getScanFigures({ data: { year: 2026, from: '2026-01-01', to: '2026-01-31' } })).byDate, [])
  switchPage(a, true)
  assert.deepEqual(await read(), off)

  g.__session = createSessionToken(b.userId, b.id)
  assert.deepEqual((await api.getScanYears()).years, [2024])
  assert.deepEqual((await api.getScanFigures({ data: { year: 2026 } })).byDate, [])
  b.db.exec("UPDATE users SET role = 'host'")
  await assert.rejects(() => api.getScanYears(), /No autorizado/)
  await assert.rejects(() => api.getScanFigures({ data: {} }), /No autorizado/)
  g.__session = undefined
  await assert.rejects(() => api.getScanYears(), /No autenticado/)
  await assert.rejects(() => api.getScanFigures({ data: {} }), /No autenticado/)
})

test('scan figures: Sunday is the last weekday; hours 0 and 23 and December are counted', () => {
  // 2026-10-25 is a Sunday.
  const s = scanSummary({ byDate: [{ date: '2026-10-25', count: 1 }, { date: '2026-12-31', count: 2 }], byHour: [{ hour: 23, count: 2 }, { hour: 0, count: 1 }] }, resolvePeriod({}, '2026-10-21'))
  assert.deepEqual(s.weekdays.map((p) => p.count), [0, 0, 0, 2, 0, 0, 1])
  assert.deepEqual([s.hours[0].count, s.hours[23].count, s.peakHour, s.evolution[11].count], [1, 2, 23, 2])
})

test('a range includes both ends, an invalid one is ignored, and no year means the current one', async () => {
  const c = restaurant('escaneos-c')
  for (const day of ['09-30', '10-01', '10-15', '10-16']) recordScan(c.db, 'America/Bogota', Date.parse(`2026-${day}T18:00:00Z`))
  g.__session = createSessionToken(c.userId, c.id)
  const read = async (data: object) => api.getScanFigures({ data })
  const dates = (r: { byDate: { date: string }[] }) => r.byDate.map((d) => d.date)
  assert.deepEqual(dates(await read({ year: 2026, from: '2026-10-01', to: '2026-10-15' })), ['2026-10-01', '2026-10-15'])
  const inverted = await read({ year: 2026, from: '2026-10-15', to: '2026-10-01' })
  assert.deepEqual([inverted.period.ranged, dates(inverted).length], [false, 4])

  recordScan(c.db, 'America/Bogota')
  const today = todayIn('America/Bogota')
  const current = await read({})
  assert.equal(current.period.from, `${today.slice(0, 4)}-01-01`)
  assert.ok(dates(current).includes(today))
})
