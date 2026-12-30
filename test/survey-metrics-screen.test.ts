import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, find, i18n, load, reactFakes, render, text } from './load-component.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'
import { wordCloud } from '../src/lib/survey-metrics.ts'

// The "Métricas" tab: its address, its filters, the figures and the charts' text alternatives.
const byId = (tree: unknown, id: string) => find(tree, (e) => e.props['data-testid'] === id)
const es = { useT: i18n('es') }
const tiles = (change: number | null) => [{ key: 'answered', value: 6, change }]

test('the address keeps the tab and its filters, and ignores invalid values', () => {
  assert.deepEqual(surveysSearchSchema.parse({ view: 'metrics', from: '2026-11-01', to: '2026-11-30', rating: 5, comments: 'with' }), { view: 'metrics', from: '2026-11-01', to: '2026-11-30', rating: 5, comments: 'with' })
  assert.deepEqual(JSON.parse(JSON.stringify(surveysSearchSchema.parse({ view: 'x', rating: 9, comments: 'no', from: '2026-13-01' }))), {})
})

test('a figure says its signed change against what, or that there is nothing to compare with', async () => {
  const period = { from: '2026-06-10', to: '2026-06-16', range: true, days: 7, previous: { from: '2026-06-03', to: '2026-06-09' } }
  const changed = async (change: number | null, over = {}) =>
    text(byId(await render('src/components/surveys/metrics-view.tsx', 'MetricTiles', { tiles: tiles(change), period: { ...period, ...over } }, es), 'tile-answered-change'))
  assert.equal(await changed(-45.4545), '-45.5% vs. los 7 días anteriores')
  assert.equal(await changed(2.13, { range: false }), '+2.1% vs. mes pasado')
  assert.equal(await changed(100, { days: 1 }), '+100% vs. 1 día anterior')
  assert.equal(await changed(0.01), '0% vs. los 7 días anteriores')
  assert.equal(await changed(null), 'Sin datos para comparar')
})

async function filters(ctx: TestContext, search: object = {}) {
  const react = reactFakes()
  const changes: unknown[] = []
  const { MetricsFilters } = await load('src/components/surveys/metrics-view.tsx', ['MetricsFilters'], {
    ...react.fakes,
    ...es,
    ExportLink: 'ExportLink',
    exportHref: (kind: string, criteria: object) => `${kind}?${JSON.stringify(criteria)}`,
  })
  const view = react.mount<any>(() => expand(MetricsFilters({ data: { today: '2026-10-19' }, search, onChange: (p: unknown) => changes.push(p), onClear: () => changes.push('clear') })))
  ctx.after(() => view.unmount())
  return { view, changes, control: (id: string) => byId(view.current, id)!.props }
}

test('a range reaches the address only once both dates are valid; the download carries the filters', async (ctx) => {
  const s = await filters(ctx)
  s.control('metrics-from').onChange({ target: { value: '2026-10-10' } })
  assert.deepEqual(s.changes, [])
  s.control('metrics-to').onChange({ target: { value: '2026-10-01' } })
  assert.deepEqual(s.changes, [])
  assert.ok(find(s.view.current, (e) => e.props.role === 'alert'))
  s.control('metrics-to').onChange({ target: { value: '2026-10-12' } })
  assert.deepEqual(s.changes, [{ from: '2026-10-10', to: '2026-10-12' }])
  s.control('metrics-rating').onChange({ target: { value: '5' } })
  assert.deepEqual(s.changes.at(-1), { rating: 5 })
  s.control('metrics-comments').onChange({ target: { value: 'without' } })
  assert.deepEqual(s.changes.at(-1), { comments: 'without' })
  s.control('metrics-comments').onChange({ target: { value: '' } })
  assert.deepEqual(s.changes.at(-1), { comments: undefined })
  const filtered = await filters(ctx, { rating: 5, comments: 'with' })
  assert.equal(find(filtered.view.current, (e) => e.type === 'ExportLink')!.props.href, 'surveys?{"rating":5,"comments":"with"}')
  filtered.control('metrics-clear').onClick()
  assert.deepEqual(filtered.changes, ['clear'])
})

