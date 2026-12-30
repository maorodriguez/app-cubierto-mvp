import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { all, expand, fakes, i18n, idle, load, reactFakes, render, text, type Element } from './load-component.ts'
import { booking, occ, table, walkin } from './booking-fixtures.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { es } from '../src/i18n/es/index.ts'
import { en } from '../src/i18n/en/index.ts'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { BookingStatus, TenantStatus } from '../src/lib/stored-values.ts'
import { MODES, THEMES } from '../src/themes/themes.ts'

// What the interface cleanup (unslop-ui) changed, checked on the rendered tree of the real components.

const one = (node: unknown, match: (e: Element) => boolean) => all(node, match)[0]
const id = (node: unknown, testid: string) => one(node, (e) => e.props['data-testid'] === testid)
const tag = (node: unknown, name: string) => all(node, (e) => e.type === name)
const classes = (e: Element) => String(e.props.className ?? '').split(/\s+/)

// The separate facts of a line: the text of each child element.
const facts = (e: Element) => [e.props.children].flat(3).filter((c) => c && typeof c === 'object').map(text)
// The line (a <p>, or the counters <span>) that holds a fact, found by the text of one of its own child elements.
const line = (node: unknown, fact: string) => one(node, (e) => (e.type === 'p' || e.type === 'span') && facts(e).includes(fact))

const route = (context: object = {}) => () => (options: object) => ({ ...options, useRouteContext: () => context })

// ---- Platform ----

test('platform sign-in: one heading that says where, no eyebrow above it, both fields still named (U1)', async () => {
  const page = await render('src/routes/platform.login.tsx', 'PlatformLogin', {}, { createFileRoute: route() })
  assert.deepEqual(tag(page, 'h1').map(text), ['Sign in to the platform'])
  assert.equal(tag(page, 'p').length, 0)
  assert.deepEqual(tag(page, 'input').map((i) => i.props['aria-label']), ['Email', 'Password'])
  assert.equal(es['login.platformTitle'], 'Ingresar a la plataforma')
})

test('platform header: only the administrator email, and it wraps with the appearance panel inside the screen at 375 (U1, U33)', async () => {
  const react = reactFakes()
  const { PlatformLayout } = await load('src/routes/_platform.tsx', ['PlatformLayout'], fakes({ ...react.fakes, createFileRoute: route({ admin: { email: 'root@example.com' } }), useDismiss: () => {} }))
  const view = react.mount<any>(() => expand(PlatformLayout({})))
  const header = () => tag(view.current, 'header')[0]
  assert.deepEqual(tag(header(), 'p').map(text), ['root@example.com'])
  assert.ok(classes(header()).includes('flex-wrap'))

  one(header(), (e) => e.props['aria-haspopup'] === 'dialog').props.onClick()
  const panel = one(view.current, (e) => e.props.role === 'dialog')
  assert.ok(panel, 'the appearance button still opens the panel')
  // Anchored to the header, not to the button: the panel cannot leave the screen on the left.
  assert.ok(classes(header()).includes('relative'))
  assert.ok(!classes(id(view.current, 'platform-appearance')).includes('relative'))
})

const user = (over: object = {}) => ({ id: 1, email: 'host@example.com', role: 'host', active: true, ...over })
async function users(status: string, calls: object[] = []) {
  return render(
    'src/components/platform/users-panel.tsx',
    'UsersPanel',
    {
      tenant: { id: 7, name: 'Alfa', status },
      users: [user(), user({ id: 2, email: 'off@example.com', active: false })],
      deletedUsers: [{ id: 3, email: 'gone@example.com', role: 'admin', deletedAt: 5 }],
    },
    { setTenantUserActive: async (a: { data: object }) => (calls.push(a.data), { ok: true }) },
  )
}

test('restaurant users: a state shows only when it is the exception; no subtitle (U3, U6, U9)', async () => {
  const page = await users(TenantStatus.active)
  assert.equal(id(page, 'user-state-host@example.com'), undefined, 'an active user carries no label')
  assert.equal(text(id(page, 'user-state-off@example.com')), 'Deactivated')
  assert.equal(text(tag(page, 'h1')[0]), 'Alfa', 'an active restaurant carries no badge')
  assert.doesNotMatch(text(page), /Restaurant users|·/)
  assert.equal(text(tag(await users(TenantStatus.suspended), 'h1')[0]), 'AlfaSuspended')
})

test('restaurant users: named actions, no arrow, and no row action competes with "Create user" (U21, U22, U31)', async () => {
  const calls: object[] = []
  const page = await users(TenantStatus.active, calls)
  const back = id(page, 'back-to-tenants')
  assert.equal(back.props.to, '/platform')
  assert.equal(text(back), 'Restaurants')
  assert.equal(text(id(page, 'user-reset-host@example.com')), 'Change password')
  for (const t of ['user-toggle-off@example.com', 'user-restore-gone@example.com']) assert.ok(!classes(id(page, t)).includes('bg-primary'), t)
  assert.deepEqual(facts(line(page, 'Administrator')), ['Administrator', 'deleted day 5'])
  await id(page, 'user-toggle-off@example.com').props.onClick()
  assert.deepEqual(calls, [{ tenantId: 7, userId: 2, active: true }], 'reactivate still works')
})

const tenant = (over: object = {}) => ({ id: 1, name: 'Alfa', slug: 'alfa', timezone: 'America/Bogota', status: TenantStatus.active, createdAt: 1, suspendedAt: null, deletedAt: null, activeUsers: 2, ...over })
async function tenants(calls: object[] = []) {
  const react = reactFakes()
  const { TenantsPanel } = await load(
    'src/components/platform/tenants-panel.tsx',
    ['TenantsPanel'],
    fakes({ ...react.fakes, setTenantStatusFn: async (a: { data: object }) => (calls.push(a.data), { ok: true }) }),
  )
  const props = {
    tenants: [tenant(), tenant({ id: 2, slug: 'beta', status: TenantStatus.suspended, suspendedAt: 2 })],
    deleted: [tenant({ id: 3, slug: 'gamma', deletedAt: 3 })],
    defaultTimezone: 'America/Bogota',
  }
  return react.mount<any>(() => expand(TenantsPanel(props)))
}

test('restaurants: the closed "new restaurant" block is just its button; opened, it has its heading (U7)', async () => {
  const view = await tenants()
  const block = () => one(view.current, (e) => e.type === 'section' && e.props['aria-label'] === 'New restaurant')
  assert.equal(tag(block(), 'h2').length, 0)
  assert.ok(!classes(block()).includes('bg-surface'), 'no card around a lone button')
  assert.equal(id(block(), 'tenant-new').props['aria-expanded'], false)

  id(block(), 'tenant-new').props.onClick()
  assert.deepEqual(tag(block(), 'h2').map(text), ['New restaurant'])
  assert.ok(classes(block()).includes('bg-surface'))
  assert.equal(id(block(), 'tenant-new').props['aria-expanded'], true)
})

