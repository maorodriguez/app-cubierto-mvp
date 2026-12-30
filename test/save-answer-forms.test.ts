import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { all, expand, fakes, find, i18n, load, reactFakes, text, type Element } from './load-component.ts'
import { card } from './survey-card-harness.ts'
import { detail } from './table-detail-harness.ts'
import { table } from './booking-fixtures.ts'
import { createSaver } from '../src/themes/saver.ts'
import { msg, tr } from '../src/i18n/core.ts'
import type { MessageKey } from '../src/i18n/core.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'

// Every save form, on its own save path, when something in front of the server answers in its place: it keeps what was typed, says it
// failed with its own text, and takes nothing as saved. The answers are what TanStack Start's client hands the form for each case:
// a 200 page or an empty body is the Response itself, a 502 throws, and JSON that is not the server's comes through as undefined.

type Answer = () => Promise<unknown>
const NOTHING: [string, Answer][] = [
  ['a 200 page', async () => new Response('<!doctype html><title>Proxy</title>', { headers: { 'content-type': 'text/html' } })],
  ['an empty 200', async () => new Response('')],
  ['a 502', async () => Promise.reject(new Error('<html>502 Bad Gateway</html>'))],
  ['JSON that says nothing', async () => ({})],
  ['a proxy\'s JSON', async () => undefined],
]
// For a call whose stored answer carries something, a bare yes is not it either.
const BARE: [string, Answer] = ['a bare yes', async () => ({ ok: true })]
const WITH_DATA = [...NOTHING, BARE]
const silent = async () => Promise.reject(new Error('down'))
// What the check that follows a failed save gets. A proxy that answers JSON answers it too.
let probe: () => Promise<unknown> = silent

const es = (key: MessageKey) => tr('es', msg(key))
const FAILED = es('settings.failed')

const g = globalThis as any
const kept = { document: g.document, FormData: g.FormData }
before(() => {
  g.document = { addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null, body: null }
  // The forms read the submitted element: here it is the object of its values.
  g.FormData = class {
    values: Record<string, string>
    constructor(form: Record<string, string>) {
      this.values = form
    }
    get(name: string) {
      return this.values[name] ?? null
    }
  }
})
after(() => Object.assign(g, kept))

const Field = () => null // keeps the control it wraps on the tree
const event = (value: string) => ({ target: { value, checked: value === 'on' }, currentTarget: { blur() {} }, preventDefault() {} })
const sent = (values: Record<string, string> = {}) => ({ preventDefault() {}, currentTarget: { ...values, reset: () => assert.fail('the typed values were cleared'), querySelector: () => null } })

// Mounts a real component or hook. `log.reloads`: how often it asked the router to load the page again.
async function mount(path: string, name: string, props: any, more: Record<string, unknown>) {
  const react = reactFakes()
  const log = { reloads: 0, went: 0 }
  const mod = await load<any>(path, [name], {
    ...fakes(),
    ...react.fakes,
    useT: i18n('es'),
    useRouter: () => ({ state: { location: { pathname: '/', search: {} } }, invalidate: async () => void log.reloads++ }),
    msg, // src/i18n is not loaded by the loader
    useNavigate: () => async () => void log.went++,
    useModalFocus: () => () => {},
    Field,
    FormField: Field,
    createFileRoute: () => (options: object) => ({ ...options, fullPath: '/x', useSearch: () => ({ token: 't' }), useLoaderData: () => ({ valid: true }) }),
    z,
    getMe: () => probe(),
    getPlatformMe: () => probe(),
    ...more,
  })
  const component = name === 'Route' ? () => mod.Route.component() : () => mod[name](props)
  const view = react.mount<any>(() => (name.startsWith('use') ? component() : expand(component())))
  const get = (match: (e: Element) => boolean, what: string) => {
    const found = all(view.current, match)[0]
    assert.ok(found, `${path}: no ${what}`)
    return found.props
  }
  return {
    view,
    log,
    byId: (id: string) => get((e) => e.props['data-testid'] === id, id),
    named: (n: string) => get((e) => typeof e.type === 'string' && e.props.name === n, n),
    prop: (p: string) => get((e) => p in e.props, p),
    type: (n: string, value: string) => get((e) => typeof e.type === 'string' && (e.props.name === n || e.props['data-testid'] === n), n).onChange(event(value)),
    click: (id: string) => get((e) => e.props['data-testid'] === id, id).onClick(event('')),
    submit: (values?: Record<string, string>) => get((e) => e.type === 'form', 'form').onSubmit(sent(values)),
    says: () => text(view.current),
  }
}
const settle = () => new Promise((resolve) => setImmediate(resolve))

// One test per form, each bad answer in turn.
function eachBad(name: string, answers: [string, Answer][], run: (answer: Answer, t: TestContext) => Promise<void>) {
  test(name, async (t) => {
    for (const [what, answer] of answers)
      await t.test(what, (sub) => {
        probe = what.includes('JSON') ? async () => undefined : silent
        sub.after(() => (probe = silent))
        return run(answer, sub)
      })
  })
}

// Reservations

const booking = { id: 5, date: '2999-01-01', time: '20:00', pax: 2, tableId: 'T1', origin: 'telefono', notes: null, seatedAt: null, status: 'por_llegar', type: 'reserva' }
const plan = { timezone: 'America/Bogota', serverNow: 0, zones: [{ id: 1, name: 'Salón' }], tables: [{ id: 'T1', zoneId: 1, maxPax: 4, minPax: 1, blocks: [], occupation: null }] }

for (const editing of [undefined, booking]) {
  eachBad(`reservation form, ${editing ? 'edit' : 'new'}: the booking stays typed`, WITH_DATA, async (answer) => {
    let done = 0
    const form = await mount('src/components/reservations/reservation-form.tsx', 'ReservationForm', { plan, initial: { date: '2999-01-01' }, editing, today: '2026-01-01', onClose: () => done++, onCreated: () => done++ }, { createReservation: answer, updateReservation: answer, searchCustomers: async () => [] })
    if (!editing) for (const [name, value] of [['name', 'Ana'], ['phone', '3001234567'], ['time', '20:00'], ['tableId', 'T1']]) form.type(name, value)
    form.type('notes', 'ventana')
    await form.submit()
    assert.equal(done, 0)
    assert.ok(form.says().includes(FAILED), 'says it failed')
    assert.equal(form.named('notes').value, 'ventana')
  })
}