test('the download carries the range in force; one emptied date says why it no longer matches, two clear it', async (ctx) => {
  const s = await filters(ctx, { from: '2026-10-10', to: '2026-10-12' })
  const href = () => find(s.view.current, (e) => e.type === 'ExportLink')!.props.href
  const alert = () => find(s.view.current, (e) => e.props.role === 'alert')
  assert.equal(href(), 'surveys?{"from":"2026-10-10","to":"2026-10-12"}')
  assert.equal(alert(), undefined)
  s.control('metrics-from').onChange({ target: { value: '' } })
  assert.ok(alert())
  assert.deepEqual(s.changes, [])
  s.control('metrics-to').onChange({ target: { value: '' } })
  assert.equal(alert(), undefined)
  assert.deepEqual(s.changes, [{ from: undefined, to: undefined }])
})

test('the tab draws the six figures and every panel, each with its own data', async () => {
  const parts = await load('src/components/metrics/chart-parts.tsx', ['ChartCard', 'SrTable', 'useHitFocus'], fakes(es))
  const scope = { ...es, ...parts, useWidth: () => ({ ref: null, width: 600 }) }
  const panels = {
    ...(await load('src/components/surveys/metric-charts.tsx', ['OriginBar', 'DailyChart', 'MonthlyChart', 'SatisfactionDonut', 'SatisfactionByOrigin'], fakes(scope))),
    ...(await load('src/components/surveys/comment-panels.tsx', ['WordCloud', 'CommentAlerts'], fakes(scope))),
  }
  const data = {
    period: { from: '2026-10-01', to: '2026-10-19', range: false, days: 19 },
    tiles: ['overall', 'ambience', 'service', 'food', 'answered', 'comments'].map((key, i) => ({ key, value: i + 1, change: null })),
    origins: { booking: 7, qr: 3 },
    series: { granularity: 'day', points: [{ key: '2026-10-01', booking: 4.1, qr: 2.2 }] },
    year: '2026',
    months: [3.3, ...Array(11).fill(null)],
    satisfaction: { stars: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: stars === 5 ? 9 : 0, share: stars === 5 ? 100 : 0 })), rate: 91, byOrigin: { booking: 81, qr: 71 } },
    words: [{ word: 'postre', count: 8 }],
    wordsCut: false,
    split: { positive: 11, neutral: 12, negative: 13 },
    positive: [{ id: 1, day: '2026-10-02', stars: 5, comment: 'muy rico' }],
    negative: [{ id: 2, day: '2026-10-03', stars: 1, comment: 'muy frío' }],
  }
  const tree = await render('src/components/surveys/metrics-view.tsx', 'MetricsFigures', { data }, { ...es, ...panels, ...(await load('src/components/surveys/metrics-view.tsx', ['MetricTiles'], fakes(es))) })
  const said = (id: string) => text(byId(tree, id))
  assert.deepEqual(data.tiles.map((t) => said(`tile-${t.key}-value`)), ['1.0', '2.0', '3.0', '4.0', '5', '6'])
  assert.match(said('chart-survey-origins'), /770%.*330%/)
  assert.match(said('chart-survey-daily'), /4\.12\.2/)
  assert.match(said('chart-survey-monthly'), /3\.3/)
  assert.match(said('stars-5'), /9100%/)
  assert.deepEqual([said('rate-booking'), said('rate-qr')], ['Reserva81%', 'QR71%'])
  assert.match(said('chart-survey-words'), /postre8/)
  assert.deepEqual(['positive', 'neutral', 'negative'].map((k) => said(`split-${k}`)), ['11', '12', '13'])
  assert.match(said('recent-positive'), /muy rico/)
  assert.match(said('recent-negative'), /muy frío/)
})

// The charts, with the real card around them.
const charts = async (name: string, props: object) => {
  const parts = await load('src/components/metrics/chart-parts.tsx', ['ChartCard', 'SrTable', 'useHitFocus'], fakes(es))
  return render('src/components/surveys/metric-charts.tsx', name, props, { ...es, ...parts, useWidth: () => ({ ref: null, width: 600 }) })
}
const noData = { booking: 0, qr: 0 }