test('restaurants: facts are separate elements and row actions are not primary (U6, U31)', async () => {
  const calls: object[] = []
  const view = await tenants(calls)
  assert.deepEqual(facts(line(view.current, 'alfa')), ['alfa', 'America/Bogota', 'created day 1'])
  assert.deepEqual(facts(line(view.current, 'beta')), ['beta', 'America/Bogota', 'created day 1', 'suspended day 2'])
  assert.deepEqual(facts(line(view.current, 'gamma')), ['gamma', 'deleted day 3'])
  for (const t of ['tenant-reactivate-beta', 'tenant-restore-gamma']) assert.ok(!classes(id(view.current, t)).includes('bg-primary'), t)
  await id(view.current, 'tenant-reactivate-beta').props.onClick()
  assert.deepEqual(calls, [{ id: 2, status: TenantStatus.active }], 'reactivate still works')
})

test('an unknown restaurant says so and offers the way back (U4)', async () => {
  const page = await render('src/routes/_platform.platform.restaurants.$id.tsx', 'TenantNotFound', {}, { createFileRoute: route(), notFound: () => null })
  assert.equal(text(tag(page, 'p')[0]), 'The restaurant does not exist.')
  const link = one(page, (e) => e.props.to === '/platform')
  assert.equal(text(link), 'Restaurants')
})

// ---- Shell ----

test('full-page states sit on the spacing scale (U18)', () => {
  for (const f of ['not-found', 'load-error']) assert.match(readFileSync(`src/components/${f}.tsx`, 'utf8'), /\bpy-16\b/, f)
})

test('the tab title is the product name (U26)', () => {
  // The top bar carries the screen's heading.
  assert.match(readFileSync('src/components/topbar.tsx', 'utf8'), /<h1[^>]*data-testid="page-title"/)
  assert.match(readFileSync('src/routes/__root.tsx', 'utf8'), /\{ title: 'Cubierto' \}/)
})

test('language and mode selectors: choosing changes color, never weight, and labels do not break (U33, U34)', async () => {
  const locales = await render('src/components/locale-switch.tsx', 'LocaleSwitch', {}, { useChooseLocale: () => ({ locale: 'es', choose: () => {}, locales: ['es', 'en'] }) })
  const chosen: object[] = []
  const appearance = await render('src/components/appearance-switch.tsx', 'AppearanceSwitch', {}, {
    MODES,
    THEMES,
    useChooseAppearance: () => ({ appearance: { theme: THEMES[0], mode: MODES[0] }, choose: (c: object) => chosen.push(c), failed: false }),
  })
  const modes = all(appearance, (e) => e.type === 'button' && String(e.props['data-testid']).startsWith('mode-'))
  for (const group of [tag(locales, 'button'), modes]) {
    assert.ok(group.length >= 2)
    for (const b of group) {
      assert.ok(!classes(b).some((c) => c.startsWith('font-')), `${b.props['data-testid']} changes weight`)
      assert.ok(classes(b).includes('whitespace-nowrap'), `${b.props['data-testid']} can break its label`)
    }
    assert.deepEqual(group.map((b) => text(b).startsWith('✓ ')), group.map((b) => b.props['aria-pressed']), 'the check mark still says which one')
  }
  modes[1].props.onClick()
  assert.deepEqual(chosen, [{ mode: MODES[1] }])
})

test('notifications: time and author are two elements (U6)', async () => {
  const page = await render('src/components/notifications.tsx', 'NotificationPanel', { items: [{ id: 1, type: 'x', actor: 'Ana', createdAt: Date.now() }], open: true, onClose: () => {} }, {
    useNotificationActions: () => ({ error: null, remove: () => {}, clearAll: () => {} }),
    notificationText: () => ({ title: 'Title', body: 'Body' }),
  })
  const when = line(page, 'Ana')
  assert.equal(facts(when).length, 2)
  assert.doesNotMatch(text(when), /·/)
})

// ---- Reservations ----

const listProps = (items: unknown[], onNew = () => {}) => ({ items, zones: [], today: '2026-10-19', date: '2026-10-19', now: Date.now, actions: idle, filters: DEFAULT_FILTERS, onFilters: () => {}, onDate: () => {}, onNew, onEdit: () => {}, onMove: () => {} })

test('booking list: rows and hour counters show separate facts, with plurals (U6, unslop 16)', async () => {
  const page = await render('src/components/reservations/booking-list.tsx', 'BookingList', listProps([booking({ pax: 2 }), booking({ pax: 3 }), walkin({ time: '20:00', pax: 1, tableId: '2S' })]))
  const row = line(page, 'Salón Principal: 5S')
  assert.deepEqual(facts(row), ['Salón Principal: 5S', 'telefono'])
  assert.ok(classes([row.props.children].flat()[1]).includes('first-letter:uppercase'), 'origin is capitalised')
  assert.deepEqual(facts(line(page, 'Salón Principal: 2S')), ['Salón Principal: 2S'], 'a walk-in has no origin')
  assert.deepEqual(facts(id(page, 'counters-20:00')), ['1 walk-in', '2 bookings', '6 people'])
  assert.equal(tr('es', msg('reservations.list.walkInCount', { count: 2 })), '2 walk-ins')
})

test('booking list: the zone table keeps its name for screen readers, and only the top button is primary (U7, U31)', async () => {
  let created = 0
  const page = await render('src/components/reservations/booking-list.tsx', 'BookingList', listProps([], () => created++))
  const caption = tag(page, 'caption')[0]
  assert.equal(text(caption), 'Zones')
  assert.ok(classes(caption).includes('sr-only'))
  const news = tag(page, 'button').filter((b) => /booking|Booking/.test(text(b)))
  assert.equal(news.length, 2)
  assert.equal(news.filter((b) => classes(b).includes('bg-primary')).length, 1)
  news.forEach((b) => b.props.onClick())
  assert.equal(created, 2, 'both still create a booking')
  // The date navigator keeps room and the button stays at the right edge when it wraps.
  assert.ok(classes(news[0]).includes('ml-auto'))
})

test('reservation panel: the empty-state action is not a second primary button (U31)', async () => {
  let created = 0
  const page = await render('src/components/reservations/panel.tsx', 'ReservationPanel', { day: { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items: [] }, items: [], upsert: () => {}, refresh: async () => {}, filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], onNew: () => created++ }, {
    useBookingActions: () => idle,
  })
  const button = tag(id(page, 'panel-empty'), 'button')[0]
  assert.ok(!classes(button).includes('bg-primary'))
  button.props.onClick()
  assert.equal(created, 1)
})

