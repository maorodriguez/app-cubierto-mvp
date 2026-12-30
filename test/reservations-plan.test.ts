import { mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { buildTimeline } from '../src/lib/timeline.ts'
import { occ, table } from './booking-fixtures.ts'
import { fakes, idle, load, reactFakes } from './load-component.ts'
import { openScreen } from './reservations-screen-harness.ts'

// The floor plan of /reservations across midnight, sleeps and slow answers: what `getPlan` brings must never be older than
// what the screen already has.
process.env.TZ = 'UTC'

// The 19th closes at 23:00 and the 20th at 16:00.
const closes = (date: string) => (date === '2026-10-19' ? '23:00' : '16:00')
type Ui = Awaited<ReturnType<typeof openScreen>>
const plan = (ui: Ui) => ui.get('PlanView').plan
const party = occ('walkin', 2)

for (const date of ['2026-10-20', '2026-10-25', undefined]) {
  test(`the closing hour is the new day's right after midnight (date ${date ?? 'none'})`, async (t) => {
    const ui = await openScreen(t, { date, time: '23:59:50', closes })
    assert.equal(plan(ui).todayClose, '23:00')
    await ui.pass(15_000)
    assert.equal(plan(ui).todayClose, '16:00')
  })
}

test("with the server down at midnight yesterday's closing hour is not offered, and it is asked until it answers", async (t) => {
  const ui = await openScreen(t, { date: '2026-10-20', time: '23:59:50', closes })
  const answer = ui.stall()
  await ui.pass(15_000)
  assert.equal(plan(ui).todayClose, null)
  await answer()
  await ui.pass(10_000)
  assert.equal(plan(ui).todayClose, '16:00')
})

test('an answer asked before a table was seated does not free the table, and the plan is asked again', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  const held = ui.holdPlan()
  void ui.get('PlanView').refresh()
  await ui.flush()
  ui.get('PlanView').setOccupation('1S', party)
  await held.shift()!()
  assert.equal(plan(ui).tables[0].occupation, party, 'the old answer replaced the seating')
  assert.equal(held.length, 1, 'what the dropped answer was asked for is never fetched')
})

test('one plan request at a time: a second one waits for the first', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  const [before, held] = [ui.planCalls(), ui.holdPlan()]
  void ui.get('PlanView').refresh()
  void ui.get('PlanView').refresh()
  void ui.get('PlanView').refresh()
  await ui.flush()
  assert.equal(ui.planCalls() - before, 1)
  await held.shift()!()
  assert.equal(ui.planCalls() - before, 2, 'what was asked meanwhile is fetched once')
})

test('a server that accepts and does not answer is not piled with requests', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  ui.holdPlan()
  ui.setDeviceAhead(60 * 60_000) // something to ask about
  const before = ui.planCalls()
  await ui.pass(10 * 60_000)
  assert.ok(ui.planCalls() - before <= 21, `${ui.planCalls() - before} requests`)
})

test('an answer that lands after a sleep does not set the clock back to yesterday', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-20', time: '23:50:00' })
  const held = ui.holdPlan()
  void ui.get('PlanView').refresh()
  await ui.flush()
  ui.sleep(30 * 60_000) // 00:20
  ui.releasePlan()
  await held.shift()!()
  await ui.pick('2026-10-19') // "previous day"
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
})

test('the answer to a view already left does not move the clock', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-21', time: '23:59:40' })
  const held = ui.holdPlan()
  void ui.get('PlanView').refresh()
  await ui.flush()
  ui.releasePlan()
  await ui.pass(5_000)
  await ui.pick('2026-10-20')
  await ui.pass(20_000) // 00:00:05
  await held.shift()!()
  await ui.pick('2026-10-19')
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
})

test('after the server clock is stepped back, its answer holds through the next draw', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:58:00' })
  await ui.pass(4 * 60_000) // 00:02 on the 20th
  ui.stepServer(-5 * 60_000) // it was 23:57 on the 19th
  await ui.get('PlanView').refresh()
  await ui.flush()
  ui.get('KpiStrip').onNew()
  assert.equal(ui.get('ReservationForm').today, '2026-10-19')
})

test('walk-in pressed on waking past midnight does not open on the day that ended', async (t) => {
  const ui = await openScreen(t, { time: '23:30:00' })
  const press = ui.get('KpiStrip').onWalkIn
  ui.sleep(40 * 60_000)
  ui.stall()
  press()
  await ui.flush()
  assert.equal(ui.get('WalkInDialog'), undefined, 'the picker opened on yesterday')
  assert.equal(ui.get('KpiStrip').onWalkIn, undefined, 'and the screen still offers it')
})

