import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, i18n, load, reactFakes, render, text, type Element } from './load-component.ts'
import { msg } from '../src/i18n/core.ts'
import { eventsSearchSchema } from '../src/lib/route-search.ts'
import { getCalendarEvents } from '../src/server/calendar-events.ts'
import { freshDb, tenantDb } from './helpers.ts'
import './api-harness.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { setTimeout as sleep } from 'node:timers/promises'

// The events screen at work: the route (URL, states, reload after saving), the create/edit form, the calendar buttons and the
// loading text, on the real components.

const TODAY = '2026-10-19'
const event = { id: 7, name: 'Cena', date: '2026-10-25', start: '19:00', end: '21:00', capacity: 40, price: '$5.000', description: 'a\n<b>b</b>', active: true, version: 3 }
const settle = () => new Promise<void>((done) => setImmediate(done))
const wait = () => sleep(20)
const byId = (tree: unknown, id: string) => all(tree, (e) => e.props['data-testid'] === id)[0]
const button = (tree: unknown, label: string) => all(tree, (e) => e.type === 'button' && text(e) === label)[0]

const fakeDocument = (t: TestContext) => {
  const keys: ((e: object) => void)[] = []
  const document = { activeElement: null as unknown, body: {}, addEventListener: (_: string, fn: (e: object) => void) => keys.push(fn), removeEventListener() {} }
  Object.assign(globalThis, { document })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  // Every listener gets the key, in the order added, as the document does.
  const key = (key: string, more: object = {}) => {
    const event = { key, preventDefault() {}, ...more }
    keys.forEach((fn) => fn(event))
  }
  return { key, at: document }
}

// --- The route ---

type Search = Record<string, unknown>
const calendar = (patch: object = {}) => ({ today: TODAY, date: TODAY, counts: {}, events: [], hidden: 0, results: null, upcoming: [], ...patch })

async function mountPage(t: TestContext, { search = {} as Search, data = {}, answers = true, requested = undefined as Search | undefined } = {}) {
  fakeDocument(t)
  let react = reactFakes()
  // Through the current instance, so that the same module can be mounted again, as on coming back to the screen.
  const hooks = Object.fromEntries(Object.keys(react.fakes).map((name) => [name, (...args: unknown[]) => (react.fakes as any)[name](...args)]))
  const calls = { navigate: [] as any[], invalidate: 0, guard: '', sent: [] as unknown[] }
  const server = { answers: answers as boolean | Promise<boolean> }
  const components = Object.fromEntries(['MonthCalendar', 'EventList', 'Upcoming', 'EventForm', 'Pagination', 'PageLoading'].map((n) => [n, Object.defineProperty(() => null, 'name', { value: n })]))
  let loaderData = { ...calendar(data), key: JSON.stringify(search) }
  // The URL the controls follow; `data` is what was loaded for `search`.
  const location = { pathname: '/events', search: requested ?? search, href: '/events' }
  // A navigation made elsewhere: the location changes before the screen does.
  const watchers = new Set<(e: object) => void>()
  const goTo = (pathname: string, search: Search = {}) => {
    Object.assign(location, { pathname, search, href: Object.keys(search).length ? `${pathname}?${JSON.stringify(search)}` : pathname })
    watchers.forEach((fn) => fn({ toLocation: location }))
  }
  const subscribe = (_: string, fn: (e: object) => void) => (watchers.add(fn), () => void watchers.delete(fn))
  const { Route } = await load<any>('src/routes/_app.events.tsx', ['Route'], {
    ...hooks,
    ...components,
    StaleNotice: (await load<any>('src/components/stale-notice.tsx', ['StaleNotice'], { useT: i18n('es') })).StaleNotice,
    useT: i18n('es'),
    createFileRoute: () => (options: object) => ({ options, fullPath: '/events', useLoaderData: () => loaderData }),
    useNavigate: () => (to: unknown) => void calls.navigate.push(to),
    useRouter: () => ({ state: { location }, subscribe, invalidate: async () => void calls.invalidate++ }),
    useRouterState: ({ select }: any) => select({ location }),
    guard: (capability: string) => (calls.guard = capability),
    serverAnswers: async () => server.answers,
    getCalendarEvents: async ({ data }: { data: unknown }) => (calls.sent.push(data), calendar()),
  })
  const open = () => react.mount<any>(() => expand(Route.options.component()))
  let view = open()
  const one = (name: string): Element => all(view.current, (e) => e.type === components[name])[0]
  // The screen was unmounted by another one and is mounted again.
  const back = () => (view.unmount(), (react = reactFakes()), (view = open()), view)
  // The criteria the last navigation asks for, without the keys it leaves out of the URL.
  const last = () => {
    const to = calls.navigate.at(-1).search
    return JSON.parse(JSON.stringify(typeof to === 'function' ? to(location.search) : to))
  }
  // A reload made elsewhere: the route has new data.
  const reloaded = () => ((loaderData = { ...loaderData }), view.rerender())
  return { Route, get view() { return view }, calls, server, components, one, last, goTo, reloaded, back }
}

test('the route: administrators only, the shared load error, and a load per criteria from the URL', async (t) => {
  const { Route, calls, components } = await mountPage(t)
  const { options } = Route
  assert.equal(calls.guard, 'extras')
  assert.equal(options.errorComponent, undefined) // the router's default: the shared LoadError
  assert.equal(options.pendingComponent, components.PageLoading)
  assert.deepEqual([options.shouldReload, options.gcTime], [true, 0])
  const deps = options.loaderDeps({ search: { q: 'cena', status: 'nope', page: 2, other: 1 } })
  const loaded = await options.loader({ deps })
  assert.deepEqual(JSON.parse(JSON.stringify(calls.sent[0])), { q: 'cena', page: 2 })
  assert.equal(loaded.key, '{"q":"cena","page":2}')
})