test('booking card: zone and origin apart, and action buttons wrap whole (U6, U33)', async () => {
  const card = (b: unknown) => render('src/components/reservations/reservation-card.tsx', 'ReservationCard', { booking: b, canSeat: true, busy: false, onSeat: () => {}, onCancel: () => {}, onRelease: () => {}, onUndo: () => {}, onEdit: () => {}, onMove: () => {} })
  const upcoming = await card(booking())
  assert.deepEqual(facts(line(upcoming, 'Salón Principal')), ['Salón Principal', 'telefono'])
  const seated = await card(walkin())
  assert.deepEqual(facts(line(seated, 'Salón Principal')), ['Salón Principal'])
  for (const b of [...tag(upcoming, 'button'), ...tag(seated, 'button')]) {
    assert.ok(classes(b).includes('whitespace-nowrap') && classes(b).includes('flex-auto'), `${text(b)} can break its label`)
  }
})

test('timeline: zone counts and the dialog title are separate elements, and the zone name stays in view (U6, U33)', async () => {
  const react = reactFakes()
  const item = booking({ time: '20:00' })
  const { Timeline } = await load('src/components/reservations/timeline.tsx', ['Timeline'], fakes({ ...react.fakes, SLOT_PX: 40, LANE_PX: 40, useDismiss: () => {} }))
  const view = react.mount<any>(() =>
    expand(Timeline({ plan: { zones: [{ id: 1, name: 'Salón' }], tables: [table('5S', 4)] }, day: { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', rotationMinutes: 120, rotationRules: [], window: null }, items: [item], zones: [], now: Date.now, actions: idle, filters: DEFAULT_FILTERS, onFilters: () => {}, onDate: () => {}, onNew: () => {}, onEdit: () => {}, onMove: () => {} })),
  )
  const toggle = id(view.current, 'tl-zone-toggle-1')
  assert.deepEqual(facts(line(toggle, '1 table')), ['1 table', '1 booking'])
  assert.doesNotMatch(text(toggle), /·/)
  assert.ok(classes([toggle.props.children].flat()[0]).includes('sticky'), 'the name sticks while the grid scrolls sideways')

  one(view.current, (e) => 'onOpen' in e.props).props.onOpen(null)
  assert.deepEqual(facts(line(id(view.current, 'timeline-dialog'), 'Table 5S')), ['Table 5S', '20:00'])
  view.unmount()
})

test('one table is "1 mesa" (unslop 32)', () => {
  assert.equal(tr('es', msg('reservations.timeline.tablesCount', { count: 1 })), '1 mesa')
  assert.equal(tr('es', msg('reservations.timeline.tablesCount', { count: 2 })), '2 mesas')
})

test('table detail: people and booked time apart; the block form buttons have room for their text (U6, U33)', async () => {
  const react = reactFakes()
  const actions = { error: null, setError: () => {}, busy: false, setBusy: () => {}, confirmUndo: false, setConfirmUndo: () => {}, seat: () => {}, undo: () => {}, release: () => {} }
  const { TableDetail } = await load('src/components/floor-plan/table-detail.tsx', ['TableDetail'], fakes({ ...react.fakes, useLayoutEffect: () => {}, useTableActions: () => actions, useDismiss: () => {} }))
  const props = { cancelled: [], date: '2026-10-19', now: Date.now, timezone: 'America/Bogota', todayClose: null, onClose: () => {}, onOccupation: () => {}, onBlock: () => {}, onStale: () => {}, onReserve: () => {}, onMove: () => {} }
  const busy = await render('src/components/floor-plan/table-detail.tsx', 'TableDetail', { ...props, table: table('1S', 4, occ('reserva', 2)) }, { useTableActions: () => actions, useDismiss: () => {} })
  assert.deepEqual(facts(line(busy, '2 people')), ['2 people', '20:00'])

  const view = react.mount<any>(() => expand(TableDetail({ ...props, table: table('1S', 4) })))
  one(view.current, (e) => e.type === 'button' && text(e) === tr('en', msg('floor.block'))).props.onClick()
  const confirm = one(view.current, (e) => e.type === 'button' && text(e) === tr('en', msg('floor.blockConfirm')))
  assert.ok(classes(confirm).includes('px-3') && classes(confirm).includes('flex-auto'))
  view.unmount()
})

// ---- Customers ----

async function customer(vip: boolean, toggled: unknown[] = []) {
  const c = { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip, blocked: false, bookings: 2, arrived: 1, last: '2026-10-01', next: null, tags: [] }
  const history = [
    { id: 1, date: '2026-10-01', time: '20:00', pax: 2, zoneName: 'Salón', tableId: '5S', origin: 'telefono', status: BookingStatus.finished },
    { id: 2, date: '2026-09-01', time: '13:00', pax: 1, zoneName: 'Salón', tableId: '2S', origin: null, status: BookingStatus.finished },
  ]
  return render('src/components/customers/customer-detail.tsx', 'CustomerDetail', { detail: { customer: c, history }, onClose: () => {}, onEdit: () => {}, onVip: (x: unknown) => toggled.push(x), onBlock: () => {}, allTags: [], onTags: () => {}, onTagCreated: () => {} })
}

test('customer detail: the VIP button is its label, with its pressed state and no icon (U11)', async () => {
  for (const [vip, label] of [[false, en['customers.vip.add']], [true, en['customers.vip.remove']]] as const) {
    const toggled: unknown[] = []
    const button = id(await customer(vip, toggled), 'detail-vip')
    assert.equal(button.props['aria-pressed'], vip)
    assert.equal(text(button), label)
    assert.equal(all(button.props.children, () => true).length, 0, 'no icon beside the label')
    button.props.onClick()
    assert.equal(toggled.length, 1)
  }
})

test('customer detail: history facts are separate, and the figures fit two per row at 375 (U6, U33, unslop 16)', async () => {
  const page = await customer(false)
  const [first, second] = [id(page, 'history-1'), id(page, 'history-2')]
  assert.deepEqual(facts(line(first, '20:00')), ['2026-10-01', '20:00'])
  assert.deepEqual(facts(line(first, '2 people')), ['2 people', 'Salón: 5S', 'telefono'])
  assert.deepEqual(facts(line(second, '1 person')), ['1 person', 'Salón: 2S'], 'no origin, no empty element')
  assert.doesNotMatch(text(page), /·/)
  const grid = one(page, (e) => classes(e).includes('grid-cols-2') && classes(e).includes('sm:grid-cols-[1fr_1fr_1.5fr_2fr]'))
  assert.ok(id(grid, 'detail-ultima'))
})

test('pagination: the range says where you are once; previous and next still page (U27)', async () => {
  const asked: number[] = []
  const page = await render('src/components/customers/pagination.tsx', 'Pagination', { page: 1, pages: 2, total: 20, pageSize: 12, onPage: (p: number) => asked.push(p) })
  assert.equal(id(page, 'page-current'), undefined)
  assert.doesNotMatch(text(page), /\//)
  assert.match(text(id(page, 'page-range')), /1.12.*20/)
  assert.equal(id(page, 'page-prev').props.disabled, true)
  assert.equal(id(page, 'page-next').props.disabled, false)
  id(page, 'page-next').props.onClick()
  assert.deepEqual(asked, [2])
})

test('customers: the empty-state button is not a second primary, and the page uses the width (U31, U33)', async () => {
  let created = 0
  const data = { list: { total: 0, items: [] }, summary: {}, tags: [] }
  const page = await render('src/routes/_app.customers.tsx', 'CustomersView', { data, search: {}, onCreate: () => created++, onOpen: () => {}, onEdit: () => {}, onVip: () => {}, onBlock: () => {}, onTags: () => {} }, { createFileRoute: route(), guard: () => null })
  const button = tag(id(page, 'customers-empty'), 'button')[0]
  assert.ok(!classes(button).includes('bg-primary'))
  assert.ok(classes(id(page, 'customer-create')).includes('bg-primary'))
  button.props.onClick()
  assert.equal(created, 1)
  assert.match(readFileSync('src/routes/_app.customers.tsx', 'utf8'), /max-w-\[86rem\]/)
})

// ---- Metrics ----

test('metric cards: the figure without a unit word, people on their own line, share kept (U6, U14)', async () => {
  const pair = (bookings: number, people: number) => ({ bookings, people })
  const summary = { reservation: { effective: pair(5, 11), total: pair(6, 13) }, walkIn: { effective: pair(3, 4), total: pair(3, 4) }, share: { reservation: 62.5, walkIn: 37.5 } }
  const page = await render('src/components/metrics/summary-cards.tsx', 'MetricSummaryCards', { summary, segment: 'general' })
  const card = id(page, 'metric-card-bookings')
  const [, figure, people] = tag(card, 'p')
  assert.deepEqual(facts(figure), [text(id(card, 'metric-card-bookings-bookings')), text(id(card, 'metric-card-bookings-pct'))])
  assert.equal(text(id(card, 'metric-card-bookings-bookings')), '5')
  assert.equal(text(people), '11 people')
  assert.doesNotMatch(text(page), /\d\s*bookings|·/)
  assert.equal(es['metrics.card.effective.walkin'], 'Walk-ins efectivos')
})

test('chart card: no summary sentence on screen; the legend mark is square (U14, U30)', async () => {
  const items = [{ key: 'a', label: 'A', value: 1, pctText: '100%', color: 'red' }]
  const page = await render('src/components/metrics/chart-parts.tsx', 'ChartCard', { id: 'x', title: 'Title', legend: items, total: 1, empty: false, summary: 'THE SUMMARY', children: null })
  assert.doesNotMatch(text(page), /THE SUMMARY/)
  const mark = one(id(page, 'legend-a'), (e) => e.type === 'span' && e.props['aria-hidden'] === true)
  assert.ok(!classes(mark).some((c) => c.startsWith('rounded')))
})

const chartFakes = async (react: ReturnType<typeof reactFakes>) => ({
  ...fakes(react.fakes),
  ...(await load('src/components/metrics/chart-parts.tsx', ['niceScale', 'compact', 'TYPE_COLOR', 'ORIGIN_COLOR', 'useHitFocus', 'SrTable'], fakes(react.fakes))),
  useWidth: () => ({ ref: () => {}, width: 640 }),
})
// The hidden data table must sit in a hidden block: a table ignores the 1px width of sr-only and widens the page.
const hiddenTable = (page: unknown) => {
  const wrapper = one(page, (e) => e.type === 'div' && classes(e).includes('sr-only'))
  assert.ok(wrapper && tag(wrapper, 'table').length === 1, 'the data table is wrapped')
  assert.ok(!classes(tag(wrapper, 'table')[0]).includes('sr-only'))
}

test('area chart: straight joins, square marker, summary kept for screen readers (U14, U30, U33)', async () => {
  const react = reactFakes()
  const { AreaChart } = await load('src/components/metrics/area-chart.tsx', ['AreaChart'], await chartFakes(react))
  const data = { granularity: 'day', points: [1, 2].map((n) => ({ key: `d${n}`, label: `d${n}`, values: { reservation: n, walkIn: 0 } })) }
  const view = react.mount<any>(() => expand(AreaChart({ data, segment: 'bookings', unit: 'bookings' })))
  assert.ok(!all(view.current, (e) => 'summary' in e.props).length)
  assert.match(tag(view.current, 'svg')[0].props['aria-label'], /\b3\b/)
  for (const p of tag(view.current, 'path')) assert.ok(!('strokeLinejoin' in p.props) && !('strokeLinecap' in p.props))
  id(view.current, 'area-hit-0').props.onPointerMove()
  assert.equal(tag(one(view.current, (e) => e.type === 'g' && e.props.pointerEvents === 'none'), 'line').length, 1, 'a longer range keeps the guide line')
  assert.equal(tag(view.current, 'circle').length, 0)
  assert.equal(all(view.current, (e) => e.type === 'rect' && e.props.width === 8 && e.props.height === 8).length, 1)
  hiddenTable(view.current)
})

test('weekday chart: square-ended bars and the same hidden table (U30, U33)', async () => {
  const react = reactFakes()
  const { WeekdayChart } = await load('src/components/metrics/weekday-chart.tsx', ['WeekdayChart'], { ...(await chartFakes(react)), ORIGINS: [] })
  const data = [0, 1].map((n) => ({ weekday: n, label: msg('metrics.type.walkIn'), byType: { reservation: n + 1, walkIn: 0 }, byOrigin: {} }))
  const view = react.mount<any>(() => expand(WeekdayChart({ data, segment: 'general', unit: 'bookings' })))
  assert.equal(tag(view.current, 'path').length, 0, 'bars are rectangles')
  assert.equal(all(view.current, (e) => e.type === 'rect' && !!e.props.fill && e.props.fill !== 'transparent').length, 2)
  assert.ok(!all(view.current, (e) => 'summary' in e.props).length)
  hiddenTable(view.current)
})

// ---- Settings ----

const editor = (file: string, name: string, props: object) => render(`src/components/config/${file}.tsx`, name, props, { Field: () => null })

test('settings lists show their two facts as two elements (U6)', async () => {
  const exceptions = await editor('exceptions-editor', 'ExceptionsEditor', { today: '2026-10-19', items: [{ date: '2026-12-25', open: false, reason: 'Holiday', upcoming: 0 }] })
  assert.deepEqual(facts(line(exceptions, 'Holiday')), ['Closed', 'Holiday'])
  const limits = await editor('limits-editor', 'LimitsEditor', { today: '2026-10-19', zones: [], items: [{ id: 1, kind: 'personas', max: 10, date: null, weekdays: [1], start: '19:00', end: '22:00', zoneId: null, zoneName: null, origin: null, minPax: null, maxPax: null }] })
  assert.equal(facts(line(id(limits, 'limit-1'), '19:00 - 22:00')).length, 2)
  const zoneHours = await editor('zone-hours-editor', 'ZoneHoursEditor', { zones: [{ id: 1, name: 'Salón' }], timezone: 'America/Bogota', items: [{ id: 1, zoneId: 1, zoneName: 'Salón', weekdays: [1], start: '12:00', end: '15:00', stamp: { at: 0, by: 'a@example.com' } }] })
  assert.equal(facts(line(id(zoneHours, 'zone-hours-1'), '12:00 - 15:00')).length, 2)
  for (const page of [exceptions, limits, zoneHours]) assert.doesNotMatch(text(page), /·/)
})

test('turnover rules: no description or placeholder repeating the hint, and the hint stays (U3, U7)', async () => {
  const page = await editor('rules-editor', 'RulesEditor', { rules: { rotationMinutes: 90, anticipationMinutes: 60, maxAdvanceDays: null }, stamps: {}, timezone: 'America/Bogota' })
  assert.equal(tag(tag(page, 'header')[0], 'p').length, 0)
  const max = id(page, 'max-days')
  assert.equal(max.props.placeholder, undefined)
  assert.equal(one(page, (e) => e.props.field === 'maxAdvanceDays').props.hint, en['settings.rules.maxDays.hint'])
})

test('settings descriptions state the rule, not what the heading already says (U3)', () => {
  const repeated = {
    'settings.schedule.service.description': /when the restaurant is open|cuándo está abierto/i,
    'settings.schedule.bookings.description': /when bookings are accepted|cuándo se aceptan/i,
    'settings.exceptions.description': /close a day|cierra un día/i,
    'settings.rotation.description': /how long a booking holds|cuánto tiempo retiene/i,
    'settings.limits.description': /maximum number of|máximo de personas/i,
  } as const
  for (const [key, pattern] of Object.entries(repeated)) {
    for (const texts of [en, es]) assert.doesNotMatch(texts[key as keyof typeof es], pattern, key)
  }
})

// ---- Weight of the figures (U23) ----

test('reservation figures: seated people is the big one; the other four are smaller, same order', async () => {
  const page = await render('src/components/reservations/kpi-strip.tsx', 'KpiStrip', { tables: [table('1S', 4)], items: [] })
  const figures = tag(page, 'p').filter((p) => String(p.props['data-testid']).startsWith('kpi-'))
  assert.deepEqual(figures.map((f) => f.props['data-testid']), ['seated', 'walkins', 'upcoming', 'seated-reservations', 'cancelled'].map((k) => `kpi-${k}`))
  const [main, ...others] = figures.map(classes)
  assert.ok(main.includes('text-3xl') && main.includes('sm:text-4xl') && main.includes('font-semibold'))
  for (const c of others) assert.ok(c.includes('text-lg') && c.includes('sm:text-xl') && !c.includes('font-semibold'))
  assert.ok(figures.map(classes).every((c) => c.includes('h-9')), 'one row height keeps the labels aligned')
  // Only the weight changed: same figures, same labels.
  assert.deepEqual(figures.map(text), ['0/4', '0', '0', '0', '0'])
  for (const key of ['seatedPeople', 'activeWalkins', 'upcoming', 'seatedBookings', 'cancelled'] as const) assert.ok(text(page).includes(en[`reservations.kpi.${key}`]), key)
})

test('customer detail: the next booking is the biggest figure; its dash is as quiet as the rest', async () => {
  const figures = async (next: string | null) => {
    const c = { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip: false, blocked: false, bookings: 2, arrived: 1, last: '2026-10-01', next, tags: [] }
    const page = await render('src/components/customers/customer-detail.tsx', 'CustomerDetail', { detail: { customer: c, history: [] }, onClose: () => {}, onEdit: () => {}, onVip: () => {}, onBlock: () => {}, allTags: [], onTags: () => {}, onTagCreated: () => {} })
    const all4 = ['reservas', 'llego', 'ultima', BookingStatus.upcoming].map((k) => id(page, `detail-${k}`))
    assert.ok(all4.every((f) => classes(f).includes('leading-7')), 'one line height keeps the labels aligned')
    return { rest: all4.slice(0, 3).map(classes), next: classes(all4[3]), text: text(all4[3]) }
  }
  const dated = await figures('2026-11-02')
  assert.ok(dated.next.includes('text-lg') && dated.next.includes('font-semibold'))
  for (const c of dated.rest) assert.ok(c.includes('text-sm') && !c.includes('font-semibold'))
  const none = await figures(null)
  assert.equal(none.text, '—')
  assert.ok(none.next.includes('text-muted') && none.next.includes('text-sm') && !none.next.includes('font-semibold'))
})

// ---- Guardrails for every text ----

// Stored change-log and limit descriptions keep their separators (quoted by the specs).
const KEPT = /^(log\.|limit\.describe|rotation\.restriction\.withDays$)/

test('no catalog text joins facts with a dot, wears an arrow or uses a dash as punctuation (U6, U21, unslop 13)', () => {
  for (const texts of [es, en]) {
    for (const [key, value] of Object.entries(texts)) {
      if (KEPT.test(key)) continue
      assert.doesNotMatch(value, / [·•|] |^· |[←→]| — /, `${key}: ${value}`)
    }
  }
  for (const texts of [es, en]) assert.doesNotMatch(texts['recovery.reset.done'], /^(Listo|Done):/)
})

test('no component builds a "·" string by hand, except the specified metrics legend (U6)', () => {
  const offenders = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('chart-parts.tsx'))
    .filter((f) => / · |`· |'· /.test(readFileSync(`src/${f}`, 'utf8')))
  assert.deepEqual(offenders, [])
})

// ---- Follow-up to the cleanup ----

test('restaurants: "New restaurant" keeps its place at the right edge, closed and open', async () => {
  const view = await tenants()
  const block = () => one(view.current, (e) => e.type === 'section' && e.props['aria-label'] === 'New restaurant')
  const place = () => [classes(block()).includes('p-4'), classes(id(block(), 'tenant-new')).includes('ml-auto')]
  assert.deepEqual(place(), [true, true])
  id(block(), 'tenant-new').props.onClick()
  assert.deepEqual(place(), [true, true])
})

test('area chart: a one-day range shows the figure of each type; longer ranges keep only the lines', async () => {
  const react = reactFakes()
  const { AreaChart } = await load('src/components/metrics/area-chart.tsx', ['AreaChart'], await chartFakes(react))
  const data = (days: number[]) => ({ granularity: 'day', points: days.map((d) => ({ key: `d${d}`, label: `d${d}`, values: { reservation: 4, walkIn: 0 } })) })
  const one_ = react.mount<any>(() => expand(AreaChart({ data: data([1]), segment: 'general', unit: 'bookings' })))
  const figures = ['reservation', 'walkIn'].map((k) => id(one_.current, `area-value-${k}`))
  assert.deepEqual(figures.map(text), ['4', '0'])
  assert.notEqual(figures[0].props.x, figures[1].props.x, 'the two figures do not overlap')
  assert.ok(figures.every((f) => !classes(f).includes('sr-only')))
  id(one_.current, 'area-hit-0').props.onPointerMove()
  const marks = all(one_.current, (e) => e.type === 'rect' && e.props.width === 8)
  assert.equal(new Set(marks.map((m) => m.props.x)).size, 2, 'the hover markers sit on the figures')

  const react2 = reactFakes()
  const chart = await load('src/components/metrics/area-chart.tsx', ['AreaChart'], await chartFakes(react2))
  const two = react2.mount<any>(() => expand(chart.AreaChart({ data: data([1, 2]), segment: 'general', unit: 'bookings' })))
  assert.equal(id(two.current, 'area-value-reservation'), undefined)
})

test('area chart: a one-day range of a single type centers its figure, and keyboard focus still opens the tooltip', async () => {
  const react = reactFakes()
  const { AreaChart } = await load('src/components/metrics/area-chart.tsx', ['AreaChart'], await chartFakes(react))
  const data = { granularity: 'day', points: [{ key: 'd1', label: 'd1', values: { reservation: 4, walkIn: 3 } }] }
  for (const [segment, shown, hidden, value] of [['reservation', 'reservation', 'walkIn', '4'], ['walkin', 'walkIn', 'reservation', '3']]) {
    const view = react.mount<any>(() => expand(AreaChart({ data, segment, unit: 'bookings' })))
    assert.equal(text(id(view.current, `area-value-${shown}`)), value)
    assert.equal(id(view.current, `area-value-${hidden}`), undefined)
    const hit = id(view.current, 'area-hit-0')
    assert.equal(id(view.current, `area-value-${shown}`).props.x, hit.props.x + hit.props.width / 2, 'one figure sits in the middle of the plot')
    assert.equal(hit.props.tabIndex, 0)
    hit.props.onFocus()
    assert.ok(id(view.current, 'area-tooltip'))
    assert.equal(tag(tag(view.current, 'g').find((g) => g.props.pointerEvents === 'none'), 'line').length, 0, 'no guide line across the figure')
    id(view.current, 'area-hit-0').props.onBlur()
  }
})

test('table detail: the walk-in form and the block form are never open together', async () => {
  const react = reactFakes()
  const actions = { error: null, setError: () => {}, busy: false, setBusy: () => {}, confirmUndo: false, setConfirmUndo: () => {}, seat: () => {}, undo: () => {}, release: () => {} }
  const { TableDetail } = await load('src/components/floor-plan/table-detail.tsx', ['TableDetail'], fakes({ ...react.fakes, useLayoutEffect: () => {}, useTableActions: () => actions, useDismiss: () => {} }))
  const free = table('1S', 4)
  let setTable: (t: unknown) => void = () => {}
  const view = react.mount<any>(() => {
    const [current, set] = react.fakes.useState(free) as [unknown, (t: unknown) => void]
    setTable = set
    return expand(TableDetail({ table: current, cancelled: [], date: '2026-10-19', now: Date.now, timezone: 'America/Bogota', todayClose: null, onClose: () => {}, onOccupation: () => {}, onBlock: () => {}, onStale: () => {}, onReserve: () => {}, onMove: () => {} }))
  })
  const button = (label: string) => one(view.current, (e) => e.type === 'button' && text(e) === label)
  const open = () => [!!button('Seat'), !!id(view.current, 'block-confirm')]
  const walkIn = en['reservations.walkIn']
  const block = en['floor.block']

  button(walkIn).props.onClick()
  assert.deepEqual(open(), [true, false])
  button(block).props.onClick()
  assert.deepEqual(open(), [false, true])
  button(walkIn).props.onClick()
  assert.deepEqual(open(), [true, false])
  button(en['common.cancel']).props.onClick()
  assert.deepEqual(open(), [false, false])

  // A table that gets blocked and freed again starts with both forms closed.
  button(walkIn).props.onClick()
  setTable({ ...free, block: { id: 9, reason: null, since: 0, endsAt: null } })
  setTable(free)
  assert.deepEqual(open(), [false, false])
  view.unmount()
})

async function freeTable(more: Record<string, unknown> = {}) {
  const react = reactFakes()
  const actions = { error: null, setError: () => {}, busy: false, setBusy: () => {}, confirmUndo: false, setConfirmUndo: () => {}, seat: () => {}, undo: () => {}, release: () => {} }
  const { TableDetail } = await load('src/components/floor-plan/table-detail.tsx', ['TableDetail'], fakes({ ...react.fakes, useLayoutEffect: () => {}, useTableActions: () => actions, useDismiss: () => {}, ...more }))
  const free = table('1S', 4)
  let setTable: (t: unknown) => void = () => {}
  const view = react.mount<any>(() => {
    const [current, set] = react.fakes.useState(free) as [unknown, (t: unknown) => void]
    setTable = set
    return expand(TableDetail({ table: current, cancelled: [], date: '2026-10-19', now: Date.now, timezone: 'America/Bogota', todayClose: null, onClose: () => {}, onOccupation: () => {}, onBlock: () => {}, onStale: () => {}, onReserve: () => {}, onMove: () => {} }))
  })
  const button = (label: string) => one(view.current, (e) => e.type === 'button' && text(e) === label)
  const open = () => [!!button('Seat'), !!id(view.current, 'block-confirm')]
  return { view, button, open, free, setTable: (t: unknown) => setTable(t) }
}

test('table detail: a table that gets occupied and freed again starts with both forms closed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] }) // the elapsed-time ticker of an occupied table must not keep the process alive
  const { view, button, open, free, setTable } = await freeTable()
  button(en['floor.block']).props.onClick()
  setTable(table('1S', 4, occ('walkin', 2)))
  setTable(free)
  assert.deepEqual(open(), [false, false])
  view.unmount()
})

test('table detail: saving a block closes its own form, never a walk-in form opened meanwhile', async () => {
  let save: (r: object) => void = () => {}
  const { view, button, open } = await freeTable({ blockTable: () => new Promise((resolve) => (save = resolve)) })

  button(en['floor.block']).props.onClick()
  let pending = id(view.current, 'block-confirm').props.onClick()
  save({ ok: true, blocks: [] })
  await pending
  assert.deepEqual(open(), [false, false])

  button(en['floor.block']).props.onClick()
  pending = id(view.current, 'block-confirm').props.onClick()
  button(en['reservations.walkIn']).props.onClick()
  save({ ok: true, blocks: [] })
  await pending
  assert.deepEqual(open(), [true, false])
  view.unmount()
})

const deferred = () => {
  let resolve!: (value: object) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<object>((ok, fail) => ([resolve, reject] = [ok, fail]))
  return { promise, resolve, reject }
}

test('table detail: a block save that fails after the walk-in form opened still shows its error', async () => {
  const refusal = msg('floor.blockFailed')
  const cases = [
    { name: 'network failure', settle: (p: ReturnType<typeof deferred>) => p.reject(new Error('offline')), error: en['floor.blockFailed'] },
    { name: 'field error', settle: (p: ReturnType<typeof deferred>) => p.resolve({ ok: false, error: refusal, fields: { start: msg('floor.blockDate') } }), error: en['floor.blockDate'] },
  ]
  // The shared fake drops field messages; this one translates them like the real hook.
  const trFields = (fields: Record<string, any> = {}) => Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, tr('en', m)]))
  for (const { name, settle, error } of cases) {
    let save = deferred()
    const { view, button, open } = await freeTable({ blockTable: () => save.promise, useT: () => ({ ...i18n()(), trFields }) })
    const alerts = () => all(view.current, (e) => e.props.role === 'alert').map(text)
    button(en['floor.block']).props.onClick()
    const pending = id(view.current, 'block-confirm').props.onClick()
    button(en['reservations.walkIn']).props.onClick()
    settle(save)
    await pending
    assert.deepEqual(open(), [true, false], name)
    assert.deepEqual(alerts(), [error], name)
    // Cancelling the block form dismisses its error.
    button(en['floor.block']).props.onClick()
    button(en['common.cancel']).props.onClick()
    assert.deepEqual(alerts(), [], name)
    // A new attempt that succeeds forgets the previous one's error.
    button(en['floor.block']).props.onClick()
    for (const next of [settle, (p: ReturnType<typeof deferred>) => p.resolve({ ok: true, blocks: [] })]) {
      save = deferred()
      const again = id(view.current, 'block-confirm').props.onClick()
      next(save)
      await again
    }
    assert.deepEqual(alerts(), [], name)
    view.unmount()
  }
})

test('table detail: a refusal the detail already shows is not repeated under "Block table"', async () => {
  const save = deferred()
  let error: string | null = null
  const setError = (next: string | null) => (error = next)
  const actions = () => ({ error, setError, busy: false, setBusy: () => {}, confirmUndo: false, setConfirmUndo: () => {}, seat: () => {}, undo: () => {}, release: () => {} })
  const { view, button } = await freeTable({ blockTable: () => save.promise, useTableActions: actions })
  button(en['floor.block']).props.onClick()
  const pending = id(view.current, 'block-confirm').props.onClick()
  button(en['reservations.walkIn']).props.onClick()
  save.resolve({ ok: false, error: msg('floor.blockFailed') })
  await pending
  button(en['common.cancel']).props.onClick() // any render after the answer
  assert.deepEqual(all(view.current, (e) => e.props.role === 'alert').map(text), [en['floor.blockFailed']])
  view.unmount()
})

test('table detail: only one filled primary action shows, whichever form is open', async () => {
  const { view, button } = await freeTable()
  const filled = () => all(view.current, (e) => e.type === 'button' && classes(e).some((c) => ['bg-primary', 'bg-tertiary', 'bg-secondary'].includes(c))).map(text)
  assert.deepEqual(filled(), [en['reservations.walkIn']])
  button(en['floor.block']).props.onClick()
  assert.deepEqual(filled(), [en['floor.blockConfirm']])
  button(en['reservations.walkIn']).props.onClick()
  assert.deepEqual(filled(), ['Seat'])
  view.unmount()
})

test('customer detail: the history shows 10 bookings and "Show more" reveals the rest', async () => {
  const react = reactFakes()
  const { CustomerDetail } = await load('src/components/customers/customer-detail.tsx', ['CustomerDetail'], fakes({ ...react.fakes, useEffect: () => {} }))
  const c = { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip: false, blocked: false, bookings: 23, arrived: 1, last: null, next: null, tags: [] }
  const history = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, date: '2026-10-01', time: '20:00', pax: 2, zoneName: 'Salón', tableId: '5S', origin: null, status: BookingStatus.finished }))
  const view = react.mount<any>(() => expand(CustomerDetail({ detail: { customer: c, history }, onClose: () => {}, onEdit: () => {}, onVip: () => {}, onBlock: () => {}, allTags: [], onTags: () => {}, onTagCreated: () => {} })))
  const rows = () => tag(id(view.current, 'history'), 'li').length
  let focused = 0
  id(view.current, 'history').props.ref.current = { focus: () => focused++ }
  assert.equal(rows(), 10)
  assert.equal(text(id(view.current, 'history-more')), 'Show more')
  id(view.current, 'history-more').props.onClick()
  assert.equal(rows(), 20)
  assert.equal(focused, 0, 'the button is still there and keeps the focus')
  id(view.current, 'history-more').props.onClick()
  assert.equal(rows(), 23)
  assert.equal(id(view.current, 'history-more'), undefined)
  assert.equal(focused, 1)
  assert.equal(es['common.showMore'], 'Ver más')
  // Another customer starts again from the first 10.
  assert.match(readFileSync('src/routes/_app.customers.tsx', 'utf8'), /<CustomerDetail key=\{detail\.customer\.id\}/)
})

test('customer detail: no "Show more" for 10 bookings or fewer; the last full batch moves the focus too', async () => {
  const mount = async (count: number) => {
    const react = reactFakes()
    const { CustomerDetail } = await load('src/components/customers/customer-detail.tsx', ['CustomerDetail'], fakes({ ...react.fakes, useEffect: () => {} }))
    const c = { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip: false, blocked: false, bookings: count, arrived: 1, last: null, next: null, tags: [] }
    const history = Array.from({ length: count }, (_, i) => ({ id: i + 1, date: '2026-10-01', time: '20:00', pax: 2, zoneName: 'Salón', tableId: '5S', origin: null, status: BookingStatus.finished }))
    return react.mount<any>(() => expand(CustomerDetail({ detail: { customer: c, history }, onClose: () => {}, onEdit: () => {}, onVip: () => {}, onBlock: () => {}, allTags: [], onTags: () => {}, onTagCreated: () => {} })))
  }
  assert.equal(id((await mount(10)).current, 'history-more'), undefined)
  assert.ok(id((await mount(11)).current, 'history-more'))
  const view = await mount(20)
  let focused = 0
  id(view.current, 'history').props.ref.current = { focus: () => focused++ }
  id(view.current, 'history-more').props.onClick()
  assert.equal(tag(id(view.current, 'history'), 'li').length, 20)
  assert.equal(id(view.current, 'history-more'), undefined)
  assert.equal(focused, 1)
})

test('tracking: each list pages its rows with the customers pagination', async () => {
  const react = reactFakes()
  const { TrackingView } = await load('src/components/config/tracking-view.tsx', ['TrackingView'], fakes(react.fakes))
  const changes = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, kind: 'regla', action: 'x', message: null, at: 0, user: 'u@example.com' }))
  const blocks = Array.from({ length: 3 }, (_, i) => ({ id: i + 1, tableId: '1S', reason: null, blockedAt: 0, blockedBy: 'u@example.com', startsAt: null, endsAt: null, unblockedAt: null, unblockedBy: null, active: true, state: 'active' }))
  const view = react.mount<any>(() => expand(TrackingView({ timezone: 'America/Bogota', changes, blocks })))
  const section = (testid: string) => id(view.current, testid)
  const rows = (testid: string) => tag(tag(section(testid), 'tbody')[0], 'tr').map((r) => r.props['data-testid'])
  const pager = (testid: string) => one(section(testid), (e) => 'onPage' in e.props).props
  assert.equal(rows('tracking-changes').length, 25)
  assert.deepEqual([pager('tracking-changes').page, pager('tracking-changes').pages, pager('tracking-changes').total], [1, 2, 30])
  assert.equal(rows('tracking-blocks').length, 3)
  pager('tracking-changes').onPage(2)
  assert.deepEqual(rows('tracking-changes'), [26, 27, 28, 29, 30].map((n) => `change-${n}`))
  assert.equal(rows('tracking-blocks').length, 3, 'the two lists page apart')
})

test('tracking: the block history pages too, 200 rows make 8 pages, and a shrinking list does not strand the page', async () => {
  const react = reactFakes()
  const { TrackingView } = await load('src/components/config/tracking-view.tsx', ['TrackingView'], fakes(react.fakes))
  const change = (i: number) => ({ id: i + 1, kind: 'regla', action: 'x', message: null, at: 0, user: 'u@example.com' })
  const block = (i: number) => ({ id: i + 1, tableId: '1S', reason: null, blockedAt: 0, blockedBy: 'u@example.com', startsAt: null, endsAt: null, unblockedAt: null, unblockedBy: null, active: true, state: 'active' })
  let setData: (d: [number, number]) => void = () => {}
  const view = react.mount<any>(() => {
    const [[changes, blocks], set] = react.fakes.useState([25, 200]) as [[number, number], (d: [number, number]) => void]
    setData = set
    return expand(TrackingView({ timezone: 'America/Bogota', changes: Array.from({ length: changes }, (_, i) => change(i)), blocks: Array.from({ length: blocks }, (_, i) => block(i)) }))
  })
  const rows = (testid: string) => tag(tag(id(view.current, testid), 'tbody')[0], 'tr').map((r) => r.props['data-testid'])
  const pager = (testid: string) => one(id(view.current, testid), (e) => 'onPage' in e.props).props
  assert.equal(pager('tracking-changes').pages, 1, '25 rows fit one page')
  assert.equal(rows('tracking-blocks').length, 25)
  assert.equal(pager('tracking-blocks').pages, 8)
  pager('tracking-blocks').onPage(8)
  assert.deepEqual([rows('tracking-blocks')[0], rows('tracking-blocks').at(-1)], ['block-176', 'block-200'])
  assert.equal(rows('tracking-changes')[0], 'change-1')
  setData([0, 30])
  assert.equal(pager('tracking-blocks').page, 2)
  assert.deepEqual(rows('tracking-blocks'), [26, 27, 28, 29, 30].map((n) => `block-${n}`))
  assert.equal(pager('tracking-changes').total, 0, 'an empty list gives the pager nothing to show')
})

test('tracking pagers: filled buttons on their card, and each pager says which list it pages', async () => {
  const react = reactFakes()
  const { TrackingView } = await load('src/components/config/tracking-view.tsx', ['TrackingView'], fakes(react.fakes))
  const view = react.mount<any>(() => expand(TrackingView({ timezone: 'America/Bogota', changes: [], blocks: [] })))
  const pagers = all(view.current, (e) => 'onPage' in e.props).map((e) => e.props)
  assert.deepEqual(pagers.map((p) => [p.label, p.onCard]), [[en['settings.tracking.changes.pages'], true], [en['settings.tracking.blocks.pages'], true]])
  assert.notEqual(es['settings.tracking.changes.pages'], es['settings.tracking.blocks.pages'])

  const props = { page: 1, pages: 2, total: 30, pageSize: 25, onPage: () => {} }
  const pager = async (more: object) => render('src/components/customers/pagination.tsx', 'Pagination', { ...props, ...more })
  const [card, plain] = [await pager({ label: 'Changes', onCard: true }), await pager({})]
  assert.deepEqual([card.props['aria-label'], plain.props['aria-label']], ['Changes', en['customers.pagination.label']])
  for (const b of ['page-prev', 'page-next']) {
    assert.ok(classes(id(card, b)).includes('bg-ink/5'), b)
    assert.ok(classes(id(plain, b)).includes('bg-surface'), b)
  }
})

test('metric cards: one person is singular, in both languages', async () => {
  const pair = (bookings: number, people: number) => ({ bookings, people })
  const summary = { reservation: { effective: pair(1, 1), total: pair(1, 2) }, walkIn: { effective: pair(0, 0), total: pair(0, 0) }, share: { reservation: 100, walkIn: 0 } }
  for (const [locale, singular, plural] of [['es', '1 persona', '2 personas'], ['en', '1 person', '2 people']] as const) {
    const page = await render('src/components/metrics/summary-cards.tsx', 'MetricSummaryCards', { summary, segment: 'bookings' }, { useT: i18n(locale) })
    assert.equal(text(id(page, 'metric-card-effective-people')), singular)
    assert.equal(text(id(page, 'metric-card-total-people')), plural)
  }
})

test('no-results states: "Clear filters" is not a filled button and still clears', async () => {
  const filtering = { ...DEFAULT_FILTERS, q: 'zz' }
  let cleared = 0
  const onFilters = () => cleared++
  const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', rotationMinutes: 120, rotationRules: [], window: null, items: [booking()] }
  const pages = [
    await render('src/components/reservations/booking-list.tsx', 'BookingList', { ...listProps([booking()]), actions: { ...idle, clearErrors: () => {} }, filters: filtering, onFilters }),
    await render('src/components/reservations/panel.tsx', 'ReservationPanel', { day, items: [], upsert: () => {}, refresh: async () => {}, filters: filtering, onFilters, zones: [], onNew: () => {} }, { useBookingActions: () => idle }),
    await render('src/components/reservations/timeline.tsx', 'Timeline', { plan: { zones: [], tables: [] }, day, items: [], zones: [], now: Date.now, actions: { ...idle, clearErrors: () => {} }, filters: filtering, onFilters, onDate: () => {}, onNew: () => {}, onEdit: () => {}, onMove: () => {} }, { useDismiss: () => {}, SLOT_PX: 40, LANE_PX: 40 }),
  ]
  const data = { list: { total: 0, items: [] }, records: { total: 0, items: [] }, summary: {}, tags: [], options: {} }
  const fileRoute = () => () => (options: object) => ({ ...options, useSearch: () => ({ view: 'bookings', q: 'zz' }) })
  const props = { data, search: { q: 'zz' }, onCreate: () => {}, onOpen: () => {}, onEdit: () => {}, onVip: () => {}, onBlock: () => {}, onTags: () => {} }
  for (const name of ['CustomersView', 'ReservationsView']) pages.push(await render('src/routes/_app.customers.tsx', name, props, { createFileRoute: fileRoute(), guard: () => null, useNavigate: () => onFilters }))
  for (const [i, page] of pages.entries()) {
    const button = one(page, (e) => e.type === 'button' && /^Clear filters$/.test(text(e)))
    assert.ok(button, `screen ${i} offers to clear`)
    assert.ok(!classes(button).includes('bg-primary') && classes(button).includes('bg-ink/5'), `screen ${i}`)
    button.props.onClick()
    assert.equal(cleared, i + 1)
  }
})
