import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, find, load, reactFakes, text, useT, type Element } from './load-component.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { freshDb } from './helpers.ts'
import { createCustomer, customerSummary, setCustomerBlocked, setCustomerVip, listCustomers } from '../src/server/customers.ts'
import { DEFAULT_CUSTOMER_FILTERS } from '../src/lib/customers.ts'

const addCustomer = (db: ReturnType<typeof freshDb>, name: string, phone: string) => {
  const res = createCustomer(db, { name, countryCode: '+57', phone }, 1)
  assert.ok(res.ok)
  return res.customer.id
}

test('summary: blacklisted customers, a subset of the total that ignores the filters', () => {
  const db = freshDb()
  assert.equal(customerSummary(db).blocked, 0)
  const [ana, beto] = [addCustomer(db, 'Ana', '3001111111'), addCustomer(db, 'Beto', '3002222222')]
  addCustomer(db, 'Carla', '3003333333')
  assert.equal(customerSummary(db).blocked, 0)
  setCustomerVip(db, ana, true, 1)
  setCustomerBlocked(db, ana, { blocked: true, reason: 'no-show' }, 1)
  setCustomerBlocked(db, beto, { blocked: true }, 1)
  assert.deepEqual(customerSummary(db), { total: 3, recurrentes: 0, newCustomers: 3, vip: 1, blocked: 2 })
  assert.equal(listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, q: 'carla' }, '2026-10-19').total, 1)
  assert.equal(customerSummary(db).blocked, 2)
  // Only the reason changes, or the change is refused: the figure stays.
  assert.ok(setCustomerBlocked(db, ana, { blocked: true, reason: 'another' }, 1).ok)
  assert.equal(customerSummary(db).blocked, 2)
  assert.equal(setCustomerBlocked(db, 999, { blocked: true }, 1).ok, false)
  assert.equal(customerSummary(db).blocked, 2)
  setCustomerBlocked(db, ana, { blocked: false }, 1)
  assert.equal(customerSummary(db).blocked, 1)
})

test('summary cards: blacklist is the fifth, shows 0, and nothing in the section is clickable', async () => {
  const { SummaryCards } = await load('src/components/customers/summary-cards.tsx', ['SummaryCards'], { useT })
  const page = SummaryCards({ summary: { total: 12, recurrentes: 3, newCustomers: 9, vip: 2, blocked: 0 } })
  const figures = all(page, (e) => String(e.props['data-testid'] ?? '').startsWith('summary-'))
  assert.deepEqual(figures.map((e) => e.props['data-testid']), ['summary-total', 'summary-recurrentes', 'summary-nuevos', 'summary-vip', 'summary-blocked'])
  assert.equal(text(figures[4]), '0')
  assert.ok(text(page).endsWith('Blacklisted'))
  assert.equal(tr('es', msg('customers.summary.blocked')), 'Lista negra')
  assert.equal(all(page, (e) => e.type === 'a' || e.type === 'button' || 'onClick' in e.props).length, 0)
})

const summaryCards = async () => (await load('src/components/customers/summary-cards.tsx', ['SummaryCards'], { useT })).SummaryCards

test('summary cards: the blacklist card looks like its siblings above 0 and takes no focus', async () => {
  const page = (await summaryCards())({ summary: { total: 12345, recurrentes: 3, newCustomers: 9, vip: 2, blocked: 7 } })
  const card = (id: string) => find(page, (e) => e.type === 'div' && !!find(e, (c) => c.props['data-testid'] === `summary-${id}`))!
  const look = (id: string) => all(card(id), () => true).map((e) => e.props.className)
  assert.deepEqual(look('blocked'), look('vip'))
  assert.equal(text(find(card('blocked'), (e) => e.props['data-testid'] === 'summary-blocked')), '7')
  assert.equal(all(page, (e) => 'tabIndex' in e.props || 'role' in e.props || String(e.props.className).includes('cursor-pointer')).length, 0)
})

test('summary cards: five columns from lg, and the total takes a whole row below it', async () => {
  const page = (await summaryCards())({ summary: { total: 1, recurrentes: 0, newCustomers: 1, vip: 0, blocked: 0 } }) as Element
  const classes = (e: Element) => String(e.props.className).split(' ')
  assert.deepEqual(classes(page).filter((c) => c.includes('grid-cols')), ['grid-cols-2', 'sm:grid-cols-4', 'lg:grid-cols-5'])
  const cards = all(page, (e) => e.type === 'div')
  assert.equal(cards.length, 5)
  assert.deepEqual(cards.map((c) => classes(c).filter((n) => n.includes('col-span'))), [['col-span-full', 'lg:col-span-1'], [], [], [], []])
})

