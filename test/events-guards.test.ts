import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, i18n, load, reactFakes, text } from './load-component.ts'

// The events screen: the guards around a save still running when its form, or its screen, goes, and the focus after a retry.
const settle = () => new Promise<void>((done) => setImmediate(done))
const event = { id: 7, name: 'Cena', date: '2026-10-25', start: '19:00', end: '21:00', capacity: 40, price: '$5.000', description: '', active: true, version: 3 }

function fakeDocument(t: TestContext) {
  const globals = globalThis as { document?: unknown }
  globals.document = { activeElement: null, body: {}, addEventListener() {}, removeEventListener() {} }
  t.after(() => delete globals.document)
}

test('a form closed while saving and then taken off the screen is closed once', async (t) => {
  fakeDocument(t)
  const react = reactFakes()
  const closed: unknown[] = []
  const pending = () => new Promise(() => {})
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], { ...fakes(), ...react.fakes, Field: () => null, createCalendarEvent: pending, updateCalendarEvent: pending })
  const view = react.mount<any>(() => expand(EventForm({ editing: event, date: '2999-01-01', today: '2026-01-01', onClose: (saving: unknown) => closed.push(saving), onSend() {}, onSaved() {}, onStale() {} })))
  void all(view.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  all(view.current, (e) => e.type === 'button' && text(e) === 'Cancel')[0].props.onClick()
  view.unmount()
  assert.equal(closed.length, 1, 'a second close would count the same save twice')
})

// The events screen, as many instances of it as asked for, over one copy of the module (which counts the running saves).
async function events(t: TestContext, server = { answers: true }) {
  fakeDocument(t)
  let react = reactFakes()
  const hooks = Object.fromEntries(Object.keys(react.fakes).map((name) => [name, (...args: unknown[]) => (react.fakes as any)[name](...args)]))
  const during = { render: undefined as undefined | (() => void) }
  const parts = Object.fromEntries(['EventList', 'Upcoming', 'EventForm', 'Pagination', 'PageLoading'].map((name) => [name, Object.defineProperty(() => null, 'name', { value: name })]))
  const data = { today: '2026-10-19', date: '2026-10-19', counts: {}, events: [event], hidden: 0, results: null, upcoming: [], key: '{}' }
  const location = { pathname: '/events', search: {}, href: '/events' }
  const { Route } = await load<any>('src/routes/_app.events.tsx', ['Route'], {
    ...hooks,
    ...parts,
    StaleNotice: 'StaleNotice',
    // Drawn during the render, before any effect of the screen runs.
    MonthCalendar: () => (during.render?.(), null),
    useT: i18n('es'),
    createFileRoute: () => (options: object) => ({ options, fullPath: '/events', useLoaderData: () => data }),
    useNavigate: () => () => {},
    useRouter: () => ({ state: { location }, subscribe: () => () => {}, invalidate: async () => {} }),
    useRouterState: ({ select }: any) => select({ location }),
    guard: () => null,
    serverAnswers: async () => server.answers,
  })
  const open = () => {
    const own = (react = reactFakes())
    const view = own.mount<any>(() => expand(Route.options.component()))
    const one = (name: string) => all(view.current, (e) => e.type === parts[name])[0]
    // Saving, and the form closed meanwhile.
    const save = (saving: PromiseLike<unknown>) => {
      react = own
      one('EventList').props.onEdit(event, {})
      one('EventForm').props.onClose(saving)
    }
    const busy = () => all(view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0].props['aria-busy']
    return { view, save, busy, unmount: () => view.unmount(), one }
  }
  // Once, inside the next render.
  return Object.assign(open, { during: (run: () => void) => void (during.render = () => ((during.render = undefined), run())) })
}

test('a save that ends between the render of the screen that comes back and its effects does not leave it loading', async (t) => {
  const open = await events(t)
  const first = open()
  let end = () => {}
  first.save({ then: (done: () => void) => void (end = done) } as unknown as PromiseLike<unknown>)
  first.unmount()
  open.during(() => end())
  assert.equal(open().busy(), false)
})

test('the screen that replaced another still hears of the save that ends', async (t) => {
  const open = await events(t)
  const first = open()
  let end = () => {}
  first.save(new Promise<void>((done) => (end = done)))
  const second = open() // drawn before the earlier one is taken down
  first.unmount()
  assert.equal(second.busy(), true)
  end()
  await settle()
  assert.equal(second.busy(), false)
})

test('a "Reintentar" that works hands the focus to the list', async (t) => {
  const server = { answers: false }
  const open = await events(t, server)
  const screen = open()
  const focused: string[] = []
  Object.assign((globalThis as any).document, { activeElement: { closest: (selector: string) => (selector === '[data-stale]' ? {} : null) } })
  const list = () => all(screen.view.current, (e) => e.type === 'section' && 'aria-busy' in e.props)[0].props
  list().ref.current = { focus: () => focused.push('list') }
  assert.equal(list().tabIndex, -1)
  const retry = () => all(screen.view.current, (e) => e.type === 'StaleNotice')[0]?.props.onRetry()
  screen.one('EventList').props.onEdit(event, {})
  screen.one('EventForm').props.onStale()
  await settle()
  retry()
  await settle()
  assert.deepEqual(focused, [], 'not while it still fails')
  server.answers = true
  retry()
  await settle()
  assert.deepEqual(focused, ['list'])
})