test('a change made while a load is running gets its own load, and the screen stays up meanwhile', async (t) => {
  const { Route, calls } = await mountPage(t)
  // The route's own options on a real router, with answers that wait. The client router reads `self`, which Node does not have.
  Object.assign(globalThis, { self: globalThis })
  t.after(() => delete (globalThis as { self?: unknown }).self)
  const answers: (() => void)[] = []
  const sent: string[] = []
  const { loaderDeps, shouldReload, gcTime } = Route.options
  assert.equal(Route.options.pendingMs, Infinity) // set by the mounted screen
  const loader = async ({ deps }: { deps: { q?: string } }) => {
    sent.push(deps.q ?? '')
    await new Promise<void>((done) => answers.push(done))
    return deps.q ?? ''
  }
  const root = createRootRoute()
  const events = createRoute({ getParentRoute: () => root, path: '/events', validateSearch: eventsSearchSchema, loaderDeps, shouldReload, gcTime, loader, pendingComponent: () => null, pendingMs: 1 })
  const router = createRouter({ routeTree: root.addChildren([events]), history: createMemoryHistory({ initialEntries: ['/events'] }), isServer: false, origin: 'http://localhost' })
  const shown = () => router.state.matches.at(-1)!
  const first = router.load()
  await wait()
  answers.shift()!()
  await first

  events.options.pendingMs = Route.options.pendingMs
  void router.navigate({ to: '/events', search: { q: 'ci' } })
  await wait()
  void router.navigate({ to: '/events', search: { q: 'cine' } })
  await wait()
  assert.deepEqual(sent, ['', 'ci', 'cine'])
  assert.deepEqual([shown().status, shown().loaderData], ['success', '']) // no pending screen
  answers[1]()
  await wait()
  answers[0]() // the earlier answer arrives last
  await wait()
  assert.deepEqual([shown().status, shown().loaderData], ['success', 'cine'])
  assert.equal(calls.guard, 'extras')
})

test('leaving the screen gives the pending text back to the next arrival', async (t) => {
  const page = await mountPage(t)
  assert.equal(page.Route.options.pendingMs, Infinity)
  page.view.unmount()
  assert.equal(page.Route.options.pendingMs, undefined)
})

test('the controls follow the URL while the data is still the earlier one', async (t) => {
  const page = await mountPage(t, { requested: { date: '2026-11-02', status: 'inactive' } })
  assert.equal(page.one('MonthCalendar').props.selected, '2026-11-02')
  assert.equal(byId(page.view.current, 'event-status').props.value, 'inactive')
})

test('picking a day drops the text still waiting to be sent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = await mountPage(t)
  byId(page.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  page.one('MonthCalendar').props.onPick('2026-10-25')
  t.mock.timers.tick(300)
  assert.equal(page.calls.navigate.length, 1)
  assert.equal(byId(page.view.current, 'event-q').props.value, '')
})

test('picking a day clears the search and keeps the filter; "Próximos" clears the filter too', async (t) => {
  const page = await mountPage(t, { search: { q: 'cena', page: 2, status: 'inactive' } })
  page.one('MonthCalendar').props.onPick('2026-10-25')
  assert.deepEqual(page.last(), { date: '2026-10-25', status: 'inactive' })
  page.one('MonthCalendar').props.onPick() // "Hoy": the default day is not written
  assert.deepEqual(page.last(), { status: 'inactive' })
  page.one('Upcoming').props.onPick('2026-10-25')
  assert.deepEqual(page.last(), { date: '2026-10-25' })
})

test('a day picked or saved after midnight is the one shown, not the new today; "Hoy" is the new today', async (t) => {
  const db = freshDb()
  // The screen was loaded on TODAY; the server is already on the next day when the navigation reaches it.
  const shown = (page: Awaited<ReturnType<typeof mountPage>>) => getCalendarEvents(db, eventsSearchSchema.parse(page.last()), '2026-10-20', '00:05').date
  const page = await mountPage(t, { search: { date: '2026-10-25' }, data: { date: '2026-10-25' } })
  page.one('MonthCalendar').props.onPick(TODAY)
  assert.equal(shown(page), TODAY)
  page.one('Upcoming').props.onPick(TODAY)
  assert.equal(shown(page), TODAY)
  page.one('MonthCalendar').props.onPick()
  assert.equal(shown(page), '2026-10-20')
  // Both month arrows back to the current month: its today is the new one.
  for (const [date, label] of [['2026-11-02', 'Mes anterior'], ['2026-09-02', 'Mes siguiente']]) {
    const away = await mountPage(t, { search: { date }, data: { date } })
    const calendar = await render('src/components/events/month-calendar.tsx', 'MonthCalendar', away.one('MonthCalendar').props, { useT: i18n('es'), msg })
    all(calendar, (e) => e.props['aria-label'] === label)[0].props.onClick()
    assert.equal(shown(away), '2026-10-20', label)
  }

  const edited = await mountPage(t, { data: { events: [{ ...event, date: TODAY }] } })
  edited.one('EventList').props.onEdit({ ...event, date: TODAY }, {})
  edited.one('EventForm').props.onSaved({ ...event, date: TODAY })
  await settle()
  assert.equal(shown(edited), TODAY)
})

test('leaving for another screen keeps the day and the filter until it opens', async (t) => {
  const page = await mountPage(t, { search: { date: '2026-11-02', status: 'inactive' }, data: { date: '2026-11-02' } })
  page.goTo('/customers', { q: 'ana', status: 'active' })
  byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} }) // renders again
  assert.equal(page.one('MonthCalendar').props.selected, '2026-11-02')
  assert.equal(byId(page.view.current, 'event-status').props.value, 'inactive')
  assert.equal(byId(page.view.current, 'event-q').props.value, '')
})

test('a day picked, or a screen left, while the save is reloading is not undone', async (t) => {
  for (const [path, search] of [['/events', { date: '2026-11-02' }], ['/customers', {}]] as const) {
    const page = await mountPage(t)
    let answer!: (up: boolean) => void
    page.server.answers = new Promise((done) => (answer = done))
    byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
    page.one('EventForm').props.onSaved(event)
    page.goTo(path, search)
    answer(true)
    await settle()
    assert.deepEqual([page.calls.navigate.length, page.calls.invalidate], [0, 0], path)
  }
})