eachBad('walk-in: the dialog stays with its table and people', WITH_DATA, async (answer) => {
  let done = 0
  const form = await mount('src/components/reservations/walk-in-dialog.tsx', 'WalkInDialog', { plan, refreshPlan: async () => {}, onSeated: () => done++, onClose: () => done++ }, { seatWalkIn: answer })
  form.type('walk-in-table', 'T1')
  await form.submit()
  assert.equal(done, 0)
  assert.equal(text(form.byId('walk-in-error').children), FAILED)
  assert.equal(form.named('walk-in-table').value, 'T1')
})

test('the plan asked again after a failed walk-in does not take a page for the plan', async (t) => {
  let asks = 0
  let taken = 0 // the server's clock hears every plan that is taken
  const hook = await mount('src/components/floor-plan/use-plan.ts', 'usePlan', plan, {
    useLive: () => ({ connected: false }),
    useLiveEvents: () => {},
    // The stamp counts as heard: the hook asks nothing by itself, so the refresh below is the one that is awaited.
    serverClock: { heard: () => true, loaded() {}, now: () => 0, corrections: () => 0, answered: () => void taken++, drifted: () => false },
    getPlan: () => (asks++, NOTHING[0][1]()),
  })
  t.after(() => hook.view.unmount()) // the hook's interval would keep a failed run open
  await hook.view.current.refresh()
  assert.equal(asks, 1)
  assert.equal(taken, 0)
  assert.deepEqual(hook.view.current.plan.tables.map((t: { id: string }) => t.id), ['T1'])
})

const seated = { ...booking, seatedAt: 1000, status: 'sentada' }
for (const [action, server, row] of [
  ['seat', 'seatReservation', booking],
  ['cancel', 'cancelReservation', booking],
  ['release', 'releaseTable', seated],
  ['undo', 'undoBooking', seated],
] as const) {
  eachBad(`booking ${action}: the row says it failed`, WITH_DATA, async (answer) => {
    let taken = 0
    const hook = await mount('src/components/reservations/use-booking-actions.ts', 'useBookingActions', { upsert: () => taken++, refresh: async () => void taken++ }, { [server]: answer })
    await hook.view.current[action](row)
    assert.equal(hook.view.current.errors[row.id], FAILED)
    assert.equal(taken, 0)
  })
}

eachBad('move table: the dialog stays', WITH_DATA, async (answer) => {
  let done = 0
  const hook = await mount('src/components/reservations/use-move-booking.ts', 'useMoveBooking', { id: 5, seatedAt: 1000, onMoved: () => done++, onClose: () => done++ }, { moveBooking: answer })
  await hook.view.current.move('T2')
  assert.equal(hook.view.current.error, FAILED)
  assert.equal(done, 0)
})

// Floor plan

for (const [action, server] of [['seat', 'seatWalkIn'], ['release', 'releaseTable'], ['undo', 'undoBooking']] as const) {
  eachBad(`table ${action}: the table stays as it was and says it failed`, WITH_DATA, async (answer) => {
    let changed = 0
    const busyTable = { id: 'T1', occupation: { bookingId: 5, seatedAt: 1, type: 'walkin' } }
    const hook = await mount('src/components/floor-plan/use-table-actions.ts', 'useTableActions', { table: busyTable, onOccupation: () => changed++, onStale: () => changed++ }, { [server]: answer })
    await hook.view.current[action](2)
    assert.equal(hook.view.current.error, es('floor.blockFailed'))
    assert.equal(changed, 0)
  })
}

// The harness draws in English.
const FLOOR_FAILED = tr('en', msg('floor.blockFailed'))
const label = (key: MessageKey) => tr('en', msg(key))
const scheduled = { id: 3, reason: null, since: 4_000_000_000_000, endsAt: null }

async function settleBad(d: Awaited<ReturnType<typeof detail>>, call: string, answer: Answer) {
  await answer().then(
    (value) => d.calls[call].resolve(value as object),
    (error) => d.calls[call].reject(error),
  )
  await settle()
}

eachBad('block a table: the form stays with its reason', WITH_DATA, async (answer, t) => {
  const d = await detail(t)
  d.press(label('floor.block'))
  d.byId('block-reason').props.onChange(event('obra'))
  d.byId('block-confirm').props.onClick()
  await settleBad(d, 'blockTable', answer)
  assert.deepEqual(d.alerts(), [FLOOR_FAILED])
  assert.equal(d.byId('block-reason').props.value, 'obra')
  assert.equal(d.stale(), 0)
  d.view.unmount()
})

eachBad('unblock a table: it stays blocked and says it failed', WITH_DATA, async (answer, t) => {
  const block = { id: 1, reason: null, since: 0, endsAt: null }
  const d = await detail(t, { ...table('1S', 4), blocks: [block], block } as never)
  d.byId('unblock').props.onClick()
  await settleBad(d, 'unblockTable', answer)
  assert.deepEqual(d.alerts(), [FLOOR_FAILED])
  assert.ok(d.byId('unblock'))
  d.view.unmount()
})

eachBad('cancel a scheduled block: it stays listed and says it failed', WITH_DATA, async (answer, t) => {
  const d = await detail(t, { ...table('1S', 4), blocks: [scheduled] } as never)
  d.byId('scheduled-cancel-3').props.onClick()
  await settleBad(d, 'unblockTable', answer)
  assert.deepEqual(d.alerts(), [FLOOR_FAILED])
  assert.ok(d.byId('scheduled-3'))
  d.view.unmount()
})

