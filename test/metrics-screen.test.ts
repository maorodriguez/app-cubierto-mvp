import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { all, expand, fakes, find, load, text, useT, type Element } from './load-component.ts'
import { es } from '../src/i18n/es/index.ts'

// The /metrics screen around its charts: the download link, and the loading and error states.

const link = await load<any>('src/components/customers/export-link.tsx', ['ExportLink', 'exportHref'], { useT })

test('filter bar: the export link carries year, range, segment and status, never the unit', async () => {
  const { MetricFilterBar } = await load<any>('src/components/metrics/filter-bar.tsx', ['MetricFilterBar'], { useT, ...link })
  const href = (over: object) => {
    const filters = { year: 2026, from: '', to: '', segment: 'bookings', unit: 'people', status: 'total', ...over }
    const found = find(MetricFilterBar({ filters, years: [2026], active: false, onChange() {}, onClear() {} }), (e) => e.type === link.ExportLink)!
    assert.equal(found.props.testId, 'metrics-export')
    return found.props.href
  }
  for (const segment of ['bookings', 'walkin', 'general']) assert.equal(href({ segment }), `/api/export/metrics?year=2026&segment=${segment}&status=total`)
  assert.equal(href({ from: '2026-10-01', to: '2026-10-15', status: 'noShow' }), '/api/export/metrics?year=2026&from=2026-10-01&to=2026-10-15&segment=bookings&status=noShow')
})

const Bar = () => null
const Outlet = () => null
async function screen(over: Record<string, unknown> = {}) {
  let search: object = {}
  let location: object = { pathname: '/customers', search: {} }
  let retried = 0
  const navigations: any[] = []
  const data = { rows: [], years: [2025], today: '2026-10-19', period: {} }
  const fakes = {
    useT,
    useRouter: () => ({ invalidate: async () => void retried++ }),
    useNavigate: () => (to: any) => void navigations.push(to),
    getMetrics: () => {},
    getMetricYears: () => {},
    Outlet,
    MetricFilterBar: Bar,
    useSearch: () => search,
    useMatch: () => undefined,
    useRouterState: ({ select }: any) => select({ location }),
    createFileRoute: (path: string) => (options: object) => ({ ...options, path, useSearch: () => search, useLoaderData: () => data }),
    ...over,
  }
  const controls = await load<any>('src/components/metrics/controls.tsx', ['MetricControls', 'MetricsLoading'], fakes)
  const error = await load<any>('src/components/load-error.tsx', ['LoadError'], { ...fakes, useState: (value: unknown) => [value, () => {}] })
  const route = async (file: string) => (await load<any>(file, ['Route'], { ...fakes, ...controls })).Route
  const Route = await route('src/routes/_app.metrics._bookings.tsx')
  // Calls the components of the route and controls files; the filter bar and the outlet stay as elements.
  const expand = (node: any): any => {
    if (Array.isArray(node)) return node.map(expand)
    if (!node || typeof node !== 'object' || !('props' in node)) return node
    const { type, props } = node as Element
    if (type === Bar || type === Outlet) return node
    const out = typeof type === 'function' ? type(props) : null
    return out != null ? expand(out) : { type, props: { ...props, children: expand(props.children) } }
  }
  return { Route, route, expand, controls, error, navigations, search: (s: object) => (search = s), going: (l: object) => (location = l), retried: () => retried }
}