test('coming back while a save sent before leaving is still running shows loading and locks "Editar" until it ends', async (t) => {
  const page = await mountPage(t, { data: { events: [event] } })
  const state = () => [all(page.view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0].props['aria-busy'], page.one('EventList').props.locked]
  let end!: () => void
  const saving = new Promise<void>((done) => (end = done))
  page.one('EventList').props.onEdit(event, {})
  const form = page.one('EventForm').props
  form.onSend()
  form.onClose(saving)
  void saving.then(form.onStale)
  page.goTo('/customers')
  page.goTo('/events')
  page.back()
  assert.deepEqual(state(), [true, true])
  end()
  await settle()
  page.reloaded()
  assert.deepEqual([state(), page.calls.invalidate], [[false, false], 1])
})

test('another day asked for while the save is on its way is not leaving: the screen still moves to the saved day', async (t) => {
  const page = await mountPage(t)
  byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
  const form = page.one('EventForm').props
  form.onSend()
  page.goTo('/events', { date: '2026-11-02' })
  form.onSaved(event)
  await settle()
  assert.deepEqual(page.last(), { date: event.date })
})

test('a screen left while the event is being saved, or before the list is asked again, is not brought back', async (t) => {
  for (const editing of [undefined, event]) {
    const page = await mountPage(t, { data: { events: [event] } })
    if (editing) page.one('EventList').props.onEdit(editing, {})
    else byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
    const form = page.one('EventForm').props
    page.goTo('/customers') // while the save is on its way
    form.onSaved({ ...event, date: '2026-11-02' })
    form.onStale()
    await settle()
    assert.deepEqual([page.calls.navigate.length, page.calls.invalidate], [0, 0])
  }
})