eachBad('table detail walk-in: the table stays free', WITH_DATA, async (answer, t) => {
  const d = await detail(t)
  d.press(label('reservations.walkIn'))
  d.press(label('reservations.action.seat'))
  await settleBad(d, 'seatWalkIn', answer)
  assert.deepEqual(d.alerts(), [FLOOR_FAILED])
  assert.equal(d.button(label('reservations.action.releaseTable')), undefined)
  d.view.unmount()
})

// Customers

eachBad('customer form: the customer stays typed', WITH_DATA, async (answer) => {
  for (const editing of [undefined, { id: 1, name: 'Ana', countryCode: '+57', phone: '3001234567', email: null, birthday: null, notes: null, vip: false, tags: [] }]) {
    let done = 0
    const form = await mount('src/components/customers/customer-form.tsx', 'CustomerForm', { editing, allTags: [], onClose: () => done++, onSaved: () => done++ }, { createCustomer: answer, updateCustomer: answer })
    form.type('name', 'Ana Maria')
    form.type('phone', '3001234567')
    await form.submit()
    assert.equal(done, 0)
    assert.ok(form.says().includes(es('customers.tags.failed')))
    assert.equal(form.named('name').value, 'Ana Maria')
  }
})

eachBad('blacklist dialog: it stays with its reason, and the page is not loaded again from a silent server', WITH_DATA, async (answer) => {
  let done = 0
  const form = await mount('src/components/customers/block-dialog.tsx', 'BlockDialog', { customer: { id: 1, name: 'Ana' }, onClose: () => done++, onDone: () => done++ }, { setCustomerBlocked: answer })
  form.type('block-reason', 'no vino')
  await form.submit()
  assert.equal(done, 0)
  assert.ok(form.says().includes(es('customers.blacklist.failed')))
  assert.equal(form.named('block-reason').value, 'no vino')
})

eachBad('new tag from a customer: the name stays typed', WITH_DATA, async (answer) => {
  let done = 0
  const picker = await mount('src/components/customers/tag-picker.tsx', 'TagPicker', { all: [], selected: [], onChange: () => (done++, null), onCreated: () => done++ }, { createTag: answer })
  picker.type('tag-new-input', 'Terraza')
  picker.click('tag-create')
  await settle()
  assert.equal(done, 0)
  assert.equal(picker.named('tag-new-input').value, 'Terraza')
  assert.ok(picker.says().includes(es('customers.tags.failed')))
})

eachBad('tag manager: create, rename and delete keep what was typed', WITH_DATA, async (answer) => {
  let reloads = 0
  const tags = [{ id: 1, name: 'Sala', customers: 0 }, { id: 2, name: 'Bar', customers: 0 }]
  const manager = await mount('src/components/customers/tag-manager.tsx', 'TagManager', { tags, onClose: () => {}, onChanged: () => void reloads++ }, { createTag: answer, renameTag: answer, deleteTag: answer })
  const failed = () => assert.equal(text(manager.byId('manager-error').children), es('customers.tags.failed'))
  manager.type('manager-new-input', 'Terraza')
  await manager.submit()
  await settle()
  failed()
  assert.equal(manager.named('manager-new-input').value, 'Terraza')
  manager.click('manager-rename-1')
  manager.type('manager-rename-input', 'Salon')
  await all(manager.view.current, (e) => e.type === 'form')[1].props.onSubmit(sent())
  await settle()
  failed()
  assert.equal(manager.named('manager-rename-input').value, 'Salon')
  manager.click('manager-delete-2')
  manager.click('manager-confirm-yes-2')
  await settle()
  failed()
  assert.ok(manager.byId('manager-confirm-yes-2'))
  assert.equal(reloads, 0)
})

eachBad('customers screen: VIP, removing from the blacklist and tags say they failed', WITH_DATA, async (answer) => {
  const data = { view: 'customers', list: { items: [], total: 0 }, summary: {}, detail: { customer: { id: 1, blocked: true }, history: [] }, tags: [] }
  const route = await mount('src/routes/_app.customers.tsx', 'Route', undefined, {
    createFileRoute: () => (options: object) => ({ ...options, fullPath: '/customers', useLoaderData: () => data, useSearch: () => ({}) }),
    setCustomerVip: answer,
    setCustomerBlocked: answer,
    setCustomerTags: answer,
  })
  const notice = () => text(route.byId('customers-notice').children)
  await route.prop('onVip').onVip({ id: 1, vip: false })
  assert.equal(notice(), es('customers.blacklist.failed'))
  await route.prop('onBlock').onBlock({ id: 1, blocked: true })
  assert.equal(notice(), es('customers.blacklist.failed'))
  assert.equal(await route.prop('onTags').onTags({ id: 1 }, [2]), es('customers.tags.failed'))
  assert.equal(route.log.reloads, 0)
})

// Settings

const stamp = { at: 1, by: 'ana@example.com' }
const config = (file: string) => `src/components/config/${file}.tsx`
const unchanged = { timezone: 'America/Lima' }

for (const [file, name, save, field, typed, errorId, props, key] of [
  ['rules-editor', 'RulesEditor', 'saveRules', 'rotation', '130', 'form-error-rules', { rules: { rotationMinutes: 100, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: {} }, 'settings.failed'],
  ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'end-atencion-1', '23:00', 'form-error-atencion', { kind: ScheduleKind.service, title: '', description: '', week: { 1: { open: true, start: '12:00', end: '20:00' } }, stamps: {} }, 'settings.failed'],
] as const) {
  eachBad(`${name}: it keeps the edit and does not say it saved`, WITH_DATA, async (answer) => {
    const form = await mount(config(file), name, { ...unchanged, ...props }, { [save]: answer })
    form.type(field, typed)
    await form.submit()
    assert.equal(text(form.byId(errorId).children), es(key))
    assert.equal(form.named(field).value, typed)
    assert.ok(!form.says().includes(es('settings.saved')))
    assert.equal(form.log.reloads, 0)
  })
}

