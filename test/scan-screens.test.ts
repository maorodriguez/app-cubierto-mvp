import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { all, expand, fakes, find, i18n, load, reactFakes, text, type Element } from './load-component.ts'
import { resolvePeriod, scanSummary } from '../src/lib/metrics.ts'
import { scanSearchSchema } from '../src/lib/route-search.ts'

// The "Métricas QR" tab: figures and charts, the tabs, the period bar and the two routes.

const byId = (tree: unknown, id: string) => find(tree, (e) => e.props['data-testid'] === id)

async function mountFigures(rows: Parameters<typeof scanSummary>[0], locale: 'es' | 'en' = 'es', range: { from?: string; to?: string } = {}) {
  const react = reactFakes()
  const base = { ...fakes(react.fakes), useT: i18n(locale), useWidth: () => ({ ref: () => {}, width: 303 }) }
  const parts = await load('src/components/metrics/chart-parts.tsx', ['niceScale', 'compact', 'TYPE_COLOR', 'ORIGIN_COLOR', 'useHitFocus', 'SrTable', 'ChartCard'], base)
  const { AreaBody } = await load('src/components/metrics/area-chart.tsx', ['AreaBody'], { ...base, ...parts })
  const { BarsBody } = await load('src/components/metrics/weekday-chart.tsx', ['BarsBody'], { ...base, ...parts })
  const { ScanFigures } = await load('src/components/metrics/scan-figures.tsx', ['ScanFigures'], { ...base, AreaBody, BarsBody })
  const data = scanSummary(rows, resolvePeriod(range, '2026-10-21'))
  return react.mount<any>(() => expand(ScanFigures({ data })))
}
const figures = async (...args: Parameters<typeof mountFigures>) => (await mountFigures(...args)).current

test('figures: total, peak hour and three charts of one series without a legend, with the 24 hours reachable', async () => {
  const tree = await figures({ byDate: [{ date: '2026-10-19', count: 4 }], byHour: [{ hour: 9, count: 4 }] })
  assert.equal(text(byId(tree, 'scan-card-total')), '4')
  assert.equal(text(byId(tree, 'scan-card-peak')), '09:00')
  assert.equal(byId(tree, 'legend'), undefined)
  const hits = all(tree, (e) => /^hour-hit-/.test(e.props['data-testid'] ?? ''))
  assert.equal(hits.length, 24)
  assert.equal(hits[9].props['aria-label'], '09:00: 4 escaneos')
  assert.deepEqual(hits.map((h) => h.props.tabIndex).filter((i) => i === 0).length, 1)
  assert.equal(byId(tree, 'area-hit-9')!.props['aria-label'], 'oct: 4 escaneos')
  assert.equal(all(tree, (e) => /^weekday-hit-/.test(e.props['data-testid'] ?? '')).length, 7)
  // one color, not the one of bookings nor of walk-ins
  const fills = new Set(all(tree, (e) => e.type === 'rect' && !!e.props.fill && e.props.fill !== 'transparent').map((e) => e.props.fill))
  assert.deepEqual([...fills], ['var(--series-3)'])
  // only some hours carry a label on a phone; the seven days always do
  const labels = (chart: string) => all(find(tree, (e) => e.type === 'svg' && !!find(e, (x) => x.props['data-testid']?.startsWith(chart))), (e) => e.type === 'text' && e.props.textAnchor === 'middle').map(text)
  assert.deepEqual(labels('hour-hit'), ['0', '3', '6', '9', '12', '15', '18', '21'])
  assert.equal(labels('weekday-hit').length, 7)
  assert.equal(all(tree, (e) => e.type === 'table').length, 3)
})

test('figures without scans: 0, "Sin escaneos" and the empty message in the three charts', async () => {
  const tree = await figures({ byDate: [], byHour: [] })
  assert.equal(text(byId(tree, 'scan-card-total')), '0')
  assert.equal(text(byId(tree, 'scan-card-peak')), 'Sin escaneos')
  const empty = all(tree, (e) => e.props['data-testid'] === 'chart-empty')
  assert.deepEqual(empty.map(text), Array(3).fill('Sin resultados para este periodo'))
  assert.equal(find(tree, (e) => e.type === 'svg'), undefined)
})

