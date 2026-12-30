import { mock, type TestContext } from 'node:test'
import { listReservations } from '../src/server/reservations.ts'
import { todayIn } from '../src/lib/dates.ts'
import { table } from './booking-fixtures.ts'
import { freshDb } from './helpers.ts'
import { find, load, reactFakes, useT } from './load-component.ts'

// The /reservations screen for tests about time: the real route, hooks and server listing over a fake router that, as the real
// one, draws the cached day before loading it again.
// Three clocks: the server's (the mocked timers), a monotonic one, and the device's, which can be wrong and get corrected.
export type Search = { view: 'map' | 'list' | 'timeline'; date?: string }
export const VIEWS = ['map', 'list', 'timeline'] as const
export const VIEW_NAME = { map: 'ReservationPanel', list: 'BookingList', timeline: 'Timeline' }
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
}
// Tokyo is +09:00: its midnight between 2026-10-19 and 2026-10-20 is 15:00Z.
const at = (hhmmss: string) => Date.parse(`2026-10-19T${hhmmss}+09:00`)

export async function openScreen(t: TestContext, { view = 'map' as Search['view'], date = undefined as string | undefined, time = '23:58:00', deviceAhead = 0, connected = false, drawnAfter = 0, closes = (_date: string): string | null => null } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: at(time) })
  t.after(() => mock.timers.reset())
  const serverNow = Date.now.bind(Date)
  const start = serverNow()
  let skew = deviceAhead
  let slept = 0
  t.mock.method(Date, 'now', () => serverNow() + skew)
  t.mock.method(performance, 'now', () => serverNow() - start - slept)

  const db = freshDb()
  const router = { invalidate: () => reload() } // one object, as the real useRouter
  let search: Search = { view, date }
  let data: any
  let gate: Promise<void> | undefined
  // `getPlan`: each answer is computed when asked. While held, it is only delivered by hand.
  let serverSkew = 0
  let held: (() => Promise<void>)[] | undefined
  let planCalls = 0
  let seated: object | null = null
  const plan = () => {
    const stamp = serverNow() + serverSkew
    return { zones: [], tables: [{ ...table('1S', 4), occupation: seated }], serverNow: stamp, timezone: 'Asia/Tokyo', todayClose: closes(todayIn('Asia/Tokyo', stamp)) }
  }
  // One React instance per `key` of the day: a new date mounts the screen again, as the real one does.
  let react = reactFakes()
  let screen: any
  let key: string | undefined
  const hooks = Object.fromEntries(Object.keys(react.fakes).map((n) => [n, (...args: any[]) => (react.fakes as any)[n](...args)]))
  const names = ['KpiStrip', 'PlanView', 'ReservationPanel', 'Timeline', 'BookingList', 'ReservationForm', 'WalkInDialog', 'SurveyDialog']
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...hooks,
    ...Object.fromEntries(names.map((n) => [n, n])),
    useT,
    z: {},
    createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => data, useSearch: () => search, fullPath: '/reservations' }),
    useNavigate: () => (to: { search: (prev: Search) => Search }) => void go(JSON.parse(JSON.stringify(to.search(search))).date),
    useRouter: () => router,
    getPlan: async () => {
      planCalls++
      await gate
      const answer = plan()
      if (held) await new Promise<void>((deliver) => held!.push(async () => (deliver(), await flush())))
      return answer
    },
    listReservations: async ({ data: q }: { data: { date?: string } }) => (await gate, listReservations(db, q.date, serverNow() + serverSkew, 'Asia/Tokyo')),
    getMe: async () => ({ email: 'a@example.com' }),
    useLive: () => ({ connected }),
    useLiveEvents: () => {},
    useBookingActions: () => ({}),
  })
  const render = () => {
    const element = Route.component()
    return element.type(element.props)
  }
  function draw() {
    if (data.day.date === key) return screen.rerender()
    screen?.unmount()
    key = data.day.date
    react = reactFakes()
    screen = react.mount<any>(render)
  }
  const cache = new Map<string | undefined, unknown>()
  let loads = 0
  async function reload() {
    const [mine, deps] = [++loads, Route.loaderDeps({ search })]
    const loaded = await Route.loader({ deps })
    cache.set(deps.date, loaded)
    if (mine !== loads) return // a later navigation won
    data = loaded
    // The browser keeps a page and draws it later (Back): only the first draw.
    if (drawnAfter) (mock.timers.setTime(serverNow() + drawnAfter), (drawnAfter = 0))
    draw()
  }
  async function go(to: string | undefined) {
    search = JSON.parse(JSON.stringify({ ...search, date: to }))
    if (cache.has(to)) {
      data = cache.get(to)
      draw()
    }
    await reload()
  }
  await reload()
  t.after(() => screen.unmount())

  const get = (name: string) => find(screen.current, (e) => e.type === name)?.props as any
  const pass = async (ms: number, step = 1000) => {
    for (let done = 0; done < ms; done += step) {
      mock.timers.tick(step)
      await flush()
    }
  }
  return {
    get,
    pass,
    passUntil: (hhmmss: string) => pass((hhmmss < '12' ? at(hhmmss) + 86_400_000 : at(hhmmss)) - serverNow()),
    url: () => search.date,
    shown: () => (search.view === 'map' ? get('ReservationPanel').day.date : search.view === 'list' ? get('BookingList').date : get('Timeline').day.date),
    pick: async (to: string) => (get(VIEW_NAME[view]).onDate(to), await flush()),
    back: async (to: string) => (void go(to), await flush()),
    correctDeviceClock: () => (skew = 0),
    setDeviceAhead: (ms: number) => (skew = ms),
    // The monotonic clock runs ahead of the others.
    driftMonotonic: (ms: number) => (slept -= ms),
    serverNow: () => serverNow(),
    // The server's own clock is corrected.
    stepServer: (ms: number) => (serverSkew += ms),
    planCalls: () => planCalls,
    // From here `getPlan` answers wait in the returned list, oldest first, until called.
    holdPlan: (): (() => Promise<void>)[] => (held = []),
    releasePlan: () => (held = undefined),
    flush,
    // The live channel opens or drops.
    channel: async (up: boolean) => ((connected = up), screen.rerender(), await flush()),
    // Another device seats a table: this screen hears of it only through the plan.
    seatElsewhere: (occupation: object) => void (seated = occupation),
    // Time passes for the server and the device, and not for the monotonic clock.
    sleep: (ms: number) => (mock.timers.setTime(serverNow() + ms), (slept += ms)),
    // The server stops answering until the returned function is called.
    stall: () => {
      let release!: () => void
      gate = new Promise<void>((r) => (release = r))
      return async () => ((gate = undefined), release(), await flush())
    },
  }
}