const row = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: [1], minutes: 90, start: '12:00', end: '16:00', stamp, kind: 'personas', date: '2999-11-02', max: 4, open: false, reason: null, upcoming: 0 }
const listed = { ...unchanged, items: [row], zones: [{ id: 90, name: 'Salón' }], today: '2026-10-19', version: '7:1' }
for (const [file, name, save, remove, removeId, fill, field, errorId, key] of [
  ['rotation-rules-editor', 'RotationRulesEditor', 'saveRotationRule', 'deleteRotationRule', 'rotation-delete-7', [['rotation-minutes', '150'], ['rotation-pax-min', '6']], 'rotation-minutes', 'rotation-form-error', 'settings.rotation.failed'],
  ['zone-hours-editor', 'ZoneHoursEditor', 'saveZoneHours', 'deleteZoneHours', 'zone-hours-delete-7', [['zone-hours-zone', '90'], ['zone-hours-start', '13:00'], ['zone-hours-end', '16:00'], ['zone-hours-day-6']], 'zone-hours-start', 'zone-hours-form-error', 'settings.zoneHours.failed'],
  ['limits-editor', 'LimitsEditor', 'saveLimit', 'deleteLimit', 'limit-delete-7', [['limit-max', '40'], ['limit-day-1']], 'limit-max', 'limit-form-error', 'settings.failed'],
  ['exceptions-editor', 'ExceptionsEditor', 'saveException', 'deleteException', 'exception-delete-2999-11-02', [['exception-date', '2026-11-05'], ['exception-reason', 'Obras']], 'exception-reason', 'exception-form-error', 'settings.failed'],
] as const) {
  eachBad(`${name}: a save and a delete say they failed and the add form keeps its entry`, WITH_DATA, async (answer) => {
    const form = await mount(config(file), name, listed, { [save]: answer, [remove]: answer })
    for (const [id, value] of fill as readonly (readonly string[])[]) value === undefined ? form.click(id) : form.type(id, value)
    const before = form.byId(field).value
    assert.ok(before)
    await form.submit()
    assert.equal(text(form.byId(errorId).children), es(key))
    assert.equal(form.byId(field).value, before)
    await form.click(removeId)
    await settle()
    assert.equal(text(form.byId(errorId).children), es(key))
    assert.equal(form.byId(field).value, before)
    assert.equal(form.log.reloads, 0)
  })
}

eachBad('public page switch: it says it failed or that the state could not be read', WITH_DATA, async (answer) => {
  const read = { page: { on: false, version: 0 } }
  for (const [reading, id] of [[async () => read, 'public-switch-error'], [answer, 'public-unread']] as const) {
    const control = await mount(config('public-page-editor'), 'PageSwitch', { ...unchanged, slug: 'alfa', page: read.page }, { setPublicPage: answer, getPublicProfile: reading })
    control.named('public-page').onChange(event('on'))
    await settle()
    await settle()
    assert.ok(control.byId(id))
    assert.ok(!control.says().includes(es('settings.public.isOn')))
  }
})

eachBad('public contact form: it keeps what was typed and does not say it saved', WITH_DATA, async (answer) => {
  const form = await mount(config('public-page-editor'), 'ContactForm', { ...unchanged, contact: { address: null, phone: null, email: null } }, { savePublicProfile: answer })
  form.type('address', 'Calle 1')
  await form.submit()
  assert.ok(form.says().includes(FAILED))
  assert.equal(form.named('address').value, 'Calle 1')
  assert.ok(!form.says().includes(es('settings.saved')))
})

eachBad('sessions: a close without an answer says so and can be tried again', NOTHING, async (answer) => {
  let loads = 0
  const open = { items: [{ id: 's1', email: 'b@example.com', os: null, browser: null, ip: null, lastUsedAt: 0, openedAt: 0, current: false }], now: 0, timezone: 'UTC' }
  const view = await mount(config('sessions-view'), 'SessionsView', {}, { listSessions: async () => (loads++, open), closeSession: answer, relativeTime: () => msg('common.loading') })
  await settle()
  view.click('session-close-s1')
  await settle()
  assert.equal(text(view.byId('sessions-close-error').children), es('settings.sessions.closeFailed'))
  assert.equal(view.byId('session-close-s1')['aria-disabled'], false)
  assert.equal(loads, 1)
})

// The look: the real saver over the real save of each shell takes the screen back and says it could not save.
async function refusedLook(persist: (look: any) => Promise<unknown>) {
  const initial = { theme: 'cubierto', mode: 'system' } as any
  let failed = false
  const saver = createSaver({ initial, persist: () => persist, apply: () => {}, failed: (f) => (failed = f) })
  await saver.choose({ mode: 'dark' })
  assert.equal(failed, true)
  assert.equal(saver.current().mode, 'system')
}

async function restaurantLook(setAppearance: () => Promise<unknown>) {
  const shell = await mount('src/components/shell.tsx', 'Shell', { email: 'a@example.com', restaurant: 'Alfa', role: 'admin' }, {
    setAppearance,
    useNotifications: () => ({ items: [], unseen: 0 }),
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
    useSignOut: () => ({}),
    useDrawnAccount: () => false,
    LiveProvider: () => null,
  })
  return { persist: shell.prop('onChooseAppearance').onChooseAppearance, log: shell.log }
}

async function platformLook(setPlatformAppearance: () => Promise<unknown>) {
  const AppearanceSwitch = () => null
  const layout = await mount('src/routes/_platform.tsx', 'Route', undefined, {
    createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ admin: { account: 'a', email: 'a@example.com' } }) }),
    setPlatformAppearance,
    AppearanceSwitch,
    useDrawnAccount: () => false,
    useDismiss: () => {},
    useSignOut: () => ({}),
  })
  all(layout.view.current, (e) => e.type === 'button' && e.props['aria-haspopup'] === 'dialog')[0].props.onClick()
  return { persist: all(layout.view.current, (e) => e.type === AppearanceSwitch)[0].props.persist, log: layout.log }
}