test("the first draw, the server's and the one that takes over its HTML, reads the plan's stamp and not the device clock", async (t) => {
  const stamp = Date.parse('2026-10-19T23:59:00+09:00')
  t.mock.method(Date, 'now', () => stamp + 20 * 60_000)
  const { usePlan } = await load('src/components/floor-plan/use-plan.ts', ['usePlan'], fakes({ useLive: () => ({ connected: false }), useLiveEvents: () => {} }))
  assert.equal(usePlan({ zones: [], tables: [], serverNow: stamp, timezone: 'Asia/Tokyo', todayClose: null }).now(), stamp)
})

test('an answer that corrects the clock moves the screen to the new day at once', async (t) => {
  const ui = await openScreen(t, { time: '23:55:00' })
  ui.stepServer(10 * 60_000) // it is 00:05 on the 20th
  await ui.get('PlanView').refresh()
  await ui.flush()
  assert.equal(ui.shown(), '2026-10-20')
})

for (const connected of [false, true]) {
  test(`a page the browser draws again after midnight moves to the new day at once (channel ${connected ? 'up' : 'down'})`, async (t) => {
    const ui = await openScreen(t, { time: '23:55:00', drawnAfter: 10 * 60_000, connected })
    await ui.flush()
    assert.equal(ui.shown(), '2026-10-20')
  })
}

test('a reconnect asks the plan again although an earlier request never answered', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  ui.holdPlan()
  await ui.channel(true) // asks, and is never answered
  ui.releasePlan()
  await ui.channel(false)
  ui.seatElsewhere(party)
  await ui.channel(true)
  assert.equal(plan(ui).tables[0].occupation, party, 'the table seated meanwhile is still drawn free')
})

// Guards: they pass before this change and fail if the piece they name is taken out.
test('a device clock set back with the server down does not move today', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:58:00' })
  ui.stall()
  ui.setDeviceAhead(-10 * 60_000)
  await ui.pass(3 * 60_000)
  await ui.pick('2026-10-20')
  assert.equal(ui.url(), undefined, 'today was pinned')
})

test('a device clock set forward and back within 5 s is noticed and the server asked', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  ui.setDeviceAhead(5 * 60_000)
  ui.get('PlanView').now()
  ui.setDeviceAhead(0)
  await ui.pass(10_000)
  assert.equal(ui.get('PlanView').now(), ui.serverNow())
})

test('on waking past midnight the screen is drawn again and the form starts on the new day, server down', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:30:00' })
  ui.stall()
  ui.sleep(40 * 60_000)
  await ui.pass(6_000)
  assert.equal(ui.get('ReservationPanel').day.today, '2026-10-20')
  ui.get('KpiStrip').onNew()
  assert.equal(ui.get('ReservationForm').today, '2026-10-20')
})

test('after the device clock parts from the server the plan is asked until it answers, then no more', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '20:00:00' })
  ui.setDeviceAhead(60 * 60_000)
  const before = ui.planCalls()
  await ui.pass(60_000)
  assert.equal(ui.planCalls() - before, 1)
})

test('the Timeline reads the clock again when the day changes', async (t) => {
  t.after(() => mock.timers.reset())
  mock.timers.enable({ apis: ['setInterval'] })
  const react = reactFakes()
  const seen: number[] = []
  const { Timeline } = await load('src/components/reservations/timeline.tsx', ['Timeline'], {
    ...fakes(),
    ...react.fakes,
    useLayoutEffect: () => {},
    useDismiss: () => {},
    buildTimeline: (input: Parameters<typeof buildTimeline>[0]) => (seen.push(input.nowMs), buildTimeline(input)),
  })
  let [clock, today] = [1000, '2026-10-19']
  const now = () => clock // stable, as the real one
  const view = react.mount<any>(() =>
    Timeline({
      plan: { zones: [], tables: [], serverNow: 1, timezone: 'Asia/Tokyo' },
      day: { date: '2026-10-20', today, timezone: 'Asia/Tokyo', rotationMinutes: 120, rotationRules: [], window: null },
      items: [], zones: [], now, actions: idle, filters: DEFAULT_FILTERS,
    }),
  )
  t.after(view.unmount)
  ;[clock, today] = [2000, '2026-10-20']
  view.rerender()
  assert.equal(seen.at(-1), 2000)
})