test('a search typed just before leaving is dropped; one typed before another change of the screen is sent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const left = await mountPage(t)
  byId(left.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  left.goTo('/customers')
  t.mock.timers.tick(300)
  assert.equal(left.calls.navigate.length, 0)
  const stayed = await mountPage(t)
  byId(stayed.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  stayed.goTo('/events', { status: 'active' })
  t.mock.timers.tick(300)
  assert.deepEqual(stayed.last(), { status: 'active', q: 'gala' })
})

test('after a save the list is marked as loading until the new data is there, or the reload fails', async (t) => {
  for (const up of [true, false]) {
    const page = await mountPage(t, { data: { events: [event] } })
    let answer!: (up: boolean) => void
    page.server.answers = new Promise((done) => (answer = done))
    const busy = () => all(page.view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0].props['aria-busy']
    page.one('EventList').props.onEdit(event, {})
    page.one('EventForm').props.onSaved(event)
    assert.equal(busy(), true)
    answer(up)
    await settle()
    assert.equal(busy(), up) // the router's own load goes on after `invalidate()` resolves
    if (up) page.reloaded()
    assert.equal(busy(), false)
  }
})

test('a new filter or search text returns to page 1', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = await mountPage(t, { search: { q: 'cena', page: 2 } })
  byId(page.view.current, 'event-status').props.onChange({ target: { value: 'active' } })
  assert.deepEqual(page.last(), { q: 'cena', status: 'active' })
  byId(page.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  t.mock.timers.tick(300)
  assert.deepEqual(page.last(), { q: 'gala' })
})

test('the three empty states and their way out', async (t) => {
  const state = async (opts: Parameters<typeof mountPage>[1]) => {
    const page = await mountPage(t, opts)
    const empty = byId(page.view.current, 'events-empty')
    return { page, message: text(all(empty, (e) => e.type === 'p')), action: all(empty, (e) => e.type === 'button')[0] }
  }
  const day = await state({})
  assert.equal(day.message, 'No tienes eventos creados para esta fecha')
  assert.equal(text(day.action), 'Crear evento')

  const filtered = await state({ search: { date: '2026-10-25', status: 'active' }, data: { date: '2026-10-25', hidden: 2 } })
  assert.equal(filtered.message, 'No hay eventos con este filtro')
  filtered.action.props.onClick({})
  assert.deepEqual(filtered.page.last(), { date: '2026-10-25' })

  const none = { items: [], total: 0, page: 1, pages: 1, pageSize: 25 }
  const searched = await state({ search: { q: 'zzz', status: 'active' }, data: { results: none } })
  assert.equal(searched.message, 'No se encontraron eventos')
  searched.action.props.onClick({})
  assert.deepEqual(searched.page.last(), {})
})

test('search results replace the day list, with their date and pages', async (t) => {
  const results = { items: [event], total: 30, page: 1, pages: 2, pageSize: 25 }
  const page = await mountPage(t, { search: { q: 'cena' }, data: { results } })
  assert.equal(page.one('EventList').props.withDate, true)
  assert.equal(all(page.view.current, (e) => e.type === 'h2').length, 0)
  page.one('Pagination').props.onPage(2)
  assert.deepEqual(page.last(), { q: 'cena', page: 2 })
})

test('while the answer is on its way the list is marked as loading', async (t) => {
  const busy = async (requested?: Search) => {
    const page = await mountPage(t, { requested })
    const section = all(page.view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0]
    return [section.props['aria-busy'], text(all(section, (e) => e.props.role === 'status'))]
  }
  assert.deepEqual(await busy(), [false, ''])
  assert.deepEqual(await busy({ date: '2026-11-01' }), [true, 'Cargando…'])
})

test('a new event starts on the selected day, or today when that day is past', async (t) => {
  for (const [date, proposed] of [['2026-10-25', '2026-10-25'], ['2026-10-01', TODAY]]) {
    const page = await mountPage(t, { search: { date }, data: { date } })
    byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
    assert.equal(page.one('EventForm').props.date, proposed)
  }
})

test('what is shown after saving: a new event on its day; an edit keeps the filter, or reloads the search', async (t) => {
  const save = async (search: Search, editing?: object) => {
    const page = await mountPage(t, { search, data: { events: [event], results: search.q ? { items: [event], total: 1, page: 1, pages: 1, pageSize: 25 } : null } })
    if (editing) page.one('EventList').props.onEdit(editing, {})
    else byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
    page.one('EventForm').props.onSaved(event)
    await settle()
    return page
  }
  assert.deepEqual((await save({ status: 'inactive' })).last(), { date: event.date })
  assert.deepEqual((await save({ status: 'inactive' }, event)).last(), { date: event.date, status: 'inactive' })
  const searching = await save({ q: 'cena' }, event)
  assert.deepEqual([searching.calls.navigate.length, searching.calls.invalidate], [0, 1])
  // the URL already shows it: the data is loaded again anyway
  const same = await save({ date: event.date })
  assert.deepEqual([same.calls.navigate.length, same.calls.invalidate], [0, 1])
})

test('a reload that gets no answer keeps the screen with a notice until a retry works', async (t) => {
  const page = await mountPage(t, { answers: false })
  byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
  page.one('EventForm').props.onStale()
  await settle()
  const notice = byId(page.view.current, 'events-stale')
  assert.equal(notice.props.role, 'alert')
  assert.match(text(notice), /No se pudo actualizar la lista/)
  assert.equal(page.calls.invalidate, 0)
  button(notice, 'Reintentar').props.onClick() // still no answer
  await settle()
  assert.deepEqual([page.calls.invalidate, !!byId(page.view.current, 'events-stale')], [0, true])
  page.server.answers = true
  button(notice, 'Reintentar').props.onClick()
  await settle()
  assert.equal(page.calls.invalidate, 1)
  assert.equal(byId(page.view.current, 'events-stale'), undefined)
})

test('"Editar" opens the form with the clicked event', async (t) => {
  const page = await mountPage(t, { data: { events: [event] } })
  page.one('EventList').props.onEdit(event, {})
  assert.equal(page.one('EventForm').props.editing, event)
})

test('closing the form returns focus to its opener, or to "Crear evento" when the opener is gone', async (t) => {
  const page = await mountPage(t, { data: { events: [event] } })
  const focused: string[] = []
  byId(page.view.current, 'event-create').props.ref.current = { isConnected: true, focus: () => focused.push('create') }
  for (const isConnected of [true, false]) {
    page.one('EventList').props.onEdit(event, { isConnected, focus: () => focused.push('edit') })
    page.one('EventForm').props.onClose()
  }
  assert.deepEqual(focused, ['edit', 'create'])
})

// --- The form ---

async function mountForm(t: TestContext, { editing = undefined as object | undefined, reply = async (): Promise<any> => ({ ok: true, event }), onClose = undefined as ((saving?: unknown) => void) | undefined } = {}) {
  const document = fakeDocument(t)
  const react = reactFakes()
  const calls = { sent: [] as any[], closed: 0, saved: [] as unknown[], stale: 0, onSend: [] as number[] }
  const server = { reply }
  const send = async ({ data }: { data: unknown }) => (calls.sent.push(data), server.reply())
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], {
    ...fakes(),
    ...react.fakes,
    useT: () => ({ ...i18n('es')(), trFields: (f: any = {}) => Object.fromEntries(Object.entries(f).map(([k, m]: [string, any]) => [k, i18n('es')().tr(m)])) }),
    Field: () => null, // stays in the tree with its `error`
    createCalendarEvent: send,
    updateCalendarEvent: send,
  })
  const props = { editing, date: '2999-01-01', today: '2999-01-01', onClose: onClose ?? (() => calls.closed++), onSend: () => void calls.onSend.push(calls.sent.length), onSaved: (e: unknown) => calls.saved.push(e), onStale: () => calls.stale++ }
  const view = react.mount<any>(() => expand(EventForm(props)))
  const named = (name: string) => all(view.current, (e) => e.props.name === name)[0].props
  const type = (values: Record<string, string>) => Object.entries(values).forEach(([name, value]) => named(name).onChange({ target: { value } }))
  const fill = () => type({ name: 'Cena', start: '19:00', end: '21:00' })
  const errors = () => Object.fromEntries(all(view.current, (e) => !!e.props.field && !!e.props.error).map((e) => [e.props.field, e.props.error]))
  const submit = () => all(view.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  const alert = () => text(byId(view.current, 'event-form-error'))
  const save = () => byId(view.current, 'event-save').props
  const cancel = () => button(view.current, 'Cancelar').props.onClick()
  const scrim = () => all(view.current, (e) => !!e.props.onMouseDown)[0].props.onMouseDown({ target: 1, currentTarget: 1, preventDefault() {} })
  return { calls, server, view, named, type, fill, errors, submit, alert, save, cancel, scrim, key: document.key, document: document.at }
}

test('the form keeps the focus inside: the name first, the dialog when the focused control is lost, and Tab goes around', async (t) => {
  const form = await mountForm(t)
  const focused: string[] = []
  const element = (name: string) => ({
    focus() {
      focused.push(name)
      form.document.activeElement = this
    },
  })
  const items = [element('close'), element('save')]
  const inside = [...items]
  const dialog = { ...element('dialog'), contains: (e: unknown) => e === dialog || inside.includes(e as never), querySelectorAll: () => items }
  all(form.view.current, (e) => e.props.role === 'dialog')[0].props.ref.current = dialog
  const press = (from: unknown, shiftKey = false) => {
    form.document.activeElement = from
    form.key('Tab', { shiftKey })
  }
  press(items[1])
  press(items[0], true)
  press(dialog, true)
  press(items[0]) // in the middle: the browser's own Tab
  assert.deepEqual(focused.splice(0), ['close', 'save', 'save'])
  press({}) // from outside the dialog
  assert.deepEqual(focused.splice(0), ['dialog'])
  form.document.activeElement = form.document.body // the save button was disabled
  form.type({ name: 'x' })
  await new Promise((resolve) => setTimeout(resolve)) // the hook looks one tick later
  assert.deepEqual(focused, ['dialog'])
})