test('charts say there are no results with no answers, and never join figures with "·"', async () => {
  const satisfaction = { stars: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: 0, share: 0 })), rate: null, byOrigin: { booking: null, qr: null } }
  for (const [name, props] of [['OriginBar', { origins: noData }], ['SatisfactionDonut', { satisfaction }], ['SatisfactionByOrigin', { satisfaction }], ['MonthlyChart', { months: Array(12).fill(null), year: '2026' }]] as const) {
    const tree = await charts(name, props)
    assert.ok(find(tree, (e) => e.props['data-testid'] === 'chart-empty'), name)
  }
  const one = await charts('MonthlyChart', { months: [null, 4.5, ...Array(10).fill(null)], year: '2026' })
  assert.equal(byId(one, 'survey-monthly-hit-1')!.props['aria-label'], 'feb 2026. Promedio: 4.5')
  assert.equal(byId(one, 'survey-monthly-hit-0')!.props['aria-label'], 'ene 2026. Promedio: Sin valor')
  const year = await charts('DailyChart', { series: { granularity: 'month', points: Array.from({ length: 12 }, (_, i) => ({ key: `2026-${String(i + 1).padStart(2, '0')}`, booking: 4, qr: null })) } })
  assert.equal(all(year, (e) => String(e.props['data-testid']).startsWith('survey-daily-hit-')).length, 12)
  const origins = await charts('OriginBar', { origins: { booking: 3, qr: 1 } })
  assert.match(text(byId(origins, 'origin-qr')), /QR125%/)
  // The CSS stripe too: two solid tokens, nothing mixed towards transparent.
  const painted = all(origins, (e) => !!e.props.style?.flexGrow).map((e) => e.props.style.background)
  assert.deepEqual(painted, ['var(--series-1)', 'repeating-linear-gradient(45deg, var(--series-2) 0 4px, var(--stripe-qr) 4px 6px)'])
  for (const tree of [one, year, origins]) assert.doesNotMatch(text(tree), /·/)
})

test('each donut arc repeats every turn, so it starts where the one before it ended', async () => {
  const stars = [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: 1, share: 20 }))
  const tree = await charts('SatisfactionDonut', { satisfaction: { stars, rate: 40, byOrigin: { booking: 40, qr: null } } })
  const arcs = all(tree, (e) => e.type === 'circle')
  assert.deepEqual(arcs.map((a) => a.props.strokeDashoffset), [25, 5, -15, -35, -55])
  for (const a of arcs) assert.equal(String(a.props.strokeDasharray).split(' ').reduce((n, v) => n + Number(v), 0), 100)
})

test('the words are cheap enough to count on the server: 2000 comments of 1000 characters', () => {
  const comments = Array.from({ length: 2000 }, (_, i) => `la comida estuvo deliciosa y el servicio muy atento ${i} `.repeat(20).slice(0, 1000))
  // One comment in ten is a single long run of letters and dots: the address patterns must not backtrack over it.
  for (let i = 0; i < comments.length; i += 10) comments[i] = 'a.'.repeat(250) + 'b'.repeat(500)
  const started = performance.now()
  assert.equal(wordCloud(comments)[0].count, 1800)
  const ms = Math.round(performance.now() - started)
  assert.ok(ms < 3000, `word cloud of 2000 x 1000 took ${ms} ms`)
})

// The route of the tabs, with the address it is on.
async function tabs(search: object, pathname = '/surveys') {
  const navigations: any[] = []
  const { Route } = await load<any>('src/routes/_app.surveys.tsx', ['Route'], {
    ...es,
    guard: (capability: string) => capability,
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys', useSearch: () => ({ view: 'metrics' }) }),
    useNavigate: () => (to: unknown) => void navigations.push(to),
    useRouterState: ({ select }: { select: (s: object) => string }) => select({ location: { pathname, search } }),
    surveysSearchSchema,
    Tabs: 'Tabs',
    Outlet: 'Outlet',
  })
  const tree = expand(Route.options.component())
  return { Route, navigations, tree, strip: find(tree, (e) => e.type === 'Tabs')!.props }
}

