import { mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { load, reactFakes } from './load-component.ts'

// The browser does not retry an EventSource whose reconnection got a non-200 answer (502 redeploy, 503 database, 401 session):
// it is left CLOSED. No network: a fake EventSource, a fake getMe and fake timers.
const flush = () => new Promise((r) => setImmediate(r))

async function mountProvider(t: TestContext, getMe: () => Promise<unknown>) {
  const sources: FakeSource[] = []
  class FakeSource {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 2
    readyState = 0
    createdAt = Date.now()
    onopen?: () => void
    onerror?: () => void
    onmessage?: () => void
    constructor() {
      sources.push(this)
    }
    addEventListener(type: 'open' | 'error' | 'message', fn: () => void) {
      this[`on${type}`] = fn
    }
    close() {
      this.readyState = 2
    }
    open() {
      this.readyState = 1
      this.onopen?.()
      return flush() // the channel counts as open once the session has answered whose it is
    }
    fail() {
      this.readyState = 2
      this.onerror?.()
    }
  }
  // Every way of reaching the login screen: navigating there, or invalidating so that the `_app` guard redirects.
  const toLogin: unknown[] = []
  const go = (to: unknown) => void (JSON.stringify(to).includes('/login') && toLogin.push(to))
  const router = { navigate: go, invalidate: async () => void toLogin.push('invalidate') }
  const location = { assign: go, replace: go, set href(to: string) { go(to) } }
  const globals = globalThis as any
  globals.EventSource = FakeSource
  globals.location = location
  const page = Object.assign(new EventTarget(), { location })
  globals.window = page
  t.after(() => {
    delete globals.EventSource
    delete globals.location
    delete globals.window
  })
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  t.after(() => mock.timers.reset())

  const react = reactFakes()
  const { LiveProvider } = await load('src/components/live.tsx', ['LiveProvider'], { ...react.fakes, getMe, useNavigate: () => go, useRouter: () => router })
  const view = react.mount<any>(() => LiveProvider({ children: null }))
  const pass = async (ms: number) => {
    for (let done = 0; done < ms; done += 500) {
      mock.timers.tick(500)
      await flush()
    }
  }
  const fire = (type: 'pagehide' | 'pageshow', persisted: boolean) => page.dispatchEvent(Object.assign(new Event(type), { persisted }))
  const open = () => sources.filter((s) => s.readyState !== FakeSource.CLOSED).length
  return { sources, toLogin, pass, fire, open, view, connected: () => view.current.props.value.connected as boolean }
}

// A getMe that answers only when the test says so.
function heldSession() {
  const held: (() => void)[] = []
  let asked = 0
  const getMe = () => new Promise<unknown>((resolve) => {
    asked++
    held.push(() => resolve({ email: 'a@example.com' }))
  })
  return { getMe, answer: () => held.splice(0).forEach((answer) => answer()), asked: () => asked }
}

test('live: a channel left CLOSED is opened again, with a growing and capped wait, until unmount', async (t) => {
  // The server is unreachable while it redeploys: asking who is signed in fails too, which is not a lost session.
  const live = await mountProvider(t, async () => {
    throw new Error('502')
  })
  await live.sources[0].open()
  assert.equal(live.connected(), true)
  live.sources[0].fail()
  assert.equal(live.connected(), false)
  await flush()

  let failed = 1
  for (let second = 0; second < 30 * 60; second++) {
    await live.pass(1000)
    if (live.sources.length > failed) {
      live.sources[failed++].fail()
      await flush()
    }
  }
  assert.ok(live.sources.length > 5, `the channel was not opened again: ${live.sources.length} EventSource(s) after 30 minutes`)
  const waits = live.sources.slice(1).map((s, i) => s.createdAt - live.sources[i].createdAt)
  assert.ok(waits.at(-1)! > waits[0], `the wait grows: ${waits.slice(0, 6)} … ${waits.at(-1)}`)
  assert.ok(Math.max(...waits) <= 120_000, `the wait is capped: ${Math.max(...waits)} ms`)
  assert.equal(live.toLogin.length, 0, 'an unreachable server does not sign the user out')

  await live.pass(180_000)
  await live.sources.at(-1)!.open()
  assert.equal(live.connected(), true, 'the screen knows it is back, so it asks for fresh data')
  live.sources.at(-1)!.fail()
  const before = live.sources.length
  live.view.unmount()
  await live.pass(600_000)
  assert.equal(live.sources.length, before, 'nothing is opened after unmount')
})

test('live: a channel closed because the session is gone sends the user to login', async (t) => {
  const live = await mountProvider(t, async () => null)
  await live.sources[0].open()
  live.sources[0].fail()
  await flush()
  await live.pass(120_000)
  assert.ok(live.toLogin.length > 0, 'the user stays on a stale screen: nothing sends them to /login')
})

test('live: while the browser is still retrying no second channel is opened, and unmount closes the one there is', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  await live.sources[0].open()
  live.sources[0].readyState = 0 // CONNECTING
  live.sources[0].onerror!()
  await live.pass(120_000)
  assert.equal(live.connected(), false)
  assert.equal(live.sources.length, 1)

  live.view.unmount()
  assert.equal(live.sources[0].readyState, 2, 'the EventSource is left open')
})