for (const [name, look] of [['restaurant', restaurantLook], ['platform', platformLook]] as const) {
  eachBad(`${name} appearance: a save without an answer is a failed one`, NOTHING, async (answer) => {
    const { persist, log } = await look(answer)
    await refusedLook(persist)
    assert.equal(log.reloads, 0)
  })

  test(`${name} appearance: the server's yes is kept and its no is a refusal, both followed by a reload`, async () => {
    const saved = await look(async () => ({ ok: true }))
    assert.deepEqual(await saved.persist({ mode: 'dark' }), { ok: true })
    assert.equal(saved.log.reloads, 1)
    const refused = await look(async () => ({ ok: false }))
    await refusedLook(refused.persist)
    assert.equal(refused.log.reloads, 1)
  })
}

// Login and password

const credentials = { email: 'ana@example.com', password: 'clave-de-prueba' }
for (const [file, server] of [['login', 'login'], ['platform.login', 'platformLogin']] as const) {
  eachBad(`${file}: it stays on the page and says it failed`, NOTHING, async (answer) => {
    const page = await mount(`src/routes/${file}.tsx`, 'Route', undefined, { [server]: answer })
    await page.submit(credentials)
    assert.equal(page.log.went, 0)
    assert.ok(page.says().includes(FAILED))
  })
}

eachBad('forgot password: it does not claim a link was sent', NOTHING, async (answer) => {
  const page = await mount('src/routes/forgot-password.tsx', 'Route', undefined, { requestPasswordReset: answer })
  await page.submit({ email: credentials.email })
  assert.ok(page.says().includes(FAILED))
  assert.ok(page.named('email'), 'the field stays')
  assert.ok(!page.says().includes(es('recovery.forgot.sent')))
})

eachBad('reset password: it does not claim the password changed', NOTHING, async (answer) => {
  const page = await mount('src/routes/reset-password.tsx', 'Route', undefined, { resetPasswordWithToken: answer })
  await page.submit({ password: credentials.password, confirm: credentials.password })
  assert.ok(page.says().includes(FAILED))
  assert.ok(page.named('password'), 'the form stays')
  assert.ok(!page.says().includes(es('recovery.reset.done')))
})

test('the server\'s yes signs in, asks for the link and changes the password', async () => {
  for (const [file, server] of [['login', 'login'], ['platform.login', 'platformLogin']] as const) {
    const page = await mount(`src/routes/${file}.tsx`, 'Route', undefined, { [server]: yes({ locale: 'es' }) })
    await page.submit(credentials)
    assert.equal(page.log.went, 1, file)
    assert.ok(!page.says().includes(FAILED), file)
  }
  const forgot = await mount('src/routes/forgot-password.tsx', 'Route', undefined, { requestPasswordReset: yes() })
  await forgot.submit({ email: credentials.email })
  assert.ok(forgot.says().includes(es('recovery.forgot.sent')))
  const reset = await mount('src/routes/reset-password.tsx', 'Route', undefined, { resetPasswordWithToken: yes() })
  await reset.submit({ password: credentials.password, confirm: credentials.password })
  assert.ok(reset.says().includes(es('recovery.reset.done')))
})

eachBad('change password: it keeps the passwords and says it is not confirmed', NOTHING, async (answer) => {
  const form = await mount('src/components/change-password-dialog.tsx', 'ChangePasswordDialog', { email: credentials.email, onClose: () => {} }, { changePassword: answer })
  for (const name of ['currentPassword', 'newPassword', 'repeatPassword']) form.type(name, credentials.password)
  await form.submit()
  assert.ok(form.says().includes(es('shell.password.unconfirmed')))
  assert.equal(form.named('newPassword').value, credentials.password)
  assert.ok(!form.says().includes(es('platform.users.passwordUpdated')))
})

// Platform

const tenant = { id: 3, name: 'Alfa', slug: 'alfa', status: 'activo', timezone: 'UTC', createdAt: 0, activeUsers: 1 }
const panel = (more: object) => ({ tenants: [], deleted: [], defaultTimezone: 'UTC', ...more })
const tenantsPanel = (props: object, server: Record<string, unknown>) => mount('src/components/platform/tenants-panel.tsx', 'TenantsPanel', props, server)

eachBad('new restaurant: the form stays filled and says it failed', WITH_DATA, async (answer) => {
  const view = await tenantsPanel(panel({}), { createTenantFn: answer })
  view.click('tenant-new')
  cleared.times = 0
  await view.byId('tenant-form').onSubmit(submitted({ name: 'Alfa' }))
  assert.equal(cleared.times, 0, 'the typed values stay')
  assert.equal(text(view.byId('tenant-form-error').children), FAILED)
  assert.equal(view.log.reloads, 0)
})

eachBad('edit and suspend a restaurant: the row stays open and says it failed', WITH_DATA, async (answer) => {
  const view = await tenantsPanel(panel({ tenants: [tenant] }), { updateTenantFn: answer, setTenantStatusFn: answer })
  view.click('tenant-edit-alfa')
  await view.byId('tenant-edit-form-alfa').onSubmit(sent({ name: 'Beta', timezone: 'UTC' }))
  assert.ok(view.byId('tenant-edit-form-alfa'))
  assert.equal(text(view.byId('tenant-error-alfa').children), FAILED)
  view.click('tenant-suspend-alfa')
  view.click('tenant-suspend-yes-alfa')
  await settle()
  assert.equal(text(view.byId('tenant-error-alfa').children), FAILED)
  assert.ok(view.byId('tenant-suspend-yes-alfa'), 'the question stays')
  assert.equal(view.log.reloads, 0)
})

eachBad('restore a restaurant: it says it failed', WITH_DATA, async (answer) => {
  const view = await tenantsPanel(panel({ deleted: [tenant] }), { restoreTenantFn: answer })
  view.click('tenant-restore-alfa')
  await settle()
  assert.ok(view.byId('tenant-restore-error-alfa'))
  assert.equal(view.log.reloads, 0)
})