test('a new event starts empty and active; an edit starts with the stored values and sends id and version', async (t) => {
  const names = ['name', 'date', 'start', 'end', 'capacity', 'price', 'description'] as const
  const fresh = await mountForm(t)
  assert.deepEqual(names.map((n) => fresh.named(n).value), ['', '2999-01-01', '', '', '', '', ''])
  assert.equal(fresh.named('active').checked, true)

  const edit = await mountForm(t, { editing: { ...event, date: '2020-01-01', price: null, active: false } })
  assert.deepEqual(names.map((n) => edit.named(n).value), ['Cena', '2020-01-01', '19:00', '21:00', '40', '', 'a\n<b>b</b>'])
  assert.equal(edit.named('active').checked, false)
  await edit.submit() // a past date left as it was is not an error
  const { id, version, form } = edit.calls.sent[0]
  assert.deepEqual([id, version, form.date, form.active], [7, 3, '2020-01-01', false])
})

test('the "Activo" switch turns the event off and on, and saving sends what it shows', async (t) => {
  for (const active of [true, false]) {
    const form = await mountForm(t, { editing: { ...event, date: '2999-01-01', active } })
    const control = form.named('active')
    assert.deepEqual([control.type, control.role, control.checked], ['checkbox', 'switch', active])
    control.onChange({ target: { checked: !active } })
    assert.equal(form.named('active').checked, !active)
    await form.submit()
    assert.equal(form.calls.sent[0].form.active, !active)
  }
})

test('field errors wait for leaving the field or saving, and an invalid form sends nothing', async (t) => {
  const form = await mountForm(t)
  assert.deepEqual(form.errors(), {})
  form.named('name').onBlur()
  assert.deepEqual(form.errors(), { name: 'Escribe el nombre' })
  await form.submit()
  assert.deepEqual(Object.keys(form.errors()).sort(), ['end', 'name', 'start'])
  assert.equal(form.calls.sent.length, 0)
})

test('a field the server rejects shows there, and is not repeated above the buttons', async (t) => {
  const dup = msg('error.event.duplicate')
  const form = await mountForm(t, { reply: async () => ({ ok: false, error: dup, fields: { name: dup } }) })
  form.fill()
  await form.submit()
  assert.match(form.errors().name, /Ya existe/)
  assert.equal(byId(form.view.current, 'event-form-error'), undefined)
})

test('a successful save closes and reports the event, without a second reload', async (t) => {
  const form = await mountForm(t)
  form.fill()
  await form.submit()
  assert.deepEqual([form.calls.closed, form.calls.saved, form.calls.stale], [1, [event], 0])
})

test('the form tells the screen before each save leaves, and only when one does', async (t) => {
  const form = await mountForm(t, { reply: async () => Promise.reject(new Error('offline')) })
  await form.submit() // nothing filled: refused here, nothing sent
  assert.deepEqual(form.calls.onSend, [])
  form.fill()
  await form.submit()
  await form.submit()
  assert.deepEqual(form.calls.onSend, [0, 1]) // how many requests had left when it was told
})

test('a lost answer keeps the text; saving again sends the same key, and closing reloads', async (t) => {
  const form = await mountForm(t, { reply: async () => Promise.reject(new Error('offline')) })
  form.fill()
  await form.submit()
  assert.equal(form.alert(), 'No se pudo completar la operación. Intenta de nuevo.')
  assert.equal(form.named('name').value, 'Cena')
  assert.equal(form.calls.stale, 0) // nothing is reloaded while the form is open
  form.type({ name: 'Cena de gala' })
  await form.submit()
  assert.equal(form.calls.sent[1].requestKey, form.calls.sent[0].requestKey)
  form.cancel()
  assert.deepEqual([form.calls.closed, form.calls.stale], [1, 1])

  const other = await mountForm(t)
  other.fill()
  await other.submit()
  assert.ok(other.calls.sent[0].requestKey)
  assert.notEqual(other.calls.sent[0].requestKey, form.calls.sent[0].requestKey)
})

test('a refused save shows the server message, and closing reloads', async (t) => {
  const form = await mountForm(t, { editing: event, reply: async () => ({ ok: false, error: msg('error.event.conflict') }) })
  await form.submit()
  assert.match(form.alert(), /^Este evento cambió/)
  form.key('Escape')
  assert.deepEqual([form.calls.closed, form.calls.stale], [1, 1])
})

test('while saving: one request only; closing reloads when it ends', async (t) => {
  let answer!: (res: unknown) => void
  const form = await mountForm(t, { reply: () => new Promise((resolve) => (answer = resolve)) })
  form.fill()
  const first = form.submit()
  void form.submit() // Enter again
  assert.equal(form.calls.sent.length, 1)
  assert.equal(form.save().disabled, true)
  form.cancel()
  await settle()
  assert.equal(form.calls.stale, 0)
  answer({ ok: true, event })
  await first
  await settle()
  assert.deepEqual([form.calls.closed, form.calls.saved.length, form.calls.stale], [1, 0, 1])
})

test('a click outside closes only an untouched form, and closing without sending does not reload', async (t) => {
  const touched = await mountForm(t)
  touched.type({ name: 'x' })
  touched.scrim()
  assert.equal(touched.calls.closed, 0)
  const untouched = await mountForm(t)
  untouched.scrim()
  assert.deepEqual([untouched.calls.closed, untouched.calls.stale], [1, 0])
})

// --- Calendar, lists and load states ---

test('month buttons pick day 1, or no day (the server\'s today) in the current month; "Hoy" shows only away from today and names no day; days with events carry a dot', async () => {
  const picked: (string | undefined)[] = []
  const month = (selected: string) =>
    render('src/components/events/month-calendar.tsx', 'MonthCalendar', { selected, today: TODAY, counts: { '2026-11-02': 1 }, onPick: (d?: string) => picked.push(d) }, { useT: i18n('es'), msg })
  const arrow = (tree: unknown, label: string) => all(tree, (e) => e.props['aria-label'] === label)[0].props.onClick()
  const november = await month('2026-11-15')
  arrow(november, 'Mes anterior')
  arrow(november, 'Mes siguiente')
  button(november, 'Hoy').props.onClick()
  assert.deepEqual(picked, [undefined, '2026-12-01', undefined])
  assert.equal(button(await month(TODAY), 'Hoy'), undefined)
  const dot = (day: string) => all(byId(november, `day-${day}`), (e) => e.props['aria-hidden'] === 'true')[0].props.className
  assert.match(dot('2026-11-02'), /bg-primary/)
  assert.doesNotMatch(dot('2026-11-03'), /bg-primary/)
})

