import { test } from 'node:test'
import assert from 'node:assert/strict'
import { find, load, reactFakes, text, useT } from './load-component.ts'
import { tr } from '../src/i18n/core.ts'
import { ERR_NO_CUSTOMER } from '../src/server/customers.ts'

// A server call that throws (expired session, network down) must show the same notice as removing a customer from the blacklist.
const down = async () => {
  throw new Error('network down')
}
const FAILED = 'The operation could not be completed. Try again.'

test('customers: a failing VIP toggle shows the notice the blacklist toggle shows', async () => {
  const react = reactFakes()
  const data = { view: 'customers', list: { items: [], total: 0 }, summary: {}, detail: null, tags: [] }
  const route = { fullPath: '/customers', useLoaderData: () => data, useSearch: () => ({}) }
  let reloads = 0
  let vip: () => Promise<unknown> = down
  const { Route } = await load('src/routes/_app.customers.tsx', ['Route'], {
    ...react.fakes,
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => () => {},
    useRouter: () => ({ invalidate: async () => void reloads++ }),
    setCustomerVip: () => vip(),
    setCustomerBlocked: down,
    getMe: down,
  })
  const view = react.mount<unknown>(() => Route.component())
  const list = () => find(view.current, (e) => 'onVip' in e.props)!.props
  const notice = () => text(find(view.current, (e) => e.props['data-testid'] === 'customers-notice'))

  await list().onBlock({ id: 1, blocked: true })
  assert.equal(notice(), FAILED, 'the existing blacklist notice')
  await list().onBlock({ id: 1, blocked: false }) // opens the reason dialog and clears the notice
  assert.equal(notice(), '')

  const before = reloads
  await list().onVip({ id: 1, vip: false }).catch(() => {}) // today the rejection escapes
  assert.equal(notice(), FAILED, 'the VIP toggle fails silently')
  // With the server down a reload would replace the page, notice included, with the error page.
  assert.equal(reloads, before, 'the page is reloaded after a call that threw')

  vip = async () => ({ ok: true, customer: {} })
  await list().onVip({ id: 1, vip: false })
  assert.equal(reloads, before + 1, 'a saved change is loaded')

  vip = async () => ({ ok: false, error: ERR_NO_CUSTOMER })
  await list().onVip({ id: 1, vip: false })
  assert.equal(notice(), tr('en', ERR_NO_CUSTOMER), 'a refusal from the server is silent')
})

test('reservation form: a failing customer search shows an error', async (t) => {
  const react = reactFakes()
  const { ReservationForm } = await load('src/components/reservations/reservation-form.tsx', ['ReservationForm'], { ...react.fakes, useT, searchCustomers: down })
  const plan = { timezone: 'America/Bogota', serverNow: 0, zones: [], tables: [] }
  const view = react.mount<unknown>(() => ReservationForm({ plan, initial: { date: '2026-10-19' }, today: '2026-10-19', onClose: () => {}, onCreated: () => {} }))

  // The search is delayed: the timer's callback is captured and awaited here, so its rejection is reported by the assertion below.
  let search: (() => unknown) | undefined
  t.mock.method(globalThis, 'setTimeout', ((fn: () => unknown) => ((search = fn), 0)) as never)
  find(view.current, (e) => e.props.name === 'name')!.props.onChange({ target: { value: 'ana' } })
  await Promise.resolve(search!()).catch(() => {})

  const alert = () => text(find(view.current, (e) => e.props.role === 'alert'))
  assert.equal(alert(), FAILED, 'the search fails silently')
  find(view.current, (e) => e.props.name === 'name')!.props.onChange({ target: { value: 'anab' } })
  assert.equal(alert(), '', 'typing again clears the error')
})