// The real dialog over the delete of each list: it stays with the typed name.
async function refusedDelete(onConfirm: (typed: string) => Promise<any>) {
  let done = 0
  const dialog = await mount('src/components/platform/delete-dialog.tsx', 'DeleteDialog', { title: '', body: '', confirmLabel: '', nameLabel: 'Nombre', onConfirm, onClose: () => done++, onDone: () => done++ }, {})
  all(dialog.view.current, (e) => e.type === 'input')[0].props.onChange(event('Alfa'))
  await dialog.submit()
  assert.equal(done, 0)
  assert.ok(dialog.says().includes(FAILED))
  assert.equal(all(dialog.view.current, (e) => e.type === 'input')[0].props.value, 'Alfa')
}

eachBad('delete a restaurant: the dialog stays with the typed name', WITH_DATA, async (answer) => {
  const view = await tenantsPanel(panel({ tenants: [tenant] }), { deleteTenantFn: answer })
  view.click('tenant-delete-alfa')
  await refusedDelete(view.prop('onConfirm').onConfirm)
})

const user = { id: 1, email: 'host@example.com', role: 'host', active: true, deletedAt: 0 }
const usersPanel = (props: object, server: Record<string, unknown>) => mount('src/components/platform/users-panel.tsx', 'UsersPanel', { tenant, users: [], deletedUsers: [], ...props }, server)

eachBad('new user: the form stays filled and says it failed', WITH_DATA, async (answer) => {
  const view = await usersPanel({}, { createTenantUser: answer })
  cleared.times = 0
  await all(view.view.current, (e) => e.type === 'form')[0].props.onSubmit(submitted({ email: user.email }))
  assert.equal(cleared.times, 0, 'the typed values stay')
  assert.equal(text(view.byId('user-form-error').children), FAILED)
  assert.equal(view.log.reloads, 0)
})

// A new password's stored answer is a bare yes.
eachBad('user password: the form stays and says it failed', NOTHING, async (answer) => {
  const view = await usersPanel({ users: [user] }, { resetTenantUserPassword: answer })
  view.click('user-reset-host@example.com')
  await view.byId('user-reset-form-host@example.com').onSubmit(sent({ password: credentials.password }))
  assert.ok(view.byId('user-reset-form-host@example.com'))
  assert.equal(text(view.byId('user-error-host@example.com').children), FAILED)
})

eachBad('user role, state and delete: the row says it failed', WITH_DATA, async (answer) => {
  const view = await usersPanel({ users: [user] }, { setTenantUserRole: answer, setTenantUserActive: answer, deleteTenantUser: answer })
  for (const change of [() => view.byId('user-role-host@example.com').onChange(event('admin')), () => view.click('user-toggle-host@example.com')]) {
    change()
    await settle()
    assert.equal(text(view.byId('user-error-host@example.com').children), FAILED)
    assert.equal(view.log.reloads, 0)
  }
  view.click('user-delete-host@example.com')
  await refusedDelete(view.prop('onConfirm').onConfirm)
})

eachBad('restore a user: it says it failed', WITH_DATA, async (answer) => {
  const view = await usersPanel({ deletedUsers: [user] }, { restoreTenantUser: answer })
  view.click('user-restore-host@example.com')
  await settle()
  assert.ok(view.byId('user-restore-error-host@example.com'))
  assert.equal(view.log.reloads, 0)
})

eachBad('demo data: the dialog stays with what was typed and says it failed', WITH_DATA, async (answer) => {
  let done = 0
  const dialog = await mount('src/components/platform/demo-dialog.tsx', 'DemoDialog', { onClose: () => done++, onLoaded: () => done++, onList: () => done++ }, { createDemoDataFn: answer, getTenants: silent })
  dialog.type('adminEmail', credentials.email)
  await dialog.submit()
  assert.equal(done, 0)
  assert.equal(text(dialog.byId('demo-error').children), FAILED)
  assert.equal(dialog.named('adminEmail').value, credentials.email)
})

// Survey link

eachBad('survey link: the dialog says it failed, and stands the failed reading that follows', WITH_DATA, async (answer) => {
  let reads = 0
  const none = { ok: true, link: { state: 'none' }, timezone: 'UTC', publicAddress: { available: false } }
  const dialog = await mount('src/components/surveys/survey-dialog.tsx', 'SurveyDialog', { booking, onClose: () => {} }, {
    getSurveyLink: async () => (reads++ ? answer() : none), // what answers the create answers the reading after it
    createSurveyLink: answer,
  })
  await settle()
  dialog.click('survey-create')
  await settle()
  assert.equal(text(dialog.byId('survey-error').children), FAILED)
  assert.ok(dialog.byId('survey-retry'))
})

eachBad('public survey: it keeps the form and says the answer was not sent', NOTHING, async (answer) => {
  const page = await mount('src/components/surveys/survey-page.tsx', 'SurveyPage', { answer: { state: 'open', name: 'Alfa' }, token: 't', slug: 'alfa' }, { submitPublicSurvey: answer })
  await page.submit({ food: '5', service: '4', ambience: '3', experience: '5', comment: 'bien' })
  assert.equal(text(page.byId('survey-send-error').children), es('survey.public.failed'))
  assert.ok(!page.says().includes(es('survey.public.thanks')))
})

// The server's own answer, in the shape each server function returns it, is still taken as saved: a name the form asks for that
// the server does not send would make every save look failed.

const yes = (data: object = {}) => async () => ({ ok: true, ...data })
const shown = (form: Awaited<ReturnType<typeof mount>>, id: string) => text(all(form.view.current, (e) => e.props['data-testid'] === id))
const has = (form: Awaited<ReturnType<typeof mount>>, id: string) => all(form.view.current, (e) => e.props['data-testid'] === id).length > 0
// A submit of a form that may be cleared once it is saved.
const cleared = { times: 0 }
const submitted = (values: Record<string, string>) => ({ preventDefault() {}, currentTarget: { ...values, reset: () => void cleared.times++, querySelector: () => null } })

test('a saved customer closes the form, new or edited', async () => {
  for (const editing of [undefined, { id: 1, name: 'Ana', countryCode: '+57', phone: '3001234567', email: null, birthday: null, notes: null, vip: false, tags: [] }]) {
    let done = 0
    const form = await mount('src/components/customers/customer-form.tsx', 'CustomerForm', { editing, allTags: [], onClose: () => done++, onSaved: () => done++ }, { createCustomer: yes({ customer: { id: 1 } }), updateCustomer: yes({ customer: { id: 1 } }) })
    form.type('name', 'Ana Maria')
    form.type('phone', '3001234567')
    await form.submit()
    assert.equal(done, 2)
  }
})

