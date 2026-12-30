import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, i18n, load, reactFakes, text, type Element } from './load-component.ts'
import { msg, type Locale } from '../src/i18n/core.ts'
import { formatDateTime } from '../src/i18n/format.ts'

const NOW = Date.UTC(2026, 11, 26, 18, 0)
const item = (id: string, over: Record<string, unknown> = {}) => ({ id, email: 'ana@example.com', os: 'Android', browser: 'Chrome', ip: '203.0.113.7', lastUsedAt: NOW - 600_000, openedAt: NOW - 3_600_000, current: false, ...over })
const list = (...items: ReturnType<typeof item>[]) => ({ now: NOW, timezone: 'Asia/Tokyo', items })

// The real component with one controllable promise per server call.
async function mount(locale: Locale = 'en') {
  const react = reactFakes()
  const lists: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  const closes: { id: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  const useT = i18n(locale)
  const { SessionsView } = await load('src/components/config/sessions-view.tsx', ['SessionsView'], {
    ...react.fakes,
    useRef: (value: unknown) => useRef(value),
    useT: () => ({ ...useT(), fmt: { dateTime: (ms: number, tz: string) => formatDateTime(locale, ms, tz) } }),
    msg,
    listSessions: () => new Promise((resolve, reject) => void lists.push({ resolve, reject })),
    closeSession: ({ data }: { data: { id: string } }) => new Promise((resolve, reject) => void closes.push({ id: data.id, resolve, reject })),
  })
  const focus: string[] = []
  // The fake DOM does not attach refs: the only ref that starts as null is "Actualizar", which gets one that records the focus.
  const useRef = (value: unknown) => {
    const ref = react.fakes.useRef(value) as { current: unknown }
    if (value === null) ref.current ??= { focus: () => focus.push('refresh') }
    return ref
  }
  const view = react.mount<any>(() => expand(SessionsView({})))
  const find = (testId: string) => all(view.current, (e) => e.props['data-testid'] === testId)[0]
  const settle = async () => {
    await new Promise((r) => setImmediate(r))
  }
  const rowIds = () => all(view.current, (e) => String(e.props['data-testid']).startsWith('session-') && e.type === 'tr').map((e) => e.props['data-testid'].slice('session-'.length))
  return { view, lists, closes, find, focus, settle, rowIds }
}

const cells = (row: Element) => all(row, (e) => e.type === 'td').map(text)

for (const [locale, words] of [
  ['es', { head: ['Usuario', 'Sistema', 'Navegador', 'IP', 'Último uso', 'Abierta', 'Acción'], you: 'tú', close: 'Cerrar sesión', ago: 'Hace 10 min', os: 'Desconocido', ip: 'Desconocida' }],
  ['en', { head: ['User', 'System', 'Browser', 'IP', 'Last use', 'Opened', 'Action'], you: 'you', close: 'Close session', ago: '10 min ago', os: 'Unknown', ip: 'Unknown' }],
] as const) {
  test(`table in ${locale}: columns, badge and no button on the current row, restaurant time, distinct button names`, async () => {
    const s = await mount(locale)
    const unknown = { os: null, browser: null, ip: null }
    s.lists[0].resolve(list(item('mine', { current: true }), item('a'), item('b'), item('c', unknown), item('d', unknown)))
    await s.settle()
    assert.deepEqual(all(s.view.current, (e) => e.type === 'th').map(text), words.head)
    const mine = cells(s.find('session-mine'))
    assert.equal(mine[0], `ana@example.com${words.you}`)
    assert.equal(mine[4], words.ago)
    assert.equal(mine[5], formatDateTime(locale, NOW - 3_600_000, 'Asia/Tokyo'))
    assert.equal(mine[6], '')
    assert.equal(s.find('session-close-mine'), undefined)
    assert.deepEqual(cells(s.find('session-a')), ['ana@example.com', 'Android', 'Chrome', '203.0.113.7', words.ago, mine[5], words.close])
    assert.deepEqual(cells(s.find('session-c')).slice(1, 4), [words.os, words.os, words.ip])
    const names = ['a', 'b', 'c', 'd'].map((id) => s.find(`session-close-${id}`).props['aria-label'] as string)
    assert.equal(new Set(names).size, 4)
    assert.ok(names.every((n) => n.startsWith(words.close) && n.includes('ana@example.com')))
    assert.equal(s.find('sessions-before-update'), undefined)
  })
}

test('states: loading, load error with retry, only the note, and a failed refresh that keeps the rows', async () => {
  const s = await mount()
  const status = () => text(all(s.view.current, (e) => e.props.role === 'status')[0])
  assert.equal(status(), 'Loading…')
  s.lists[0].reject(new Error('down'))
  await s.settle()
  assert.equal(status(), '')
  assert.equal(s.find('sessions-load-error').props.role, 'alert')
  s.find('sessions-retry').props.onClick()
  assert.equal(s.find('sessions-retry').props['aria-disabled'], true)
  s.find('sessions-retry').props.onClick()
  assert.equal(s.lists.length, 2, 'a press while in flight sends nothing')
  s.lists[1].resolve(list())
  await s.settle()
  assert.ok(s.find('sessions-before-update'))
  assert.equal(all(s.view.current, (e) => e.type === 'table').length, 0)
  assert.equal(s.find('sessions-load-error'), undefined)

  s.find('sessions-refresh').props.onClick()
  s.find('sessions-refresh').props.onClick()
  assert.equal(s.lists.length, 3)
  assert.equal(s.find('sessions-refresh').props['aria-disabled'], true)
  s.lists[2].resolve(list(item('a', { current: true })))
  await s.settle()
  s.find('sessions-refresh').props.onClick()
  s.lists[3].reject(new Error('down'))
  await s.settle()
  assert.ok(s.find('sessions-load-error'))
  assert.deepEqual(s.rowIds(), ['a'])
})

test('double press on close sends one request; the focus moves to "Actualizar" and an older answer is ignored', async () => {
  const s = await mount()
  s.lists[0].resolve(list(item('a'), item('b'), item('mine', { current: true })))
  await s.settle()
  const press = () => s.find('session-close-a').props.onClick()
  press()
  press()
  assert.deepEqual(s.closes.map((c) => c.id), ['a'])
  assert.equal(s.find('session-close-a').props['aria-disabled'], true)
  assert.equal(s.find('session-close-a').props.disabled, undefined)
  s.find('sessions-refresh').props.onClick() // in flight when the close answers
  s.closes[0].resolve({ ok: true })
  await s.settle()
  assert.deepEqual(s.focus, ['refresh'])
  assert.equal(s.lists.length, 3, 'a close asks again even with a request in flight')
  s.lists[2].resolve(list(item('b'), item('mine', { current: true })))
  await s.settle()
  s.lists[1].resolve(list(item('a'), item('b'), item('mine', { current: true })))
  await s.settle()
  assert.deepEqual(s.rowIds(), ['b', 'mine'])
  assert.equal(s.find('sessions-refresh').props['aria-disabled'], false)
})

test('close messages: already closed stays through the reload and clears on the next press; a failed close keeps the row, the focus and can be retried', async () => {
  const s = await mount('es')
  s.lists[0].resolve(list(item('a'), item('b'), item('mine', { current: true })))
  await s.settle()
  s.find('session-close-a').props.onClick()
  s.closes[0].resolve({ ok: false, error: msg('error.session.closed') })
  await s.settle()
  s.lists[1].resolve(list(item('b'), item('mine', { current: true })))
  await s.settle()
  assert.equal(text(s.find('sessions-close-error')), 'Esa sesión ya estaba cerrada')
  assert.deepEqual(s.focus, ['refresh'])
  s.find('sessions-refresh').props.onClick()
  assert.equal(s.find('sessions-close-error'), undefined)
  s.lists[2].resolve(list(item('b'), item('mine', { current: true })))
  await s.settle()

  s.focus.length = 0
  s.find('session-close-b').props.onClick()
  s.closes[1].reject(new Error('network'))
  await s.settle()
  assert.equal(s.find('sessions-close-error').props.role, 'alert')
  assert.deepEqual(s.focus, [], 'the focus stays on the button that was pressed')
  assert.deepEqual(s.rowIds(), ['b', 'mine'])
  assert.equal(s.find('session-close-b').props['aria-disabled'], false)
  s.find('session-close-b').props.onClick()
  assert.equal(s.closes.length, 3)
  assert.equal(s.find('sessions-close-error'), undefined)
})

test('focus: a first load leaves it alone, a retry that works moves it to "Actualizar", and an older failure is ignored', async () => {
  const first = await mount()
  first.lists[0].resolve(list(item('a')))
  await first.settle()
  assert.deepEqual(first.focus, [])

  const s = await mount()
  s.lists[0].reject(new Error('down'))
  await s.settle()
  s.find('sessions-retry').props.onClick()
  s.lists[1].resolve(list(item('a'), item('mine', { current: true })))
  await s.settle()
  assert.deepEqual(s.focus, ['refresh'])

  s.find('sessions-refresh').props.onClick() // stays unanswered until after the close's own list
  s.find('session-close-a').props.onClick()
  s.closes[0].resolve({ ok: true })
  await s.settle()
  s.lists[3].resolve(list(item('mine', { current: true })))
  await s.settle()
  s.lists[2].reject(new Error('late'))
  await s.settle()
  assert.equal(s.find('sessions-load-error'), undefined)
  assert.deepEqual(s.rowIds(), ['mine'])
})

test('Configuración has "Sesiones" as its third tab, shows the list there and stays behind the settings permission', async () => {
  const guarded: string[] = []
  const SessionsView = () => null
  const Tabs = () => null
  const { Route } = await load<any>('src/routes/_app.settings.tsx', ['Route'], {
    createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => ({ tab: 'sessions' }) }),
    guard: (capability: string) => void guarded.push(capability),
    useNavigate: () => () => {},
    useT: i18n('es'),
    settingsSearchSchema: {},
    ScheduleKind: {},
    SessionsView,
    Tabs,
  })
  const page = Route.component()
  assert.deepEqual(guarded, ['settings'])
  const tabs = all(page, (e) => e.type === Tabs)[0].props
  assert.equal(tabs.value, 'sessions')
  assert.deepEqual(tabs.items.map((i: { value: string; label: string }) => [i.value, i.label]), [['information', 'Información'], ['tracking', 'Seguimiento'], ['sessions', 'Sesiones']])
  assert.equal(all(page, (e) => e.type === SessionsView).length, 1)
})

test('the settings loader asks the server for nothing on the sessions tab, and the other tabs ask as before', async () => {
  const calls: string[] = []
  const server = Object.fromEntries(['getConfig', 'getExceptions', 'getLimits', 'getPublicProfile', 'getRotationRules', 'getTracking', 'getZoneHours'].map((name) => [name, async () => void calls.push(name)]))
  const { Route } = await load<{ Route: { loader: { handler: (o: { deps: { tab: string } }) => Promise<{ tab: string }> } } }>('src/routes/_app.settings.tsx', ['Route'], { ...server, createFileRoute: () => (options: unknown) => options, guard: () => () => {}, settingsSearchSchema: {}, ScheduleKind: {} })
  assert.deepEqual(await Route.loader.handler({ deps: { tab: 'sessions' } }), { tab: 'sessions' })
  assert.deepEqual(calls, [])
  await Route.loader.handler({ deps: { tab: 'tracking' } })
  assert.deepEqual(calls.splice(0), ['getTracking'])
  await Route.loader.handler({ deps: { tab: 'information' } })
  assert.deepEqual(calls.sort(), ['getConfig', 'getExceptions', 'getLimits', 'getPublicProfile', 'getRotationRules', 'getZoneHours'])
})