test('the tabs stay over whatever is under them, follow the address and start with blank criteria', async () => {
  const s = await tabs({ view: 'metrics', rating: 5 })
  assert.deepEqual([s.Route.options.beforeLoad, s.Route.options.loader, s.Route.options.pendingComponent], ['extras', undefined, undefined])
  assert.equal(s.Route.options.validateSearch, surveysSearchSchema)
  const panel = find(s.tree, (e) => e.props.role === 'tabpanel')!
  assert.ok(find(panel, (e) => e.type === 'Outlet'))
  assert.equal(panel.props['aria-labelledby'], s.strip.items.find((i: { value: string }) => i.value === s.strip.value).id)
  assert.deepEqual([s.strip.value, s.strip.items.map((i: { label: string }) => i.label)], ['metrics', ['Encuestas', 'Métricas']])
  s.strip.onChange('list')
  s.strip.onChange('metrics')
  assert.deepEqual(s.navigations, [{ search: {} }, { search: { view: 'metrics' } }])
  assert.equal((await tabs({})).strip.value, 'list')
  assert.equal((await tabs({}, '/events')).strip.value, 'metrics', 'on the way out it keeps the tab it had')
})

test('the metrics tab shows its own panel and writes its filters in the address', async (ctx) => {
  const react = reactFakes()
  const navigations: any[] = []
  const search = { view: 'metrics', rating: 5 }
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...react.fakes,
    ...es,
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys/', useLoaderData: () => ({ view: 'metrics', metrics: {}, key: JSON.stringify(search) }) }),
    useNavigate: () => (to: unknown) => void navigations.push(to),
    useRouterState: ({ select }: { select: (s: object) => string }) => select({ location: { pathname: '/surveys', search } }),
    surveysSearchSchema,
    MetricsFilters: 'MetricsFilters',
    MetricsFigures: 'MetricsFigures',
  })
  const view = react.mount<any>(() => expand(Route.options.component()))
  ctx.after(() => view.unmount())
  assert.ok(find(view.current, (e) => e.type === 'MetricsFigures'))
  const filterBar = find(view.current, (e) => e.type === 'MetricsFilters')!.props
  filterBar.onClear()
  assert.deepEqual(navigations.at(-1), { replace: true, search: { view: 'metrics' } })
  // A chosen filter is written over the ones already in the address.
  filterBar.onChange({ from: '2026-10-01', to: '2026-10-05' })
  const chosen = navigations.at(-1)
  assert.equal(chosen.replace, true)
  assert.deepEqual(JSON.parse(JSON.stringify(chosen.search(search))), { view: 'metrics', rating: 5, from: '2026-10-01', to: '2026-10-05' })
})

test('a failed load of the figures keeps the error text on the server: withheld from the page and logged', async (ctx) => {
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...es,
    guard: () => () => {},
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys' }),
    surveysSearchSchema,
    getSurveyMetrics: async () => {
      throw new Error('boom')
    },
  })
  const log = ctx.mock.method(console, 'error', () => {})
  assert.deepEqual(await Route.options.loader({ deps: { view: 'metrics' } }), { view: 'metrics', failed: '', key: '{"view":"metrics"}' })
  assert.equal((log.mock.calls[0].arguments[1] as Error).message, 'boom')
})

test('with no answers the averages read N/A, the counts 0, and every panel says why it is empty', async () => {
  const period = { from: '2026-10-01', to: '2026-10-19', range: false, days: 19 }
  const none = [{ key: 'overall', value: null, change: null }, { key: 'answered', value: 0, change: null }]
  const figures = await render('src/components/surveys/metrics-view.tsx', 'MetricTiles', { tiles: none, period }, es)
  assert.deepEqual([text(byId(figures, 'tile-overall-value')), text(byId(figures, 'tile-answered-value'))], ['N/A', '0'])
  const some = await render('src/components/surveys/metrics-view.tsx', 'MetricTiles', { tiles: [{ key: 'overall', value: 14 / 3, change: null }], period }, es)
  assert.equal(text(byId(some, 'tile-overall-value')), '4.7')

  const emptyText = async (file: string, name: string, props: object) => {
    const parts = await load('src/components/metrics/chart-parts.tsx', ['ChartCard', 'SrTable', 'useHitFocus'], fakes(es))
    const tree = await render(file, name, props, { ...es, ...parts, useWidth: () => ({ ref: null, width: 600 }) })
    return text(find(tree, (e) => e.props['data-testid'] === 'chart-empty'))
  }
  const series = { granularity: 'day', points: [{ key: '2026-10-01', booking: null, qr: null }] }
  assert.match(await emptyText('src/components/surveys/metric-charts.tsx', 'DailyChart', { series }), /\S/)
  assert.match(await emptyText('src/components/surveys/comment-panels.tsx', 'WordCloud', { words: [], cut: false }), /comentarios suficientes/)
  assert.match(await emptyText('src/components/surveys/comment-panels.tsx', 'CommentAlerts', { split: { positive: 0, neutral: 0, negative: 0 }, positive: [], negative: [] }), /\S/)
})