test('a saved reservation closes the form, new or edited', async () => {
  for (const editing of [undefined, booking]) {
    let done = 0
    const saved = yes({ reservation: booking })
    const form = await mount('src/components/reservations/reservation-form.tsx', 'ReservationForm', { plan, initial: { date: '2999-01-01' }, editing, today: '2026-01-01', onClose: () => done++, onCreated: () => done++ }, { createReservation: saved, updateReservation: saved, searchCustomers: async () => [] })
    if (!editing) for (const [name, value] of [['name', 'Ana'], ['phone', '3001234567'], ['time', '20:00'], ['tableId', 'T1']]) form.type(name, value)
    await form.submit()
    assert.equal(done, 2)
  }
})

test('a saved booking action leaves no error on the row', async () => {
  for (const [action, server, row, data] of [
    ['seat', 'seatReservation', booking, { reservation: seated }],
    ['cancel', 'cancelReservation', booking, { reservation: booking }],
    ['release', 'releaseTable', seated, { released: true }],
    ['undo', 'undoBooking', seated, { action: 'walkin' }],
  ] as const) {
    let taken = 0
    const hook = await mount('src/components/reservations/use-booking-actions.ts', 'useBookingActions', { upsert: () => taken++, refresh: async () => void taken++ }, { [server]: yes(data) })
    await hook.view.current[action](row)
    assert.ok(!hook.view.current.errors[row.id], action)
    assert.equal(taken, 1, action)
  }
})

test('a saved tag is taken: created from a customer, then created, renamed and deleted in the manager', async () => {
  let created = 0
  const picker = await mount('src/components/customers/tag-picker.tsx', 'TagPicker', { all: [], selected: [], onChange: () => {}, onCreated: () => created++ }, { createTag: yes({ tag: { id: 9, name: 'Terraza' } }) })
  picker.type('tag-new-input', 'Terraza')
  picker.click('tag-create')
  await settle()
  assert.equal(created, 1)
  assert.equal(picker.named('tag-new-input').value, '')

  let reloads = 0
  const tag = yes({ tag: { id: 1, name: 'Salon' } })
  const manager = await mount('src/components/customers/tag-manager.tsx', 'TagManager', { tags: [{ id: 1, name: 'Sala', customers: 0 }, { id: 2, name: 'Bar', customers: 0 }], onClose: () => {}, onChanged: () => void reloads++ }, { createTag: tag, renameTag: tag, deleteTag: yes({ removed: 0 }) })
  manager.type('manager-new-input', 'Terraza')
  await manager.submit()
  await settle()
  assert.equal(manager.named('manager-new-input').value, '')
  manager.click('manager-rename-1')
  manager.type('manager-rename-input', 'Salon')
  await all(manager.view.current, (e) => e.type === 'form')[1].props.onSubmit(sent())
  await settle()
  assert.ok(!has(manager, 'manager-rename-input'))
  manager.click('manager-delete-2')
  manager.click('manager-confirm-yes-2')
  await settle()
  assert.ok(!has(manager, 'manager-confirm-yes-2'))
  assert.equal(shown(manager, 'manager-error'), '')
  assert.equal(reloads, 3)
})

test('the customers screen takes a removal from the blacklist and new tags as saved', async () => {
  const data = { view: 'customers', list: { items: [], total: 0 }, summary: {}, detail: { customer: { id: 1, blocked: true }, history: [] }, tags: [] }
  const route = await mount('src/routes/_app.customers.tsx', 'Route', undefined, {
    createFileRoute: () => (options: object) => ({ ...options, fullPath: '/customers', useLoaderData: () => data, useSearch: () => ({}) }),
    setCustomerBlocked: yes({ customer: { id: 1 } }),
    setCustomerTags: yes({ tags: [] }),
  })
  await route.prop('onBlock').onBlock({ id: 1, blocked: true })
  assert.equal(shown(route, 'customers-notice'), '')
  assert.equal(await route.prop('onTags').onTags({ id: 1 }, []), null)
  assert.equal(route.log.reloads, 2)
})

test('an unblocked table is taken from the answer', async (t) => {
  const block = { id: 1, reason: null, since: 0, endsAt: null }
  const d = await detail(t, { ...table('1S', 4), blocks: [block], block } as never)
  d.byId('unblock').props.onClick()
  await d.settle('unblockTable', { ok: true, unblocked: 1, blocks: [] })
  assert.equal(d.byId('unblock'), undefined)
  assert.deepEqual(d.alerts(), [])
  d.view.unmount()
})

test('a saved restaurant is taken: created, edited, suspended, restored and deleted', async () => {
  const saved = yes({ tenant })
  const view = await tenantsPanel(panel({ tenants: [tenant] }), { createTenantFn: saved, updateTenantFn: saved, setTenantStatusFn: saved, deleteTenantFn: saved })
  cleared.times = 0
  view.click('tenant-new')
  await view.byId('tenant-form').onSubmit(submitted({ name: 'Alfa' }))
  assert.equal(cleared.times, 1)
  assert.ok(!has(view, 'tenant-form'))
  view.click('tenant-edit-alfa')
  await view.byId('tenant-edit-form-alfa').onSubmit(sent({ name: 'Beta', timezone: 'UTC' }))
  assert.ok(!has(view, 'tenant-edit-form-alfa'))
  view.click('tenant-suspend-alfa')
  view.click('tenant-suspend-yes-alfa')
  await settle()
  assert.ok(!has(view, 'tenant-suspend-yes-alfa'))
  assert.equal(shown(view, 'tenant-error-alfa'), '')
  assert.equal(view.log.reloads, 3)
  view.click('tenant-delete-alfa')
  assert.deepEqual(await view.prop('onConfirm').onConfirm('Alfa'), { ok: true, tenant })

  const gone = await tenantsPanel(panel({ deleted: [tenant] }), { restoreTenantFn: saved })
  gone.click('tenant-restore-alfa')
  await settle()
  assert.ok(!has(gone, 'tenant-restore-error-alfa'))
  assert.equal(gone.log.reloads, 1)
})