// The real route module: its loader, and the page with every child component inert.
async function customersRoute(data: object, fakes: Record<string, unknown> = {}) {
  const react = reactFakes()
  let reloads = 0
  const route = { fullPath: '/customers', useLoaderData: () => data, useSearch: () => ({}) }
  const { Route } = await load('src/routes/_app.customers.tsx', ['Route'], {
    ...react.fakes,
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => () => {},
    useRouter: () => ({ state: { location: { pathname: '/customers', search: {} } }, invalidate: async () => void reloads++ }),
    useRouterState: () => '',
    ...fakes,
  })
  return { Route, mount: () => react.mount<any>(() => Route.component()), reloads: () => reloads }
}
const summary = { total: 0, recurrentes: 0, newCustomers: 0, vip: 0, blocked: 0 }
const emptyData = { view: 'customers', list: { items: [], total: 0 }, summary, detail: null, tags: [] }

test('customers route: the loader brings the summary with the list, and has no pending screen', async () => {
  const fresh = { ...summary, total: 2, blocked: 1 }
  const nothing = async () => null
  const { Route } = await customersRoute(emptyData, { toCustomerFilters: () => ({}), listCustomers: nothing, getCustomerSummary: async () => fresh, getTags: nothing })
  assert.equal((await Route.loader({ deps: {} })).summary, fresh)
  assert.equal(Route.pendingComponent, undefined) // the figures on screen stay while a filter reloads
})

test('customers route: every saved or failed change of the mark reloads the summary', async () => {
  let result: () => Promise<unknown> = async () => ({ ok: true, customer: {} })
  const detail = { customer: { id: 1, blocked: true }, history: [] }
  const route = await customersRoute({ ...emptyData, detail }, { setCustomerBlocked: () => result(), getMe: async () => ({}) })
  const view = route.mount()
  const list = () => find(view.current, (e) => 'onVip' in e.props)!.props
  const panel = () => find(view.current, (e) => 'onTags' in e.props && 'detail' in e.props)!.props
  assert.equal(panel().onBlock, list().onBlock, 'the detail and the row remove the mark the same way')

  await list().onBlock({ id: 1, blocked: true })
  assert.equal(route.reloads(), 1)
  result = async () => Promise.reject(new Error('down'))
  await panel().onBlock({ id: 1, blocked: true })
  assert.equal(route.reloads(), 2)

  // Adding goes through the reason dialog, which reloads when its call ends.
  await list().onBlock({ id: 2, blocked: false })
  const dialog = find(view.current, (e) => 'onDone' in e.props && 'customer' in e.props)!.props
  await dialog.onDone()
  assert.equal(route.reloads(), 3)
})

test('block dialog: tells the page to reload after saving, a refusal or a failed call', async () => {
  for (const answer of [async () => ({ ok: true, customer: {} }), async () => ({ ok: false, error: msg('customers.blacklist.failed'), fields: {} }), async () => Promise.reject(new Error('down'))]) {
    const react = reactFakes()
    let done = 0
    let closed = 0
    const { BlockDialog } = await load('src/components/customers/block-dialog.tsx', ['BlockDialog'], { ...react.fakes, useEffect: () => {}, useT, setCustomerBlocked: answer, getMe: async () => ({}) })
    const view = react.mount<unknown>(() => BlockDialog({ customer: { id: 1, name: 'Ana' }, onClose: () => closed++, onDone: () => done++ }))
    await find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault: () => {} })
    assert.equal(done, 1)
    assert.equal(closed, (await answer().then((r: any) => r.ok, () => false)) ? 1 : 0)
  }
})

test('customers screen: the five cards stay, at 0, above the empty and the no-results states', async () => {
  for (const [search, state] of [[{}, 'customers-empty'], [{ q: 'zzz' }, 'customers-no-results']] as const) {
    const SummaryCards = () => null
    const filters = { q: '', vip: 'all', blocked: 'all', tag: null, email: 'all', birthday: false, sort: 'name', page: 1, ...search }
    const route = await customersRoute(emptyData, { SummaryCards, toCustomerFilters: () => filters, hasCustomerFilters: (f: typeof filters) => f.q !== '' })
    const element = find(route.mount().current, (e) => 'onVip' in e.props)!
    const screen = (element.type as (p: object) => unknown)(element.props)
    assert.equal(find(screen, (e) => e.type === SummaryCards)!.props.summary, summary)
    assert.ok(find(screen, (e) => e.props['data-testid'] === state))
  }
})