test('tabs: changing tab keeps year, from and to and nothing else', async () => {
  const navigations: any[] = []
  const location = { pathname: '/metrics', search: { year: 2025, from: '2025-10-01', to: '2025-10-15', segment: 'walkin' } }
  const { MetricTabs } = await load('src/components/metrics/metric-tabs.tsx', ['MetricTabs'], { useT: i18n('es'), Tabs: 'Tabs', useNavigate: () => (to: any) => void navigations.push(to), useRouterState: ({ select }: any) => select({ location }) })
  const tabs = MetricTabs() as Element
  assert.deepEqual(tabs.props.items.map((i: any) => i.label), ['Métricas de reservas', 'Métricas QR'])
  tabs.props.onChange('qr')
  tabs.props.onChange('bookings')
  const period = { year: 2025, from: '2025-10-01', to: '2025-10-15' }
  assert.deepEqual(navigations, [{ to: '/metrics/qr', search: period }, { to: '/metrics', search: period }])
})

test('tabs: the selected tab is the one being opened; leaving the module it stays on the screen still shown', async () => {
  let state = {}
  const { MetricTabs } = await load('src/components/metrics/metric-tabs.tsx', ['MetricTabs'], { useT: i18n('es'), Tabs: 'Tabs', useNavigate: () => () => {}, useRouterState: ({ select }: any) => select(state) })
  const selected = (pathname: string, shown = pathname) => {
    state = { location: { pathname, search: {} }, resolvedLocation: { pathname: shown } }
    return (MetricTabs() as Element).props.value
  }
  assert.equal(selected('/metrics'), 'bookings')
  assert.equal(selected('/metrics/qr'), 'qr')
  assert.equal(selected('/metrics/qr/'), 'qr')
  assert.equal(selected('/metrics/qr', '/metrics'), 'qr')
  assert.equal(selected('/metrics', '/metrics/qr'), 'bookings')
  assert.equal(selected('/reservations', '/metrics/qr'), 'qr')
})