test('a saved user is taken: created, changed, given a password, restored and deleted', async () => {
  const saved = yes({ user })
  const view = await usersPanel({ users: [user] }, { createTenantUser: saved, setTenantUserRole: saved, setTenantUserActive: saved, deleteTenantUser: saved, resetTenantUserPassword: yes() })
  cleared.times = 0
  await all(view.view.current, (e) => e.type === 'form')[0].props.onSubmit(submitted({ email: user.email }))
  assert.equal(cleared.times, 1)
  assert.equal(shown(view, 'user-form-error'), '')
  view.byId('user-role-host@example.com').onChange(event('admin'))
  await settle()
  view.click('user-toggle-host@example.com')
  await settle()
  view.click('user-reset-host@example.com')
  await view.byId('user-reset-form-host@example.com').onSubmit(sent({ password: credentials.password }))
  assert.ok(!has(view, 'user-reset-form-host@example.com'))
  assert.equal(shown(view, 'user-error-host@example.com'), '')
  assert.equal(view.log.reloads, 4)
  view.click('user-delete-host@example.com')
  assert.deepEqual(await view.prop('onConfirm').onConfirm(''), { ok: true, user })

  const gone = await usersPanel({ deletedUsers: [user] }, { restoreTenantUser: saved })
  gone.click('user-restore-host@example.com')
  await settle()
  assert.ok(!has(gone, 'user-restore-error-host@example.com'))
  assert.equal(gone.log.reloads, 1)
})

// A yes that lacks the link's path is not a link to copy.
test('survey link: a yes without the link is a failed save', async () => {
  const none = { ok: true, link: { state: 'none' }, timezone: 'UTC', publicAddress: { available: false } }
  const dialog = await mount('src/components/surveys/survey-dialog.tsx', 'SurveyDialog', { booking, onClose: () => {} }, { getSurveyLink: async () => none, createSurveyLink: yes({ publicAddress: { available: false } }) })
  await settle()
  g.window = { location: { origin: 'http://127.0.0.1' } } // what a link taken as good is built on
  dialog.click('survey-create')
  await settle()
  delete g.window
  assert.equal(shown(dialog, 'survey-error'), FAILED)
})

test('survey card: a refusal without a reason is not confirmed, rather than an empty line', async () => {
  const { document } = g // the card's harness puts its own in place
  const c = await card({ notes: [{ id: 8, text: 'nota', author: 'ana@example.com', createdAt: 0 }] }, () => ({ ok: false }))
  await c.press('note-delete-8')
  await c.press('note-delete-confirm-8')
  g.document = document
  assert.equal(text(find(c.view.current, (e) => e.props['data-testid'] === 'survey-card-error')!), es('surveys.unconfirmed'))
})

// After a save without an answer, a server that does answer is asked for the page again: the change may have been stored.
const gateway = NOTHING[2][1]

for (const [file, name, remove, removeId] of [
  ['rotation-rules-editor', 'RotationRulesEditor', 'deleteRotationRule', 'rotation-delete-7'],
  ['zone-hours-editor', 'ZoneHoursEditor', 'deleteZoneHours', 'zone-hours-delete-7'],
] as const) {
  test(`${name}: a delete without an answer reads the list again from a server that answers`, async () => {
    const form = await mount(config(file), name, listed, { [remove]: gateway, getMe: async () => ({ id: 1 }) })
    await form.click(removeId)
    await settle()
    assert.equal(form.log.reloads, 1)
  })
}

test('tag manager and the customers screen read again from a server that answers', async () => {
  let reloads = 0
  const getMe = async () => ({ id: 1 })
  const manager = await mount('src/components/customers/tag-manager.tsx', 'TagManager', { tags: [], onClose: () => {}, onChanged: () => void reloads++ }, { createTag: gateway, getMe })
  manager.type('manager-new-input', 'Terraza')
  await manager.submit()
  await settle()
  assert.equal(reloads, 1)

  const data = { view: 'customers', list: { items: [], total: 0 }, summary: {}, detail: { customer: { id: 1, blocked: true }, history: [] }, tags: [] }
  const route = await mount('src/routes/_app.customers.tsx', 'Route', undefined, {
    createFileRoute: () => (options: object) => ({ ...options, fullPath: '/customers', useLoaderData: () => data, useSearch: () => ({}) }),
    setCustomerBlocked: gateway,
    setCustomerTags: gateway,
    getMe,
  })
  await route.prop('onBlock').onBlock({ id: 1, blocked: true })
  await route.prop('onTags').onTags({ id: 1 }, [2])
  assert.equal(route.log.reloads, 2)
})

test('the platform lists are read again only from a server that answers', async () => {
  // A page or a proxy's JSON in the server's place is not an answer either.
  for (const [me, reads] of [[async () => ({ id: 1 }), 1], [NOTHING[0][1], 0], [async () => undefined, 0]] as const) {
    const restaurant = await tenantsPanel(panel({ deleted: [tenant] }), { restoreTenantFn: gateway, getPlatformMe: me })
    restaurant.click('tenant-restore-alfa')
    await settle()
    assert.equal(restaurant.log.reloads, reads)

    const restored = await usersPanel({ deletedUsers: [user] }, { restoreTenantUser: gateway, getPlatformMe: me })
    restored.click('user-restore-host@example.com')
    await settle()
    assert.equal(restored.log.reloads, reads)

    let done = 0
    const dialog = await mount('src/components/platform/delete-dialog.tsx', 'DeleteDialog', { title: '', body: '', confirmLabel: '', onConfirm: gateway, onClose: () => {}, onDone: () => done++ }, { getPlatformMe: me })
    await dialog.submit()
    await settle()
    assert.equal(done, reads)
  }
})