test('a day without answers draws no bar and reads no value; QR is striped; the arrow keys reach each day', async (ctx) => {
  const react = reactFakes()
  const scope = { ...react.fakes, ...es, useWidth: () => ({ ref: null, width: 600 }) }
  const parts = await load('src/components/metrics/chart-parts.tsx', ['ChartCard', 'SrTable', 'useHitFocus'], scope)
  const { DailyChart } = await load('src/components/surveys/metric-charts.tsx', ['DailyChart'], { ...scope, ...parts })
  const points = [{ key: '2026-10-01', booking: 4, qr: 2 }, { key: '2026-10-02', booking: null, qr: null }, { key: '2026-10-03', booking: 5, qr: null }]
  const view = react.mount<any>(() => expand(DailyChart({ series: { granularity: 'day', points } })))
  ctx.after(() => view.unmount())
  const bars = all(view.current, (e) => e.type === 'rect' && ['var(--series-1)', 'url(#survey-daily-stripes)'].includes(e.props.fill))
  assert.deepEqual(bars.map((b) => b.props.fill), ['var(--series-1)', 'url(#survey-daily-stripes)', 'var(--series-1)'])
  assert.match(text(find(view.current, (e) => e.type === 'tbody')), /2026-10-02Sin valorSin valor/)
  // Both bands are solid tokens that test/themes.test.ts measures: a translucent band would fall below 3:1.
  const bands = all(find(view.current, (e) => e.type === 'pattern'), (e) => e.type === 'rect')
  assert.deepEqual(bands.map((b) => [b.props.fill, b.props.opacity]), [['var(--series-2)', undefined], ['var(--stripe-qr)', undefined]])

  const hit = (i: number) => byId(view.current, `survey-daily-hit-${i}`)!.props
  const tabbable = () => [0, 1, 2].map((i) => hit(i).tabIndex)
  const focused: number[] = []
  for (const i of [0, 1, 2]) hit(i).ref({ focus: () => focused.push(i) })
  const press = (i: number, key: string) => hit(i).onKeyDown({ key, preventDefault: () => {} })
  assert.deepEqual(tabbable(), [0, -1, -1])
  press(0, 'ArrowRight')
  press(1, 'End')
  press(2, 'ArrowRight') // past the last one: stays
  assert.deepEqual([focused, tabbable()], [[1, 2], [-1, -1, 0]])
  press(2, 'Home')
  press(0, 'ArrowLeft')
  assert.deepEqual([focused, tabbable()], [[1, 2, 0], [0, -1, -1]])

  // The value box follows the focused or hovered day, and goes when it is left.
  const box = () => text(find(view.current, (e) => e.props.role === 'status'))
  assert.equal(box(), '')
  hit(0).onFocus()
  assert.equal(box(), '2026-10-014Reserva2QR')
  hit(0).onBlur()
  assert.equal(box(), '')
  hit(2).onPointerMove()
  assert.equal(box(), '2026-10-035ReservaSin valorQR')
  find(view.current, (e) => !!e.props.onPointerLeave)!.props.onPointerLeave()
  assert.equal(box(), '')

  // A smaller range leaves fewer days than the one last focused: the last day is still reachable with Tab.
  hit(2).onFocus()
  points.pop()
  view.rerender()
  assert.deepEqual([hit(0).tabIndex, hit(1).tabIndex], [-1, 0])
})