test('loading: the filter bar lives in a route a new period does not reload, and no loading state draws one', async () => {
  const { Route, route, expand, controls } = await screen()
  const bar = (tree: unknown) => find(tree, (e) => e.type === Bar)
  assert.equal(Route.loaderDeps, undefined)
  const page = expand(Route.component({}))
  assert.deepEqual(bar(page)!.props.years, [2025, 2026])
  assert.notEqual(find(page, (e) => e.type === Outlet), undefined)

  const figures = await route('src/routes/_app.metrics._bookings.index.tsx')
  assert.equal(figures.path, '/_app/metrics/_bookings/')
  assert.deepEqual(figures.loaderDeps({ search: { year: 2025, from: 'a', to: 'b', segment: 'walkin' } }), { year: 2025, from: 'a', to: 'b' })
  assert.equal(figures.pendingComponent, controls.MetricsLoading)
  const tree = expand(figures.pendingComponent({}))
  assert.equal(bar(tree), undefined)
  assert.equal(text(find(tree, (e) => e.props.role === 'status')), 'Loading…')
  assert.equal(find(expand(figures.component({})), (e) => e.type === Bar), undefined)
})

test('loading: from another screen, that screen stays until the years arrive, then the filter bar shows before the figures', async () => {
  const deferred = () => {
    let resolve!: (value: object) => void
    return { promise: new Promise<object>((r) => (resolve = r)), resolve }
  }
  const years = deferred()
  const figures = deferred()
  const { Route, route } = await screen({ getMetricYears: () => years.promise, getMetrics: () => figures.promise })
  const options = ({ path: _, useSearch: _s, useLoaderData: _d, ...rest }: any) => rest
  const root = createRootRoute()
  const customers = createRoute({ getParentRoute: () => root, path: '/customers' })
  const layout = createRoute({ ...options(Route), getParentRoute: () => root, path: '/metrics' })
  const index = createRoute({ ...options(await route('src/routes/_app.metrics._bookings.index.tsx')), getParentRoute: () => layout, path: '/' })
  // The real router, as in the browser, with a short threshold instead of 1 s.
  const router = createRouter({ routeTree: root.addChildren([customers, layout.addChildren([index])]), history: createMemoryHistory({ initialEntries: ['/customers'] }), isServer: false, origin: 'http://localhost', defaultPendingMs: 5 } as any)
  const shown = () => router.state.matches.slice(1).map((m: any) => `${m.routeId} ${m.status}`)
  const settle = () => new Promise((r) => setTimeout(r, 40))
  await router.load()
  assert.deepEqual(shown(), ['/customers success'])

  const entering = router.navigate({ to: '/metrics' } as any)
  await settle()
  assert.deepEqual(shown(), ['/customers success'])
  years.resolve({ years: [2025], today: '2026-10-19' })
  await settle()
  assert.deepEqual(shown(), ['/metrics success', '/metrics/ pending'])
  figures.resolve({ rows: [] })
  await entering
  assert.deepEqual(shown(), ['/metrics success', '/metrics/ success'])
})

test('error: an alert with a retry that reruns the loader', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }) // the focus hand-back needs a document
  const { Route, route, expand, error, retried } = await screen()
  // Both routes leave it to the router's shared screen, which each of them gets on its own: an error of the figures does not reach the parent's.
  for (const { errorComponent } of [Route, await route('src/routes/_app.metrics._bookings.index.tsx')]) assert.equal(errorComponent, undefined)
  const tree = expand(error.LoadError({ error: new Error('no such table: bookings') }))
  assert.equal(find(tree, (e) => e.props.role === 'alert')!.props['data-testid'], 'load-error')
  assert.match(text(tree), /^This page could not be loaded\./)
  find(tree, (e) => e.type === 'button')!.props.onClick()
  assert.equal(retried(), 1)
  assert.equal(es['common.loadFailed'], 'No se pudo cargar la página.')
  assert.equal(es['common.retry'], 'Reintentar')
})

