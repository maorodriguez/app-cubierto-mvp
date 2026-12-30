import { mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { find, load, reactFakes, useT } from './load-component.ts'

// The device runs on UTC and the restaurant on Tokyo time (+09:00), so the restaurant's midnight is 15:00Z.
process.env.TZ = 'UTC'

const flush = () => new Promise((r) => setImmediate(r))
const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'Asia/Tokyo', items: [] }

test("reservations: when the restaurant's day changes the route is loaded again", async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 9, 19, 14, 58) }) // 23:58 there
  t.after(() => mock.timers.reset())
  let invalidations = 0
  const react = reactFakes()
  const { useReservations } = await load('src/components/reservations/use-reservations.ts', ['useReservations'], {
    ...react.fakes,
    useLive: () => ({ connected: false }),
    useLiveEvents: () => {},
    getMe: async () => ({ email: 'a@example.com' }),
    listReservations: async () => ({ items: [] }),
    useRouter: () => ({ invalidate: async () => void invalidations++ }),
  })
  const view = react.mount(() => useReservations(day, Date.now))
  const pass = async (ms: number) => {
    for (let done = 0; done < ms; done += 1000) {
      mock.timers.tick(1000)
      await flush()
    }
  }

  await pass(60_000) // 23:59 there
  assert.equal(invalidations, 0, 'not before midnight')
  await pass(3 * 60_000) // 00:02 there, still 15:02 on the device
  assert.ok(invalidations > 0, 'the screen stays on yesterday: the route is never invalidated')

  view.unmount()
  const seen = invalidations
  await pass(2 * 60 * 60_000)
  assert.equal(invalidations, seen, 'no timer left after unmount')
})

async function mountDay(t: TestContext, now: number, clockOffset: number, getMe: () => Promise<unknown>) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now })
  t.after(() => mock.timers.reset())
  const live = { connected: false, hold: false, invalidations: 0, rerender: () => {} }
  const router = { invalidate: async () => void live.invalidations++ } // one object, as the real useRouter
  const react = reactFakes()
  const { useReservations } = await load('src/components/reservations/use-reservations.ts', ['useReservations'], {
    ...react.fakes,
    getMe,
    useLive: () => ({ connected: live.connected }),
    useLiveEvents: () => {},
    listReservations: async () => ({ items: [] }),
    useRouter: () => router,
  })
  const clock = () => Date.now() + clockOffset // stable, as the real one
  react.mount(() => {
    const [, bump] = react.fakes.useState(0) as [number, (next: (n: number) => number) => void]
    live.rerender = () => bump((n) => n + 1)
    return useReservations(day, clock, live.hold)
  })
  const pass = async (ms: number) => {
    for (let done = 0; done < ms; done += 1000) {
      mock.timers.tick(1000)
      await flush()
    }
  }
  return { live, pass }
}

// Reloading the route with the server down would replace the whole app with the error page.
test('reservations: a day change while the server is unreachable waits, and is checked again on reconnect', async (t) => {
  let answer: () => Promise<unknown> = async () => {
    throw new Error('network down')
  }
  const { live, pass } = await mountDay(t, Date.UTC(2026, 9, 19, 14, 59), 0, () => answer())
  await pass(3 * 60_000)
  assert.equal(live.invalidations, 0, 'reloaded with the network down')
  answer = async () => ({ unavailable: true })
  await pass(60_000)
  assert.equal(live.invalidations, 0, 'reloaded with the database unavailable')

  answer = async () => ({ email: 'a@example.com' })
  live.connected = true
  live.rerender()
  await flush()
  assert.equal(live.invalidations, 1, 'the day is checked as soon as the channel is back')
})

test("reservations: the day change follows the server's clock, not the device's", async (t) => {
  // The device is a whole day ahead: the server is at 23:58 in the restaurant.
  const { live, pass } = await mountDay(t, Date.UTC(2026, 9, 20, 14, 58), -24 * 60 * 60_000, async () => ({ email: 'a@example.com' }))
  await pass(60_000)
  assert.equal(live.invalidations, 0, 'the device clock was used')
  await pass(3 * 60_000)
  assert.ok(live.invalidations > 0)
})

// The new day remounts the screen: a reload while the form is open would throw away what was typed.
test('reservations: a day change waits while the form is open', async (t) => {
  const { live, pass } = await mountDay(t, Date.UTC(2026, 9, 19, 14, 59), 0, async () => ({ email: 'a@example.com' }))
  live.hold = true
  live.rerender()
  await pass(3 * 60_000)
  assert.equal(live.invalidations, 0, 'the open form was thrown away')
  live.hold = false
  live.rerender()
  await flush()
  assert.equal(live.invalidations, 1, 'the day is checked as soon as the form is closed')
})

test('reservations screen: an open form holds the day change', async () => {
  const react = reactFakes()
  let hold: unknown
  const route = { fullPath: '/reservations', useLoaderData: () => ({ plan: { zones: [], tables: [] }, day }), useSearch: () => ({ view: 'list' }) }
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...react.fakes,
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => () => {},
    z: {},
    usePlan: (plan: unknown) => ({ plan, now: () => Date.parse('2026-10-19T12:00:00+09:00') }),
    useReservations: (_day: unknown, _now: unknown, held: unknown) => ((hold = held), { items: [], todayNow: () => '2026-10-19' }),
    useBookingActions: () => ({}),
  })
  const view = react.mount<any>(() => {
    const page = Route.component()
    return page.type(page.props)
  })
  assert.equal(hold, false)
  find(view.current, (e) => 'onNew' in e.props)!.props.onNew()
  assert.equal(hold, true)
})

// A walk-in seated past midnight belongs to the new day: the screen waits for the picker to close, then reloads.
test('reservations screen: the walk-in picker holds the day change until it closes', async () => {
  const react = reactFakes()
  let hold: unknown
  const route = { fullPath: '/reservations', useLoaderData: () => ({ plan: { zones: [], tables: [] }, day }), useSearch: () => ({ view: 'timeline' }) }
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...react.fakes,
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => () => {},
    z: {},
    usePlan: (plan: unknown) => ({ plan, now: () => Date.parse('2026-10-19T12:00:00+09:00') }),
    useReservations: (_day: unknown, _now: unknown, held: unknown) => ((hold = held), { items: [], todayNow: () => '2026-10-19' }),
    useBookingActions: () => ({}),
    WalkInDialog: 'walk-in-dialog',
  })
  const view = react.mount<any>(() => {
    const page = Route.component()
    return page.type(page.props)
  })
  find(view.current, (e) => 'onWalkIn' in e.props && 'onMove' in e.props)!.props.onWalkIn() // the Timeline's, not the strip's
  assert.equal(hold, true)
  find(view.current, (e) => e.type === 'walk-in-dialog')!.props.onClose()
  assert.equal(hold, false)
})
