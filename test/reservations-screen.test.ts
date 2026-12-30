import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { find, load, reactFakes, useT } from './load-component.ts'
import { occ, table } from './booking-fixtures.ts'

// The wiring of /reservations: which button opens what, and what the URL holds.
async function mountScreen(search: Record<string, unknown> = {}, date = '2026-10-19') {
  const react = reactFakes()
  const plan = { zones: [{ id: 1, name: 'Salón' }, { id: 2, name: 'Terraza' }], tables: [table('A', 4), { ...table('B', 4), zoneId: 2 }] }
  const day = { date, today: '2026-10-19', timezone: 'America/Bogota', items: [] }
  const items = [{ id: 1 }]
  const log = { navigations: [] as any[], occupations: [] as unknown[], refreshes: 0 }
  const route = { fullPath: '/reservations', useLoaderData: () => ({ plan, day }), useSearch: () => search }
  const names = ['KpiStrip', 'Tabs', 'PlanView', 'ReservationPanel', 'Timeline', 'BookingList', 'WalkInDialog', 'ReservationForm']
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...react.fakes,
    ...Object.fromEntries(names.map((n) => [n, n])),
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => (to: unknown) => void log.navigations.push(to),
    z: {},
    usePlan: () => ({ plan, now: () => Date.parse('2026-10-19T12:00:00-05:00'), refresh: async () => {}, setOccupation: (...args: unknown[]) => void log.occupations.push(args) }),
    useReservations: () => ({
      items,
      todayNow: () => '2026-10-19',
      refresh: async () => {
        log.refreshes++
        throw new Error('network')
      },
    }),
    useBookingActions: () => ({}),
  })
  const view = react.mount<any>(() => {
    const page = Route.component()
    return page.type(page.props)
  })
  const get = (name: string) => find(view.current, (e) => e.type === name)
  return { Route, plan, items, log, get }
}

test('the panel folds from the URL and the plan takes the width', async () => {
  for (const collapsed of [false, true]) {
    const ui = await mountScreen(collapsed ? { panel: 'collapsed' } : {})
    assert.equal(ui.get('ReservationPanel')!.props.collapsed, collapsed)
    const columns = collapsed ? 'lg:grid-cols-[minmax(0,1fr)_3rem]' : 'lg:grid-cols-[minmax(0,1fr)_22rem]'
    assert.ok(ui.get('div') && find(ui.get('div'), (e) => e.type === 'div' && String(e.props.className).includes(columns)))
  }
})

test('toggling the panel replaces the history entry, keeps the other parameters, does not scroll and loads nothing', async () => {
  const before = { date: '2026-10-20', zone: 2 }
  for (const [search, after] of [[before, 'collapsed'], [{ ...before, panel: 'collapsed' }, undefined]] as const) {
    const ui = await mountScreen(search)
    ui.get('ReservationPanel')!.props.onToggle()
    const [to] = ui.log.navigations
    assert.equal(to.replace, true)
    assert.equal(to.resetScroll, false)
    assert.deepEqual(to.search(search), { ...before, panel: after })
    assert.deepEqual(ui.Route.loaderDeps({ search: { ...before, panel: 'collapsed' } }), { date: '2026-10-20' })
  }
})

test('the folded panel survives a date change and another view', async () => {
  const search = { panel: 'collapsed' }
  const ui = await mountScreen(search)
  ui.get('ReservationPanel')!.props.onDate('2026-10-20')
  ui.get('Tabs')!.props.onChange('list')
  assert.deepEqual(ui.log.navigations.map((to) => to.search(search).panel), ['collapsed', 'collapsed'])
})

test('the panel toggle turns scroll anchoring off, so expanding does not move the page', async () => {
  // When the attribute is on the panel: reservation-panel.test.ts.
  assert.match(readFileSync('src/styles.css', 'utf8'), /html:has\(\[data-panel-toggling\]\)\s*\{\s*overflow-anchor:\s*none/)
})

test('every "Walk-in" entry opens the picker over the whole plan, whatever the zone and view', async () => {
  for (const [view, source] of [['map', 'ReservationPanel'], ['map', 'KpiStrip'], ['list', 'KpiStrip'], ['timeline', 'KpiStrip'], ['timeline', 'Timeline']] as const) {
    const ui = await mountScreen({ view, zone: 2 })
    assert.equal(ui.get('WalkInDialog'), undefined)
    ui.get(source)!.props.onWalkIn()
    assert.equal(ui.get('WalkInDialog')!.props.plan, ui.plan, `${source} in ${view}`)
    ui.get('WalkInDialog')!.props.onClose()
    assert.equal(ui.get('WalkInDialog'), undefined)
  }
})

test('KPI strip: the walk-in only on today; the booking opens the form on the chosen date', async () => {
  for (const [date, isToday, formDate] of [['2026-10-18', false, '2026-10-19'], ['2026-10-19', true, '2026-10-19'], ['2026-10-20', false, '2026-10-20']] as const) {
    const ui = await mountScreen({}, date)
    assert.equal(!!ui.get('KpiStrip')!.props.onWalkIn, isToday, date)
    assert.equal(!!ui.get('ReservationPanel')!.props.onWalkIn, isToday, date)
    const timeline = await mountScreen({ view: 'timeline' }, date)
    assert.equal(!!timeline.get('Timeline')!.props.onWalkIn, isToday, date)
    ui.get('KpiStrip')!.props.onNew()
    assert.equal(ui.get('ReservationForm')!.props.initial.date, formDate)
  }
})

test('the plan gets the whole list of the chosen date, whatever the panel filters hide', async () => {
  const ui = await mountScreen({}, '2026-10-20')
  ui.get('ReservationPanel')!.props.onFilters({ ...ui.get('ReservationPanel')!.props.filters, q: 'nobody' })
  assert.equal(ui.get('PlanView')!.props.items, ui.items)
  assert.equal(ui.get('PlanView')!.props.date, '2026-10-20', 'the chosen date, not today')
})

test('after seating, the table is occupied on the plan and the list is asked again; a failed reload raises nothing', async () => {
  const ui = await mountScreen()
  ui.get('KpiStrip')!.props.onWalkIn()
  const occupation = occ('walkin', 2)
  ui.get('WalkInDialog')!.props.onSeated('A', occupation)
  await new Promise((r) => setImmediate(r)) // an unhandled rejection would fail the test here
  assert.deepEqual(ui.log.occupations, [['A', occupation]])
  assert.equal(ui.log.refreshes, 1)
})