test('filter bar: a change writes only non-default criteria, a new year drops the range, and clear empties the URL', async () => {
  const { controls, navigations, search } = await screen()
  search({ year: 2025, from: '2025-01-01', to: '2025-02-01', segment: 'walkin' })
  const bar = find(controls.MetricControls({ years: [2025], today: '2026-10-19' }), (e) => e.type === Bar)!.props
  assert.equal(bar.active, true)
  const written = () => JSON.parse(JSON.stringify(navigations.at(-1).search()))
  bar.onChange({ unit: 'people' })
  assert.deepEqual(written(), { year: 2025, from: '2025-01-01', to: '2025-02-01', segment: 'walkin', unit: 'people' })
  bar.onChange({ year: 2026 })
  assert.deepEqual(written(), { year: 2026, segment: 'walkin' })
  bar.onChange({ segment: 'bookings', from: '', to: '' })
  assert.deepEqual(written(), { year: 2025 })
  bar.onClear()
  assert.deepEqual(navigations.at(-1), { replace: true, search: {} })
})

const barOf = (tree: unknown) => find(tree, (e) => e.type === Bar)!.props

test('filter bar: a period picked writes its year, also the current one, which is no filter to clear', async () => {
  const { controls, navigations, search } = await screen()
  const bar = () => barOf(controls.MetricControls({ years: [2025], today: '2026-12-31' }))
  const written = () => JSON.parse(JSON.stringify(navigations.at(-1).search()))
  // The screen shows 2026; the server may already be in 2027 when these load.
  bar().onChange({ from: '2026-12-01' })
  assert.deepEqual(written(), { year: 2026, from: '2026-12-01' })
  bar().onChange({ to: '2026-12-31' })
  assert.deepEqual(written(), { year: 2026, to: '2026-12-31' })
  bar().onChange({ segment: 'walkin' }) // no period picked: none written
  assert.deepEqual(written(), { segment: 'walkin' })
  search({ year: 2025 })
  bar().onChange({ year: 2026 })
  assert.deepEqual(written(), { year: 2026 })
  search({ year: 2026 })
  assert.equal(bar().active, false)
  bar().onChange({ unit: 'people' }) // the year picked stays
  assert.deepEqual(written(), { year: 2026, unit: 'people' })
  search({ year: 2026, unit: 'people' })
  assert.equal(bar().active, true)
  search({ year: 2026, from: '2026-12-01' }) // a range of the current year is one to clear
  assert.equal(bar().active, true)
})

test('filter bar: with an empty URL the year is today\'s, and it goes in the export link', async () => {
  const { controls } = await screen()
  const bar = barOf(controls.MetricControls({ years: [2025], today: '2026-10-19' }))
  assert.equal(bar.filters.year, 2026)
  assert.equal(bar.active, false)
  const { MetricFilterBar } = await load<any>('src/components/metrics/filter-bar.tsx', ['MetricFilterBar'], { useT, ...link })
  assert.equal(find(MetricFilterBar(bar), (e) => e.type === link.ExportLink)!.props.href, '/api/export/metrics?year=2026&segment=bookings&status=total')
})

test('filter bar: left open over New Year, the year is that of the figures on screen', async () => {
  let asked: any
  const { controls, navigations, search } = await screen({ useMatch: (options: any) => ((asked = options), options.select({ loaderData: { today: '2027-01-01' } })) })
  const bar = barOf(controls.MetricControls({ years: [2025], today: '2026-12-31' }))
  assert.equal(asked.from, '/_app/metrics/_bookings/')
  assert.equal(bar.filters.year, 2027)
  assert.deepEqual(bar.years, [2025, 2027])
  bar.onChange({ year: 2026 })
  assert.equal(navigations.at(-1).search().year, 2026)
  search({ year: 2026 }) // no longer the year of the figures' day: one to clear
  assert.equal(barOf(controls.MetricControls({ years: [2025], today: '2026-12-31' })).active, true)
})

test('filter bar: it shows the criteria of the navigation under way, and keeps them on the next change', async () => {
  const { controls, navigations, search, going } = await screen()
  search({})
  going({ pathname: '/metrics', search: { year: 2025 } })
  const bar = barOf(controls.MetricControls({ years: [2025], today: '2026-10-19' }))
  assert.equal(bar.filters.year, 2025)
  bar.onChange({ segment: 'general' })
  assert.deepEqual(JSON.parse(JSON.stringify(navigations.at(-1).search())), { year: 2025, segment: 'general' })
  going({ pathname: '/customers', search: { year: 2024 } }) // leaving: another screen's query is not ours
  assert.equal(barOf(controls.MetricControls({ years: [2025], today: '2026-10-19' })).filters.year, 2026)
})