test('a day button of the calendar picks its own day', async () => {
  const picked: (string | undefined)[] = []
  const month = await render('src/components/events/month-calendar.tsx', 'MonthCalendar', { selected: '2026-10-25', today: TODAY, counts: {}, onPick: (d?: string) => picked.push(d) }, { useT: i18n('es'), msg })
  for (const day of ['2026-10-01', TODAY, '2026-10-31']) byId(month, `day-${day}`).props.onClick()
  assert.deepEqual(picked, ['2026-10-01', TODAY, '2026-10-31'])
})

test('"Editar" of a row opens its own event, from that button', async () => {
  const opened: unknown[][] = []
  const items = [event, { ...event, id: 8, name: 'Gala' }]
  const list = await render('src/components/events/event-list.tsx', 'EventList', { items, onEdit: (...args: unknown[]) => opened.push(args) }, { useT: i18n('es'), msg })
  const from = {}
  button(byId(list, 'event-8'), 'Editar').props.onClick({ currentTarget: from })
  assert.equal(opened.length, 1)
  assert.equal(opened[0][0], items[1])
  assert.equal(opened[0][1], from)
})

test('results carry their date; a description is plain text that keeps its line breaks', async () => {
  const list = async (withDate: boolean) => render('src/components/events/event-list.tsx', 'EventList', { items: [event], withDate, onEdit: () => {} }, { msg })
  assert.ok(text(await list(true)).includes(event.date))
  const day = await list(false)
  assert.ok(!text(day).includes(event.date))
  const description = all(day, (e) => e.type === 'p' && text(e) === event.description)[0]
  assert.match(description.props.className, /whitespace-pre-wrap/)
  assert.equal(all(day, (e) => 'dangerouslySetInnerHTML' in e.props).length, 0)
})

test('"Próximos" lists date, start and name, picks the day, and says when there is nothing', async () => {
  const picked: string[] = []
  const upcoming = (items: object[]) => render('src/components/events/event-list.tsx', 'Upcoming', { items, onPick: (d: string) => picked.push(d) }, { useT: i18n('es'), msg })
  const row = all(await upcoming([event]), (e) => e.type === 'button')[0]
  assert.equal(text(row), `${event.date}19:00Cena`)
  row.props.onClick()
  assert.deepEqual(picked, [event.date])
  assert.match(text(await upcoming([])), /No hay eventos próximos/)
})

test('arriving shows "Cargando…"', async () => {
  const loading = await render('src/components/page-loading.tsx', 'PageLoading', {}, { useT: i18n('es') })
  assert.deepEqual([loading.props.role, text(loading)], ['status', 'Cargando…'])
  assert.equal(loading.props.className, 'px-4 py-16 text-center text-sm text-muted')
})

test('the optional fields: what is typed is sent, and a wrong capacity shows on leaving the field', async (t) => {
  const form = await mountForm(t)
  form.fill()
  form.type({ capacity: '0' })
  form.named('capacity').onBlur()
  assert.deepEqual(Object.keys(form.errors()), ['capacity'])
  form.type({ capacity: '12', price: '$8.000', description: 'Con maridaje' })
  assert.deepEqual(form.errors(), {})
  await form.submit()
  const { capacity, price, description } = form.calls.sent[0]
  assert.deepEqual([capacity, price, description], ['12', '$8.000', 'Con maridaje'])
})

test('a price or a description that is too long shows its error on leaving the field', async (t) => {
  const form = await mountForm(t)
  form.type({ price: 'x'.repeat(61), description: 'x'.repeat(1001) })
  assert.deepEqual(form.errors(), {})
  form.named('price').onBlur()
  assert.deepEqual(Object.keys(form.errors()), ['price'])
  form.named('description').onBlur()
  assert.deepEqual(Object.keys(form.errors()), ['price', 'description'])
})

test('"Crear evento" of an empty day opens a new form on that day', async (t) => {
  const page = await mountPage(t, { search: { date: '2026-10-25' }, data: { date: '2026-10-25' } })
  all(byId(page.view.current, 'events-empty'), (e) => e.type === 'button')[0].props.onClick({ currentTarget: {} })
  const { editing, date } = page.one('EventForm').props
  assert.deepEqual([editing, date], [undefined, '2026-10-25'])
})

test('the X button closes the form, and reloads only after a save that failed', async (t) => {
  const close = (form: Awaited<ReturnType<typeof mountForm>>) => all(form.view.current, (e) => e.props['aria-label'] === 'Cerrar')[0].props.onClick()
  const untouched = await mountForm(t)
  close(untouched)
  assert.deepEqual([untouched.calls.closed, untouched.calls.stale], [1, 0])
  const refused = await mountForm(t, { editing: event, reply: async () => ({ ok: false, error: msg('error.event.conflict') }) })
  await refused.submit()
  close(refused)
  assert.deepEqual([refused.calls.closed, refused.calls.stale], [1, 1])
})

test('the "could not update the list" notice goes away when new data arrives by itself', async (t) => {
  const page = await mountPage(t, { answers: false })
  byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
  page.one('EventForm').props.onStale()
  await settle()
  assert.ok(byId(page.view.current, 'events-stale'))
  page.reloaded()
  assert.equal(byId(page.view.current, 'events-stale'), undefined)
})

test('a past date shows its error on leaving the date field', async (t) => {
  const form = await mountForm(t)
  form.type({ date: '2020-01-01' })
  assert.deepEqual(form.errors(), {})
  form.named('date').onBlur()
  assert.deepEqual(form.errors(), { date: 'La fecha ya pasó' })
})