test('the monthly line does not join across a month without answers', async () => {
  const tree = await charts('MonthlyChart', { months: [1, 2, null, 3, ...Array(8).fill(null)], year: '2026' })
  assert.equal(String(find(tree, (e) => e.type === 'path')!.props.d).replace(/[\d.,]/g, ''), 'MLM')
})

test('the satisfaction charts write their figures, N/A for an origin without answers', async () => {
  const stars = [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: n === 2 ? 0 : 1, share: n === 2 ? 0 : 25 }))
  const satisfaction = { stars, rate: 50, byOrigin: { booking: 50, qr: null } }
  const donut = await charts('SatisfactionDonut', { satisfaction })
  assert.match(text(byId(donut, 'stars-5')), /125%$/)
  assert.match(text(donut), /50%/)
  const types = await charts('SatisfactionByOrigin', { satisfaction })
  assert.deepEqual([text(byId(types, 'rate-booking')), text(byId(types, 'rate-qr'))], ['Reserva50%', 'QRN/A'])
})

test('the words are larger the more comments they are in, and a cut reading is said', async () => {
  const { ChartCard } = await load('src/components/metrics/chart-parts.tsx', ['ChartCard'], es)
  const words = [{ word: 'postre', count: 9 }, { word: 'arroz', count: 2 }]
  const cloud = (cut: boolean) => render('src/components/surveys/comment-panels.tsx', 'WordCloud', { words, cut }, { ...es, ChartCard })
  const tree = await cloud(false)
  const size = (word: string) => find(tree, (e) => e.type === 'span' && text(e) === word)!.props.className
  assert.match(size('postre'), /text-3xl/)
  assert.match(size('arroz'), /text-sm/)
  assert.match(text(tree), /9 comentarios/)
  assert.doesNotMatch(text(tree), /2000/)
  assert.match(text(await cloud(true)), /2000/)
})

test('the comment panel shows the three counts and each recent comment with its date and rating, as text', async () => {
  const { ChartCard } = await load('src/components/metrics/chart-parts.tsx', ['ChartCard'], es)
  const positive = [{ id: 1, day: '2026-10-19', stars: 5, comment: '<b>rico</b>' }]
  const tree = await render('src/components/surveys/comment-panels.tsx', 'CommentAlerts', { split: { positive: 1, neutral: 2, negative: 0 }, positive, negative: [] }, { ...es, ChartCard })
  assert.deepEqual(['positive', 'neutral', 'negative'].map((k) => text(byId(tree, `split-${k}`))), ['1', '2', '0'])
  assert.match(text(byId(tree, 'recent-positive')), /2026-10-19Calificación 5<b>rico<\/b>/)
  assert.match(text(byId(tree, 'recent-negative')), /Ninguno/)
  assert.ok(!find(tree, (e) => 'dangerouslySetInnerHTML' in e.props))
})

test('under the tabs: loading until the tab\'s data arrives, and the load error when it failed', async (ctx) => {
  const react = reactFakes()
  let data: object = { view: 'list', key: '{}' }
  const search = { view: 'metrics' }
  const { PageLoading } = await load('src/components/page-loading.tsx', ['PageLoading'], es)
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...react.fakes,
    ...es,
    guard: () => () => {},
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys/', useLoaderData: () => data }),
    useNavigate: () => () => {},
    useRouterState: ({ select }: { select: (s: object) => string }) => select({ location: { pathname: '/surveys', search } }),
    surveysSearchSchema,
    Tabs: 'Tabs',
    MetricsFilters: 'MetricsFilters',
    MetricsFigures: 'MetricsFigures',
    LoadError: 'LoadError',
    PageLoading,
  })
  const has = (tree: unknown, type: string) => !!find(tree, (e) => e.type === type)
  const loadingOnly = (tree: unknown) => assert.deepEqual([/Cargando/.test(text(tree)), has(tree, 'Tabs'), has(tree, 'MetricsFigures'), has(tree, 'MetricsFilters')], [true, false, false, false])
  loadingOnly(expand(Route.options.pendingComponent()))
  // The tabs' route already has the side padding.
  assert.equal(find(expand(Route.options.pendingComponent()), (e) => e.props.role === 'status')!.props.className, 'py-16 text-center text-sm text-muted')
  const view = react.mount<any>(() => expand(Route.options.component()))
  ctx.after(() => view.unmount())
  loadingOnly(view.current) // the list's data is still there
  data = { view: 'metrics', failed: '', key: JSON.stringify(search) }
  view.rerender()
  assert.equal(find(view.current, (e) => e.type === 'LoadError')!.props.error.message, '')
  assert.ok(!has(view.current, 'Tabs'), 'the parent draws them over the error')
})