test('live: after a channel opens, the next failure waits as little as the first one', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  const reopen = async () => {
    const count = live.sources.length
    const from = Date.now()
    live.sources.at(-1)!.fail()
    await flush()
    while (live.sources.length === count && Date.now() - from < 120_000) await live.pass(500)
    return Date.now() - from
  }
  await live.sources[0].open()
  const first = await reopen()
  await reopen()
  assert.ok((await reopen()) > first, 'the wait grew')
  await live.sources.at(-1)!.open()
  assert.equal(await reopen(), first)
  live.view.unmount()
})

// A full page load leaves the old page in the back/forward cache without running React cleanups, so the
// live channel must follow pagehide/pageshow or its stream keeps one of the browser's 6 HTTP/1.1 connections.

test('live: leaving the page closes the live stream, and restoring it from the back/forward cache opens one again', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  assert.equal(live.open(), 1)
  live.fire('pageshow', false) // the pageshow of the first load
  assert.equal(live.sources.length, 1, 'the first load does not replace its stream')
  live.fire('pagehide', true)
  assert.equal(live.open(), 0)
  live.fire('pageshow', true)
  assert.equal(live.open(), 1)

  live.sources.at(-1)!.fail()
  await live.pass(60_000)
  assert.equal(live.open(), 1, 'a restored page still retries a refused stream')
})

test('live: leaving the page cancels a pending retry', async (t) => {
  const session = heldSession()
  const live = await mountProvider(t, session.getMe)
  live.sources[0].fail()
  live.fire('pagehide', true)
  await live.pass(60_000)
  assert.equal(session.asked(), 0, 'a page that has left does not ask for the session')
  assert.equal(live.open(), 0)
  live.fire('pageshow', true)
  assert.equal(live.open(), 1)
})

test('live: a retry already asking for the session does not open a stream on a page that has left', async (t) => {
  const session = heldSession()
  const live = await mountProvider(t, session.getMe)
  live.sources[0].fail()
  await live.pass(1_000) // the retry starts and waits for getMe
  live.fire('pagehide', true)
  session.answer()
  await flush()
  assert.equal(live.open(), 0)
  live.fire('pageshow', true)
  assert.equal(live.open(), 1)
})

test('live: a retry still asking for the session when the page is restored does not add a second stream', async (t) => {
  const session = heldSession()
  const live = await mountProvider(t, session.getMe)
  live.sources[0].fail()
  await live.pass(1_000)
  live.fire('pagehide', true)
  live.fire('pageshow', true)
  await live.sources[1].open()
  session.answer() // late: it belongs to the stream from before leaving
  await flush()
  assert.equal(live.sources.length, 2, 'the restored stream is not replaced')
  assert.equal(live.open(), 1)
  assert.equal(live.connected(), true)
})

test('live: a page that has left shows as disconnected, so screens reload what they missed when the stream is back', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  await live.sources[0].open()
  assert.equal(live.connected(), true)
  live.fire('pagehide', true)
  assert.equal(live.connected(), false)
  live.fire('pageshow', true)
  await live.sources.at(-1)!.open()
  assert.equal(live.connected(), true)
})

test('live: after unmount, leaving or restoring the page does nothing', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  await live.sources[0].open()
  live.view.unmount()
  live.fire('pagehide', true)
  assert.equal(live.connected(), true, 'the pagehide listener is still registered')
  live.fire('pageshow', true)
  assert.equal(live.sources.length, 1, 'the pageshow listener is still registered')
})

test('live: leaving a page the browser will not keep closes the stream too, and an ordinary pageshow opens none', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  await live.sources[0].open()
  live.fire('pagehide', false)
  assert.equal(live.open(), 0)
  assert.equal(live.connected(), false)
  live.fire('pageshow', false)
  assert.equal(live.sources.length, 1)
})

test('live: a page restored after failures retries as soon as the first time', async (t) => {
  const live = await mountProvider(t, async () => ({ email: 'a@example.com' }))
  const retried = async () => {
    const count = live.sources.length
    const from = Date.now()
    live.sources.at(-1)!.fail()
    await flush()
    while (live.sources.length === count && Date.now() - from < 120_000) await live.pass(500)
    return Date.now() - from
  }
  const first = await retried()
  for (let i = 0; i < 5; i++) await retried()
  live.fire('pagehide', true)
  live.fire('pageshow', true)
  assert.equal(await retried(), first)
  live.view.unmount()
})