test('"today" is the restaurant\'s: the screen and the form\'s past-date check follow its time zone', async (t) => {
  // 12:00 UTC on the 19th is already 02:00 on the 20th in Kiritimati (UTC+14).
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-19T12:00:00Z') })
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o: { data: unknown }) => Promise<any>>
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const platform = openPlatform(':memory:')
  const g = globalThis as unknown as { __platform?: unknown; __session?: string }
  g.__platform = platform
  const r = createTenant(platform, { name: 'Alfa', adminEmail: 'ana@example.com', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'Pacific/Kiritimati' })
  assert.ok(r.ok)
  g.__session = createSessionToken((tenantDb(platform, r.tenant.id)!.prepare('SELECT id FROM users').get() as { id: number }).id, r.tenant.id)

  const shown = await api.getCalendarEvents({ data: {} })
  assert.deepEqual([shown.today, shown.date], ['2026-10-20', '2026-10-20'])
  const form = { name: 'Cena', start: '19:00', end: '21:00', active: true }
  const past = await api.createCalendarEvent({ data: { ...form, date: '2026-10-19' } })
  assert.deepEqual([past.ok, past.fields?.date], [false, { key: 'validation.datePast' }])
  const made = await api.createCalendarEvent({ data: { ...form, date: '2026-10-20' } })
  assert.ok(made.ok)
  const moved = await api.updateCalendarEvent({ data: { id: made.event.id, version: made.event.version, form: { ...form, date: '2026-10-19' } } })
  assert.deepEqual([moved.ok, moved.fields?.date], [false, { key: 'validation.datePast' }])
})

// --- Slow connections and leaving the screen ---

test('a text still waiting when another screen was asked for is applied on coming back before it opened', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = await mountPage(t)
  byId(page.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  page.goTo('/customers')
  t.mock.timers.tick(300)
  assert.equal(page.calls.navigate.length, 0)
  page.goTo('/events') // Back, while the other screen was still loading: this one never went away
  t.mock.timers.tick(300)
  assert.deepEqual(page.last(), { q: 'gala' })
  t.mock.timers.tick(300)
  assert.equal(page.calls.navigate.length, 1)

  const gone = await mountPage(t)
  byId(gone.view.current, 'event-q').props.onChange({ target: { value: 'gala' } })
  gone.goTo('/customers')
  t.mock.timers.tick(300)
  gone.view.unmount()
  gone.goTo('/events') // a new arrival, with its own box
  t.mock.timers.tick(300)
  assert.equal(gone.calls.navigate.length, 0)
})

test('after coming back, picking a day or typing again replaces the text that was still waiting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [act, expected] of [['pick', { date: '2026-10-25' }], ['type', { q: 'cena' }]] as const) {
    const page = await mountPage(t)
    const type = (value: string) => byId(page.view.current, 'event-q').props.onChange({ target: { value } })
    type('gala')
    page.goTo('/customers')
    t.mock.timers.tick(300) // still on the way out: it keeps waiting
    page.goTo('/events')
    if (act === 'pick') page.one('MonthCalendar').props.onPick('2026-10-25')
    else type('cena')
    t.mock.timers.tick(300)
    t.mock.timers.tick(300)
    assert.equal(page.calls.navigate.length, 1, act)
    assert.deepEqual(page.last(), expected, act)
  }
})

test('a save that ends after leaving Eventos and coming back reads the list again without moving to the saved day', async (t) => {
  for (const editing of [undefined, event]) {
    const page = await mountPage(t, { data: { events: [event] } })
    if (editing) page.one('EventList').props.onEdit(editing, {})
    else byId(page.view.current, 'event-create').props.onClick({ currentTarget: {} })
    const form = page.one('EventForm').props
    page.view.unmount() // left, and a new Eventos is on screen at the same path
    form.onSaved({ ...event, date: '2026-11-02' })
    await settle()
    assert.deepEqual([page.calls.navigate.length, page.calls.invalidate], [0, 1])
  }
})

const busyList = (page: Awaited<ReturnType<typeof mountPage>>) => {
  const section = all(page.view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0]
  return [section.props['aria-busy'], text(all(section, (e) => e.props.role === 'status'))]
}

test('a form closed while saving leaves "Cargando…" and "Editar" locked until the list is read again', async (t) => {
  const page = await mountPage(t, { data: { events: [event] } })
  let saved!: () => void
  const saving = new Promise<void>((done) => (saved = done))
  page.one('EventList').props.onEdit(event, {})
  const form = page.one('EventForm').props
  // What the form does when closed while saving.
  form.onClose(saving)
  void saving.then(form.onStale)
  assert.deepEqual(busyList(page), [true, 'Cargando…'])
  assert.equal(page.one('EventList').props.locked, true)
  saved()
  await settle()
  assert.equal(page.calls.invalidate, 1)
  assert.deepEqual(busyList(page), [true, 'Cargando…'])
  page.reloaded()
  assert.deepEqual(busyList(page), [false, ''])
  assert.equal(page.one('EventList').props.locked, false)
})

test('with two forms closed while saving, the list stays locked until both saves end', async (t) => {
  const page = await mountPage(t, { data: { events: [event] } })
  const close = () => {
    let end!: () => void
    const saving = new Promise<void>((done) => (end = done))
    page.one('EventList').props.onEdit(event, {})
    page.one('EventForm').props.onClose(saving)
    return async () => (end(), await settle())
  }
  const first = close()
  const second = close()
  await first()
  assert.deepEqual(busyList(page), [true, 'Cargando…'])
  assert.equal(page.one('EventList').props.locked, true)
  await second()
  assert.deepEqual(busyList(page), [false, ''])
  assert.equal(page.one('EventList').props.locked, false)
})

test('"Editar" is locked in search results and after closing a failed save, not by a close without one or a change of criteria', async (t) => {
  const results = { items: [event], total: 1, page: 1, pages: 1, pageSize: 25 }
  for (const data of [{ events: [event] }, { results }]) {
    const page = await mountPage(t, { search: 'results' in data ? { q: 'cena' } : {}, data })
    const locked = () => page.one('EventList').props.locked
    page.one('EventList').props.onEdit(event, {})
    page.one('EventForm').props.onClose()
    assert.equal(locked(), false)
    page.server.answers = new Promise(() => {})
    page.one('EventList').props.onEdit(event, {})
    const form = page.one('EventForm').props
    // What the form does when closed after a failed or refused save.
    form.onClose()
    form.onStale()
    assert.equal(locked(), true)
  }
  const changing = await mountPage(t, { data: { events: [event] }, requested: { date: '2026-11-02' } })
  assert.deepEqual([busyList(changing)[0], changing.one('EventList').props.locked], [true, false])
})

