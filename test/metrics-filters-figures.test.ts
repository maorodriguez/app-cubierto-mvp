import { test } from 'node:test'
import assert from 'node:assert/strict'
import { find, load, useT } from './load-component.ts'
import { OPERATIONS } from '../src/server/access.ts'
import { can } from '../src/lib/permissions.ts'
import { BookingStatus, BookingType, Origin } from '../src/lib/stored-values.ts'

// What the filter bar of /metrics offers and what its criteria change in the figures. The screen around them: metrics-screen.test.ts.

test('the years of the filter bar need the metrics permission, as the figures do', () => {
  // That each server function asks under its own name is checked in access.test.ts.
  for (const op of ['getMetricYears', 'getMetrics'] as const) {
    assert.equal(OPERATIONS[op], 'metrics', op)
    assert.deepEqual([can('admin', OPERATIONS[op]), can('host', OPERATIONS[op])], [true, false], op)
  }
})

test('filter bar: the year selector offers the years in order and sends the chosen one as a number', async () => {
  const { PeriodFields } = await load<any>('src/components/metrics/filter-bar.tsx', ['PeriodFields'], { useT })
  const changes: object[] = []
  const tree = PeriodFields({ filters: { year: 2026, from: '', to: '' }, years: [2025, 2026], onChange: (patch: object) => changes.push(patch) })
  const select = find(tree, (e) => e.props.name === 'metrics-year')!
  assert.equal(select.props.value, 2026)
  assert.deepEqual([select.props.children].flat(2).map((o: any) => o.props.value), [2025, 2026])
  select.props.onChange({ target: { value: '2025' } })
  assert.deepEqual(changes, [{ year: 2025 }])
})

test('filter bar: the years on offer include today\'s and the one of the URL, once each and in order, down to the selector', async () => {
  const Bar = () => null
  const { MetricControls } = await load<any>('src/components/metrics/controls.tsx', ['MetricControls'], {
    useSearch: () => ({ year: 2024 }),
    useRouterState: () => undefined, // no navigation under way
    useNavigate: () => () => {},
    MetricFilterBar: Bar,
  })
  const bar = find(MetricControls({ years: [2025, 2023], today: '2026-10-19' }), (e) => e.type === Bar)!.props
  assert.deepEqual(bar.years, [2023, 2024, 2025, 2026])
  const { MetricFilterBar, PeriodFields } = await load<any>('src/components/metrics/filter-bar.tsx', ['MetricFilterBar', 'PeriodFields'], { useT })
  assert.equal(find(MetricFilterBar(bar), (e) => e.type === PeriodFields)!.props.years, bar.years)
})

test('figures: the segment and the status of the URL reach the cards, the charts and the origins table', async () => {
  const row = (type: BookingType, status: BookingStatus, count: number) => ({ type, status, origin: type === BookingType.reservation ? Origin.web : null, date: '2026-03-02', count, pax: count })
  const rows = [
    row(BookingType.reservation, BookingStatus.finished, 1),
    row(BookingType.reservation, BookingStatus.cancelled, 2),
    row(BookingType.walkIn, BookingStatus.finished, 4),
  ]
  const data = { rows, today: '2026-10-19', period: { year: 2026, from: '2026-01-01', to: '2026-12-31', ranged: false } }
  const figures = async (search: object) => {
    const { Route } = await load<any>('src/routes/_app.metrics._bookings.index.tsx', ['Route'], {
      createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => data, useSearch: () => search }),
      MetricSummaryCards: 'cards',
      AreaChart: 'area',
      WeekdayChart: 'weekdays',
      OriginTable: 'origins',
    })
    const tree = Route.component()
    const of = (type: string) => find(tree, (e) => e.type === type)?.props
    const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
    return {
      segments: [of('cards')!.segment, of('area')!.segment, of('weekdays')!.segment],
      area: total(of('area')!.data.points.map((p: any) => p.values.reservation + p.values.walkIn)),
      weekdays: total(of('weekdays')!.data.map((p: any) => p.byType.reservation + p.byType.walkIn)),
      origins: of('origins') && total(of('origins')!.rows.map((r: any) => r.value)),
    }
  }
  assert.deepEqual(await figures({}), { segments: ['bookings', 'bookings', 'bookings'], area: 3, weekdays: 3, origins: 3 })
  assert.deepEqual(await figures({ status: 'cancelled' }), { segments: ['bookings', 'bookings', 'bookings'], area: 2, weekdays: 2, origins: 2 })
  assert.deepEqual(await figures({ segment: 'walkin' }), { segments: ['walkin', 'walkin', 'walkin'], area: 4, weekdays: 4, origins: undefined })
  assert.deepEqual(await figures({ segment: 'general', status: 'effective' }), { segments: ['general', 'general', 'general'], area: 5, weekdays: 5, origins: undefined })
})