test('tabs: the strip is the same element on both tabs, so the pressed button keeps its focus', async () => {
  let pathname = '/metrics'
  const { MetricTabs } = await load<any>('src/components/metrics/metric-tabs.tsx', ['MetricTabs'], { useT, Tabs: 'Tabs', useNavigate: () => () => {}, useRouterState: ({ select }: any) => select({ location: { pathname, search: {} }, resolvedLocation: { pathname } }) })
  const bookings = MetricTabs()
  pathname = '/metrics/qr'
  const qr = MetricTabs()
  assert.deepEqual([bookings.props.value, qr.props.value], ['bookings', 'qr'])
  assert.equal(qr.props.key, bookings.props.key) // a key that follows the tab would mount a new strip
})

test('the bookings charts carry a legend with the figure of each series', async () => {
  const scope = { ...fakes(), useT }
  const parts = await load('src/components/metrics/chart-parts.tsx', ['niceScale', 'compact', 'TYPE_COLOR', 'ORIGIN_COLOR', 'useHitFocus', 'SrTable', 'ChartCard'], scope)
  const chart = async (file: string, name: string, data: unknown) => {
    const mod = await load<any>(file, [name], { ...scope, ...parts, useWidth: () => ({ ref: () => {}, width: 640 }) })
    const tree = expand(mod[name]({ data, segment: 'general', unit: 'bookings' }))
    return ['reservation', 'walkIn'].map((k) => text(find(tree, (e) => e.props['data-testid'] === `legend-${k}`)))
  }
  const byType = { reservation: 3, walkIn: 1 }
  const figures = [/3 · 75%$/, /1 · 25%$/]
  for (const items of [
    await chart('src/components/metrics/area-chart.tsx', 'AreaChart', { granularity: 'day', points: [{ key: 'd1', label: 'd1', values: byType }] }),
    await chart('src/components/metrics/weekday-chart.tsx', 'WeekdayChart', [{ weekday: 1, label: { key: 'metrics.weekdayShort.1' }, byType, byOrigin: {} }]),
  ])
    items.forEach((item, i) => assert.match(item, figures[i]))
})

test('filter bar: the year and the dates show the period, stay inside its year and write what is chosen', async () => {
  const { MetricFilterBar } = await load<any>('src/components/metrics/filter-bar.tsx', ['MetricFilterBar'], { useT, ...link })
  const changes: object[] = []
  const filters = { year: 2025, from: '2025-02-01', to: '2025-02-28', segment: 'bookings', unit: 'people', status: 'total' }
  const tree = expand(MetricFilterBar({ filters, years: [2024, 2025], active: true, onChange: (patch: object) => changes.push(patch), onClear() {} }))
  const control = (id: string) => find(tree, (e) => e.props['data-testid'] === id)!
  assert.equal(control('metrics-year').props.value, 2025)
  assert.deepEqual(all(control('metrics-year'), (e) => e.type === 'option').map((o) => o.props.value), [2024, 2025])
  for (const [id, value] of [['metrics-from', '2025-02-01'], ['metrics-to', '2025-02-28']]) {
    const { type, min, max, value: shown } = control(id).props
    assert.deepEqual([type, shown, min, max], ['date', value, '2025-01-01', '2025-12-31'])
  }
  control('metrics-year').props.onChange({ target: { value: '2024' } })
  control('metrics-from').props.onChange({ target: { value: '2025-03-01' } })
  control('metrics-to').props.onChange({ target: { value: '2025-03-31' } })
  assert.deepEqual(changes, [{ year: 2024 }, { from: '2025-03-01' }, { to: '2025-03-31' }])
})
