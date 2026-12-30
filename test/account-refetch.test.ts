import { mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { drawAccount } from '../src/lib/screen-account.ts'
import { load, reactFakes } from './load-component.ts'

// Another account signs in from a second tab: the first tab's live channel reconnects and its timers fire with the new cookie,
// with no navigation to run the check of the `_app` layout. The server refuses what states the drawn account (account-refusal.test.ts).
const flush = () => new Promise((r) => setImmediate(r))

// The document has drawn account 1:1; `session` says whose the cookie is when asked.
function drawnDocument(t: TestContext) {
  const session = { answer: async (): Promise<unknown> => ({ account: '1:1' }), reloads: [] as string[] }
  const globals = globalThis as any
  globals.window = Object.assign(new EventTarget(), { location: { pathname: '/reservations', replace: (to: string) => session.reloads.push(to) } })
  t.after(() => {
    delete globals.window
    delete globals.EventSource
  })
  drawAccount('1:1')
  return session
}

async function mountChannel(t: TestContext) {
  const session = drawnDocument(t)
  const sources: FakeSource[] = []
  class FakeSource {
    static CLOSED = 2
    readyState = 0
    url: string
    onopen?: () => void
    onerror?: () => void
    onmessage?: (m: { data: string }) => void
    constructor(url: string) {
      this.url = url
      sources.push(this)
    }
    close() {
      this.readyState = 2
    }
  }
  ;(globalThis as any).EventSource = FakeSource
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const react = reactFakes()
  const navigate = () => {} // one function, as the real useNavigate
  const { LiveProvider } = await load('src/components/live.tsx', ['LiveProvider'], { ...react.fakes, getMe: () => session.answer(), useNavigate: () => navigate })
  const view = react.mount<any>(() => LiveProvider({ children: null }))
  // A reconnection the server answers with no 200: the browser gives up.
  const refused = () => ((sources.at(-1)!.readyState = FakeSource.CLOSED), sources.at(-1)!.onerror!())
  return { session, sources, refused, live: () => view.current.props.value }
}

test('the channel states the account on screen, also when a page kept by the browser opens it again', async (t) => {
  const live = await mountChannel(t)
  const page = (globalThis as any).window as EventTarget
  page.dispatchEvent(new Event('pagehide'))
  page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  assert.deepEqual(live.sources.map((s) => s.url), ['/api/events?account=1%3A1', '/api/events?account=1%3A1'])
})

test('an event of the channel reaches the screens subscribed to it, until they leave', async (t) => {
  const { sources, live } = await mountChannel(t)
  const heard: unknown[] = []
  const leave = live().subscribe((e: unknown) => heard.push(e))
  const event = { type: 'plan' }
  sources[0].onmessage!({ data: JSON.stringify(event) })
  assert.deepEqual(heard, [event])
  leave()
  sources[0].onmessage!({ data: JSON.stringify(event) })
  assert.equal(heard.length, 1)
})

test('a channel refused under another account reloads the screen without its query, and is not opened again', async (t) => {
  const live = await mountChannel(t)
  live.session.answer = async () => ({ account: '2:1' })
  live.refused()
  mock.timers.tick(1_000)
  await flush()
  assert.deepEqual([live.sources.length, live.session.reloads], [1, ['/reservations']])
})

test("the floor plan asks again after a failed request when something changed meanwhile, as long as the account is the same", async (t) => {
  drawnDocument(t)
  const answers: ((fail: boolean) => void)[] = []
  const react = reactFakes()
  const { usePlan } = await load('src/components/floor-plan/use-plan.ts', ['usePlan'], {
    ...react.fakes,
    getMe: async () => {
      throw new Error('down')
    },
    useLive: () => ({ connected: false }),
    useLiveEvents: () => {},
    serverClock: { heard: () => true, loaded: () => {}, answered: () => {}, drifted: () => false, now: () => Date.now(), corrections: () => 0 },
    getPlan: () => new Promise((resolve, reject) => answers.push((fail) => (fail ? reject(new TypeError('fetch failed')) : resolve({ serverNow: Date.now(), timezone: 'UTC', tables: [] })))),
  })
  const view = react.mount<any>(() => usePlan({ serverNow: Date.now(), timezone: 'UTC', todayClose: null, tables: [] }))
  void view.current.refresh()
  void view.current.refresh() // asked again while the first is out
  await flush()
  assert.equal(answers.length, 1)
  answers[0](true)
  await flush()
  assert.equal(answers.length, 2)
  view.unmount()
})

test("the reservations list's timed check under another account reloads without loading the route", async (t) => {
  const session = drawnDocument(t)
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 9, 19, 15, 2) }) // past midnight in Tokyo
  t.after(() => mock.timers.reset())
  let invalidations = 0
  const react = reactFakes()
  const { useReservations } = await load('src/components/reservations/use-reservations.ts', ['useReservations'], {
    ...react.fakes,
    getMe: () => session.answer(),
    useLive: () => ({ connected: false }),
    useLiveEvents: () => {},
    listReservations: async () => ({ items: [] }),
    useRouter: () => ({ invalidate: async () => void invalidations++ }),
  })
  session.answer = async () => ({ account: '2:1' })
  react.mount(() => useReservations({ date: '2026-10-19', today: '2026-10-19', timezone: 'Asia/Tokyo', items: [] }, Date.now))
  await flush()
  assert.equal(invalidations, 0)
  assert.deepEqual(session.reloads, ['/reservations'])
})