test('a redirect thrown while loading the figures is not turned into a load error', async () => {
  const redirect = { to: '/login' }
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...es,
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys' }),
    surveysSearchSchema,
    getSurveyMetrics: async () => {
      throw redirect
    },
  })
  await assert.rejects(Route.options.loader({ deps: { view: 'metrics' } }), (e) => e === redirect)
})

test('daily bars are as tall as their rating out of 5 and narrow with the number of days', async () => {
  const bars = async (points: object[]) => {
    const tree = await charts('DailyChart', { series: { granularity: 'day', points } })
    return all(tree, (e) => e.type === 'rect' && ['var(--series-1)', 'url(#survey-daily-stripes)'].includes(e.props.fill) && 'y' in e.props)
  }
  const day = (n: number) => ({ key: `2026-10-${String(n).padStart(2, '0')}`, booking: 5, qr: 2.5 })
  // 186 px of plot: a 5 fills it and a 2.5 half of it, both standing on the axis.
  const few = await bars([day(1), day(2), day(3)])
  assert.deepEqual(few.slice(0, 2).map((b) => [b.props.y, b.props.height, b.props.width]), [[10, 186, 19], [103, 93, 19]])
  const month = await bars(Array.from({ length: 31 }, (_, i) => day(i + 1)))
  assert.equal(month[0].props.width.toFixed(2), '6.25')
  assert.equal((month[1].props.x - month[0].props.x).toFixed(2), '7.25') // side by side, 1 px apart
})

test('the bars by origin are as wide as their figures', async () => {
  const origins = await charts('OriginBar', { origins: { booking: 3, qr: 1 } })
  assert.deepEqual(all(origins, (e) => !!e.props.style?.flexGrow).map((e) => e.props.style.flexGrow), [3, 1])
  const stars = [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: 1, share: 20 }))
  const byType = await charts('SatisfactionByOrigin', { satisfaction: { stars, rate: 40, byOrigin: { booking: 40, qr: null } } })
  assert.deepEqual(all(byType, (e) => !!e.props.style?.width).map((e) => e.props.style.width), ['40%', '0%'])
})

test('each chart says in one sentence what it shows', async () => {
  const said = async (name: string, props: object) => text(find(await charts(name, props), (e) => e.type === 'p' && e.props.className === 'sr-only'))
  const stars = [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: 1, share: 20 }))
  const satisfaction = { stars, rate: 40, byOrigin: { booking: 40, qr: null } }
  const points = [{ key: '2026-10-01', booking: 4, qr: 2 }, { key: '2026-10-02', booking: null, qr: null }, { key: '2026-10-03', booking: 3, qr: 5 }, { key: '2026-10-04', booking: 1, qr: 2 }]
  assert.equal(await said('OriginBar', { origins: { booking: 3, qr: 1 } }), 'Reserva: 3 respuestas. QR: 1 respuestas.')
  assert.equal(await said('DailyChart', { series: { granularity: 'day', points } }), '3 puntos con respuestas. El promedio más alto es 5, en 2026-10-03.')
  assert.equal(await said('MonthlyChart', { months: [null, 4.5, ...Array(10).fill(null)], year: '2026' }), '1 punto con respuestas. El promedio más alto es 4.5, en feb 2026.')
  assert.equal(await said('SatisfactionDonut', { satisfaction }), '40% de las respuestas califican con 4 o 5.')
  assert.equal(await said('SatisfactionByOrigin', { satisfaction }), 'Calificaciones de 4 o 5 por origen. Reserva: 40%. QR: N/A.')
})