test('"Editar" is locked while the list reloads after an edit, and free once it has, or the reload fails', async (t) => {
  for (const up of [true, false]) {
    const page = await mountPage(t, { data: { events: [event] } })
    let answer!: (up: boolean) => void
    page.server.answers = new Promise((done) => (answer = done))
    assert.equal(page.one('EventList').props.locked, false)
    page.one('EventList').props.onEdit(event, {})
    page.one('EventForm').props.onSaved(event)
    assert.equal(page.one('EventList').props.locked, true)
    answer(up)
    await settle()
    if (up) page.reloaded()
    assert.equal(page.one('EventList').props.locked, false)
  }
})

test('a locked "Editar" keeps the focus and opens nothing', async () => {
  for (const locked of [true, false]) {
    const opened: unknown[] = []
    const list = await render('src/components/events/event-list.tsx', 'EventList', { items: [event], locked, onEdit: (e: unknown) => opened.push(e) }, { useT: i18n('es'), msg })
    const edit = button(list, 'Editar').props
    assert.deepEqual([edit['aria-disabled'], edit.disabled], [locked, undefined])
    edit.onClick({ currentTarget: {} })
    assert.equal(opened.length, locked ? 0 : 1)
  }
})

test('the form says, on closing, that a save is still running', async (t) => {
  let answer!: (res: unknown) => void
  const closed: unknown[] = []
  const form = await mountForm(t, { reply: () => new Promise((resolve) => (answer = resolve)), onClose: (p?: unknown) => closed.push(p) })
  form.fill()
  const first = form.submit()
  form.cancel()
  assert.ok(closed[0] instanceof Promise)
  answer({ ok: true, event })
  await first
})

test('what the form hands over on closing ends well even when the save fails, so the list can be freed', async (t) => {
  let drop!: (error: Error) => void
  const closed: unknown[] = []
  const form = await mountForm(t, { reply: () => new Promise((_, reject) => (drop = reject)), onClose: (p?: unknown) => closed.push(p) })
  form.fill()
  const first = form.submit()
  form.cancel()
  drop(new Error('network'))
  await first
  await assert.doesNotReject(closed[0] as Promise<unknown>)
})

// The open form of an edit, its save already on its way.
const sending = async (t: TestContext) => {
  const page = await mountPage(t, { data: { events: [event] } })
  page.one('EventList').props.onEdit(event, {})
  const form = page.one('EventForm').props
  form.onSend()
  const save = () => form.onSaved({ ...event, date: '2026-11-02' })
  return { page, form, save }
}

test('left and back while the save runs: the screen in view reads its list again, as loading and locked', async (t) => {
  for (const when of ['before the check', 'during the check'] as const) {
    const { page, save } = await sending(t)
    let answer!: (up: boolean) => void
    page.server.answers = new Promise((done) => (answer = done))
    const leave = () => (page.goTo('/customers'), page.goTo('/events'), page.back())
    if (when === 'before the check') (leave(), save())
    else (save(), leave())
    if (when === 'during the check') (answer(true), await settle())
    assert.deepEqual([busyList(page), page.one('EventList').props.locked], [[true, 'Cargando…'], true], when)
    answer(true)
    await settle()
    assert.deepEqual([page.calls.navigate.length, page.calls.invalidate], [0, 1], when)
    page.reloaded()
    assert.deepEqual([busyList(page), page.one('EventList').props.locked], [[false, ''], false], when)
  }
})

test('a screen left and asked for again before the other one opened keeps its day', async (t) => {
  for (const when of ['before the check', 'during the check'] as const) {
    const { page, save } = await sending(t)
    let answer!: (up: boolean) => void
    page.server.answers = new Promise((done) => (answer = done))
    const leave = () => (page.goTo('/customers'), page.goTo('/events'))
    if (when === 'before the check') (leave(), save())
    else (save(), leave())
    answer(true)
    await settle()
    assert.deepEqual([page.calls.navigate.length, page.calls.invalidate], [0, 1], when)
  }
  // Left and back before the save was sent: the saved day is shown as always.
  const page = await mountPage(t, { data: { events: [event] } })
  page.one('EventList').props.onEdit(event, {})
  page.goTo('/customers')
  page.goTo('/events')
  const form = page.one('EventForm').props
  form.onSend()
  form.onSaved({ ...event, date: '2026-11-02' })
  await settle()
  assert.equal(page.calls.navigate.length, 1)
})

test('left and back with the server gone by then: the screen in view keeps its list with "Reintentar"', async (t) => {
  const { page, save } = await sending(t)
  page.server.answers = false
  page.goTo('/customers')
  page.goTo('/events')
  page.back()
  save()
  await settle()
  const notice = byId(page.view.current, 'events-stale')
  assert.match(text(notice), /No se pudo actualizar la lista/)
  assert.deepEqual([page.calls.invalidate, page.calls.navigate.length, page.one('EventList').props.locked], [0, 0, false])
  page.server.answers = true
  button(notice, 'Reintentar').props.onClick()
  await settle()
  assert.equal(page.calls.invalidate, 1)
})

test('a form gone while its save is running (the browser\'s Back) hands the save over, as closing it does', async (t) => {
  let answer!: (res: unknown) => void
  const handed: unknown[] = []
  const form = await mountForm(t, { reply: () => new Promise((done) => (answer = done)), onClose: (saving) => handed.push(saving) })
  form.fill()
  const sent = form.submit()
  form.view.unmount()
  assert.equal(handed.length, 1)
  assert.ok(handed[0] instanceof Promise)
  answer({ ok: true, event })
  await sent
  await settle()
  assert.deepEqual([handed.length, form.calls.stale, form.calls.saved], [1, 1, []])
})