// The pressed button keeps the focus because the layout that draws it stays matched across the switch, so React does not remount it.
// The DOM focus itself needs a browser. Paths and parents are the ones of the generated route tree.
test('tabs: both screens render under the layout that owns the strip, which stays mounted across the switch', async () => {
  const files = ['', '._bookings', '._bookings.index', '.qr', '.qr.index'].map((f) => `src/routes/_app.metrics${f}.tsx`)
  assert.deepEqual(readdirSync('src/routes').filter((f) => f.startsWith('_app.metrics')).sort(), files.map((f) => f.slice('src/routes/'.length)).sort())
  const tree = readFileSync('src/routeTree.gen.ts', 'utf8')
  const root = createRootRoute()
  const built = new Map<string, { route: any; children: any[] }>()
  for (const file of files) {
    const [, imported] = tree.match(new RegExp(`import \\{ Route as (\\w+) \\} from './${file.slice('src/'.length, -'.tsx'.length).replaceAll('.', '\\.')}'`))!
    const [, name, update] = tree.match(new RegExp(`const (\\w+) = ${imported}\\.update\\(\\{([^}]*)\\}`))!
    const { id, path, getParentRoute: parentName } = Object.fromEntries([...update.matchAll(/(\w+): (?:\(\) => )?'?([^',\n]+)'?,/g)].map((m) => [m[1], m[2]]))
    const { Route } = await load<any>(file, ['Route'], {
      guard: (permission: string) => permission,
      Outlet: 'Outlet',
      getMetricYears: () => ({ years: [], today: '2026-10-21' }),
      getMetrics: () => ({}),
      getScanYears: () => ({ years: [], today: '2026-10-21' }),
      getQrTarget: () => ({}),
      getScanFigures: () => ({}),
      MetricTabs: 'MetricTabs',
      createFileRoute: () => (options: object) => options,
    })
    const parent = built.get(parentName)
    assert.equal(!!parent, file !== files[0], `${file} is under the metrics layout`)
    const route = createRoute({ ...Route, beforeLoad: undefined, pendingComponent: undefined, getParentRoute: () => parent?.route ?? root, ...(path ? { path } : { id }) } as any)
    built.set(name, { route, children: [] })
    parent?.children.push(route)
    if (parent) assert.doesNotMatch(readFileSync(file, 'utf8'), /MetricTabs/, `${file} draws no strip of its own`)
    else {
      const layout = expand(Route.component({}))
      const drawn = all(layout, (e) => ['MetricTabs', 'Outlet'].includes(e.type as string))
      assert.deepEqual(drawn.map((e) => e.type), ['MetricTabs', 'Outlet'])
      // A key on the strip or around it that changes with the tab would remount it.
      assert.deepEqual(all(layout, (e) => e.props.key !== undefined), [], 'nothing remounts the strip')
      assert.equal(Route.beforeLoad, 'metrics', 'the guard of the module is on the layout')
    }
  }
  for (const { route, children } of [...built.values()].reverse()) if (children.length) route.addChildren(children)
  const router = createRouter({ routeTree: root.addChildren([built.get('AppMetricsRoute')!.route]), history: createMemoryHistory({ initialEntries: ['/metrics'] }), isServer: false, origin: 'http://localhost' } as any)
  await router.load()
  for (const [to, screen] of [['/metrics', '_bookings'], ['/metrics/qr', 'qr'], ['/metrics', '_bookings']]) {
    await router.navigate({ to } as any)
    const matched = router.state.matches.map((m: any) => m.routeId as string)
    assert.equal(matched[1], '/metrics', `${to} keeps the layout`)
    assert.ok(matched[2].includes(screen), `${to} shows its screen: ${matched}`)
  }
})

test('figures: hovering or focusing a bar outlines it and leaves every bar opaque', async () => {
  const view = await mountFigures({ byDate: [{ date: '2026-10-19', count: 4 }, { date: '2026-10-20', count: 2 }], byHour: [{ hour: 9, count: 4 }, { hour: 13, count: 2 }] })
  const bars = (chart: string) => all(byId(view.current, `chart-${chart}`), (e) => e.type === 'rect' && String(e.props.fill).startsWith('var(--series'))
  for (const [chart, hit] of [['weekday', 'weekday-hit-0-scans'], ['hour', 'hour-hit-9-scans']]) {
    for (const show of ['onFocus', 'onPointerMove']) {
      byId(view.current, hit)!.props[show]()
      assert.deepEqual(bars(chart).map((b) => [b.props.opacity, b.props.fillOpacity, b.props.style, b.props.className]), [Array(4).fill(undefined), Array(4).fill(undefined)])
      // A ring of 2 px outside the bar: the stroke is 4, and the fill, painted over it, covers the inner half.
      assert.deepEqual(bars(chart).map((b) => b.props.stroke), ['var(--color-ink)', undefined])
      assert.deepEqual([bars(chart)[0].props.strokeWidth, bars(chart)[0].props.paintOrder], [4, 'stroke'])
      byId(view.current, hit)!.props.onBlur()
      assert.deepEqual(bars(chart).map((b) => b.props.stroke), [undefined, undefined])
    }
  }
})

test('period bar: offers the current year, writes only the period, drops the range with a new year and clears', async () => {
  const navigations: any[] = []
  let search: object = {}
  const { ScanControls } = await load('src/components/metrics/scan-controls.tsx', ['ScanControls'], {
    useT: i18n('es'),
    PeriodFields: 'PeriodFields',
    useMatch: () => undefined,
    useSearch: () => search,
    useRouterState: ({ select }: any) => select({ location: { pathname: '/metrics/qr', search } }),
    useNavigate: () => (to: any) => void navigations.push(to),
  })
  const bar = () => ScanControls({ years: [2025], today: '2026-10-21' }) as Element
  const fields = () => find(bar(), (e) => e.type === 'PeriodFields')!.props
  const clear = () => byId(bar(), 'metrics-clear')
  const written = () => JSON.parse(JSON.stringify(navigations.at(-1).search()))
  search = { segment: 'walkin' } // not a criterion here
  assert.equal(clear(), undefined)
  assert.deepEqual(fields().years, [2025, 2026])
  search = { year: 2025, from: '2025-01-01', to: '2025-02-01' }
  fields().onChange({ to: '2025-03-01' })
  assert.deepEqual(written(), { year: 2025, from: '2025-01-01', to: '2025-03-01' })
  fields().onChange({ year: 2026 })
  assert.deepEqual(written(), { year: 2026 })
  search = { year: 2026 } // the current year, written: nothing to clear
  assert.equal(clear(), undefined)
  search = { year: 2026, from: '2026-10-01' } // its range is something to clear
  assert.notEqual(clear(), undefined)
  search = {}
  fields().onChange({ from: '2026-10-01' }) // the year on screen goes with it, also if the server is in the next one by then
  assert.deepEqual(written(), { year: 2026, from: '2026-10-01' })
  search = { year: 2025 }
  clear()!.props.onClick()
  assert.deepEqual(navigations.at(-1), { replace: true, search: {} })
})

test('routes: the layout loads years and target and shows card and bar; the figures reload by period', async () => {
  const target = { pageOn: false, available: false }
  const stubs = { QrCard: 'QrCard', ScanControls: 'ScanControls', Outlet: 'Outlet', ScanFigures: 'ScanFigures', MetricsLoading: 'MetricsLoading' }
  const route = async (file: string) =>
    (await load<any>(file, ['Route'], {
      ...stubs,
      getScanYears: async () => ({ years: [2025], today: '2026-10-21' }),
      getQrTarget: async () => target,
      getScanFigures: ({ data }: any) => data,
      createFileRoute: (path: string) => (options: object) => ({ ...options, path, useLoaderData: () => ({ years: [2025], today: '2026-10-21', target }) }),
    })).Route
  const layout = await route('src/routes/_app.metrics.qr.tsx')
  assert.equal(layout.loaderDeps, undefined)
  assert.deepEqual(await layout.loader(), { years: [2025], today: '2026-10-21', target })
  const page = expand(layout.component({}))
  const order = all(page, (e) => Object.values(stubs).includes(e.type as string)).map((e) => e.type)
  assert.deepEqual(order, ['QrCard', 'ScanControls', 'Outlet'])
  assert.equal(find(page, (e) => e.type === 'QrCard')!.props.target, target)
  const index = await route('src/routes/_app.metrics.qr.index.tsx')
  assert.deepEqual(index.loaderDeps({ search: { year: 2025, from: 'a', to: 'b', x: 1 } }), { year: 2025, from: 'a', to: 'b' })
  assert.equal(index.pendingComponent, 'MetricsLoading')
})

const oneScan = { byDate: [{ date: '2026-10-19', count: 1 }], byHour: [{ hour: 9, count: 1 }] }
const cells = (tree: unknown, chart: string) => all(find(tree, (e) => e.props['data-testid'] === `chart-${chart}`), (e) => e.type === 'tr').map((r) => all(r, (e) => e.type === 'th' || e.type === 'td').map(text))
const aria = (tree: unknown, chart: string) => find(find(tree, (e) => e.props['data-testid'] === `chart-${chart}`), (e) => e.type === 'svg')!.props['aria-label']

test('figures: each chart has its title, a text summary and the same data as a table', async () => {
  const tree = await figures(oneScan)
  const titles = ['evolution', 'weekday', 'hour'].map((id) => text(find(byId(tree, `chart-${id}`), (e) => e.type === 'h2')))
  assert.deepEqual(titles, ['Evolución', 'Por día de la semana', 'Por hora'])
  assert.equal(aria(tree, 'evolution'), 'Evolución por mes de escaneos. Escaneos en el periodo: 1. El mayor mes es oct con 1.')
  assert.equal(aria(tree, 'weekday'), 'Cantidad de escaneos por día de la semana. Escaneos en el periodo: 1. El día más fuerte es lun con 1.')
  assert.equal(aria(tree, 'hour'), 'Cantidad de escaneos por hora del día. Escaneos en el periodo: 1. La hora con más es 09:00 con 1.')
  assert.deepEqual(cells(tree, 'evolution')[0], ['Mes', 'Escaneos'])
  assert.deepEqual(cells(tree, 'evolution')[10], ['oct', '1'])
  assert.deepEqual(cells(tree, 'weekday').slice(0, 2), [['Día', 'Escaneos'], ['lun', '1']])
  assert.deepEqual([cells(tree, 'hour')[0], cells(tree, 'hour')[10], cells(tree, 'hour').length], [['Hora', 'Escaneos'], ['09:00', '1'], 25])
})

test('figures: the value of an hour shows on focus and on hover, with its full hour and the singular', async () => {
  const view = await mountFigures(oneScan, 'en')
  const hit = () => byId(view.current, 'hour-hit-9-scans')!
  assert.equal(hit().props['aria-label'], '09:00: 1 scan')
  assert.equal(byId(view.current, 'hour-tooltip'), undefined)
  for (const [show, hide] of [['onFocus', 'onBlur'], ['onPointerMove', 'onBlur']]) {
    hit().props[show]()
    assert.equal(text(byId(view.current, 'hour-tooltip')), '09:001Scans')
    hit().props[hide]()
    assert.equal(byId(view.current, 'hour-tooltip'), undefined)
  }
})

test('figures of a single day: one point per day, with its number written', async () => {
  const tree = await figures(oneScan, 'es', { from: '2026-10-19', to: '2026-10-19' })
  assert.equal(text(byId(tree, 'area-value-scans')), '1')
  assert.deepEqual(cells(tree, 'evolution'), [['Día', 'Escaneos'], ['19', '1']])
})

test('period bar: while a period loads it shows that one; leaving the tab it keeps its own', async () => {
  let going = { pathname: '/metrics/qr', search: { year: 2024 } as object }
  const { ScanControls } = await load('src/components/metrics/scan-controls.tsx', ['ScanControls'], {
    useT: i18n('es'),
    PeriodFields: 'PeriodFields',
    useMatch: () => undefined,
    useSearch: () => ({ year: 2025 }),
    useRouterState: ({ select }: any) => select({ location: going }),
    useNavigate: () => () => {},
  })
  const fields = () => find(ScanControls({ years: [2025], today: '2026-10-21' }), (e) => e.type === 'PeriodFields')!.props
  assert.equal(fields().filters.year, 2024)
  assert.deepEqual(fields().years, [2024, 2025, 2026])
  going = { pathname: '/customers', search: {} }
  assert.equal(fields().filters.year, 2025)
})

test('period bar: left open over New Year, the year is that of the figures on screen', async () => {
  let asked: any
  let search: object = {}
  const navigations: any[] = []
  const { ScanControls } = await load('src/components/metrics/scan-controls.tsx', ['ScanControls'], {
    useT: i18n('es'),
    PeriodFields: 'PeriodFields',
    useMatch: (options: any) => ((asked = options), options.select({ loaderData: { today: '2027-01-01' } })),
    useSearch: () => search,
    useRouterState: ({ select }: any) => select({ location: { pathname: '/metrics/qr', search } }),
    useNavigate: () => (to: any) => void navigations.push(to),
  })
  const fields = find(ScanControls({ years: [2025], today: '2026-12-31' }), (e) => e.type === 'PeriodFields')!.props
  assert.equal(asked.from, '/_app/metrics/qr/')
  assert.equal(fields.filters.year, 2027)
  assert.deepEqual(fields.years, [2025, 2027])
  fields.onChange({ year: 2026 })
  assert.equal(navigations.at(-1).search().year, 2026)
  search = { year: 2026 } // no longer the year of the figures' day: one to clear
  assert.notEqual(byId(ScanControls({ years: [2025], today: '2026-12-31' }), 'metrics-clear'), undefined)
})

test('routes: errors and loading are left to the router; the figures are those of the loaded period', async () => {
  const rows = { ...oneScan, period: resolvePeriod({ year: 2026, from: '2026-10-01', to: '2026-10-31' }, '2026-10-21') }
  const route = async (file: string) =>
    (await load<any>(file, ['Route'], {
      MetricControls: 'MetricControls',
      Outlet: 'Outlet',
      ScanFigures: 'ScanFigures',
      createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => (file.endsWith('index.tsx') ? rows : { years: [], today: '2026-10-21' }) }),
    })).Route
  const bookings = expand((await route('src/routes/_app.metrics._bookings.tsx')).component({}))
  const shown = all(bookings, (e) => ['MetricControls', 'Outlet'].includes(e.type as string))
  assert.deepEqual(shown.map((e) => e.type), ['MetricControls', 'Outlet'])

  const layout = await route('src/routes/_app.metrics.qr.tsx')
  assert.equal(layout.validateSearch, scanSearchSchema)
  assert.equal(layout.pendingComponent ?? layout.errorComponent, undefined)
  const index = await route('src/routes/_app.metrics.qr.index.tsx')
  assert.equal(index.errorComponent, undefined)
  const figure = find(expand(index.component({})), (e) => e.type === 'ScanFigures')!
  assert.deepEqual(figure.props.data, scanSummary(rows, rows.period))
})
