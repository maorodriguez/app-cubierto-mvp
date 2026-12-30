import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { openScreen, VIEW_NAME, VIEWS, type Search } from './reservations-screen-harness.ts'

// "Today" on /reservations right after the restaurant's midnight, when what the route loaded is older than the clock.
process.env.TZ = 'UTC'

// 23:58: "next day" as many times as asked, so those days stay cached with that load's clock. Then midnight passes.
async function browseThenMidnight(t: TestContext, options: Parameters<typeof openScreen>[1], days: string[]) {
  const ui = await openScreen(t, options)
  for (const day of days) await ui.pick(day)
  await ui.passUntil('00:00:30')
  return ui
}

for (const view of VIEWS) {
  test(`${view}: back to a cached day after midnight, "previous day" keeps the day that just ended`, async (t) => {
    const ui = await browseThenMidnight(t, { view }, ['2026-10-20', '2026-10-21'])
    await ui.back('2026-10-20')
    await ui.pick('2026-10-19')
    assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
    assert.equal(ui.shown(), '2026-10-19')
  })

  test(`${view}: back to a cached day after midnight, "previous day" onto the new today does not pin it`, async (t) => {
    const ui = await browseThenMidnight(t, { view }, ['2026-10-20', '2026-10-21', '2026-10-22'])
    await ui.back('2026-10-21')
    await ui.pick('2026-10-20')
    assert.equal(ui.url(), undefined, 'today was pinned in the URL')
    assert.equal(ui.shown(), '2026-10-20')
  })
}

test('a pick made while the cached day is still being loaded again is kept', async (t) => {
  const ui = await browseThenMidnight(t, { connected: true }, ['2026-10-20', '2026-10-21'])
  const answer = ui.stall()
  await ui.back('2026-10-20')
  await ui.pick('2026-10-19')
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
  await answer()
  assert.equal(ui.shown(), '2026-10-19')
})

test('a device clock that was fast at load and is corrected does not drop a pick after midnight', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:50:00', deviceAhead: 5 * 60_000 })
  ui.correctDeviceClock()
  await ui.passUntil('00:01:00')
  await ui.pick('2026-10-19')
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
  assert.equal(ui.shown(), '2026-10-19')
})

test('a device that slept through midnight asks the server again and does not drop a pick', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:50:00' })
  ui.sleep(8 * 60 * 60_000)
  await ui.pass(10_000)
  await ui.pick('2026-10-19')
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
  assert.equal(ui.shown(), '2026-10-19')
})

test('the timers follow a device clock corrected while the screen is open', async (t) => {
  const ui = await openScreen(t, { view: 'list', deviceAhead: 5 * 60_000 })
  ui.correctDeviceClock()
  await ui.pass(10_000)
  assert.equal(ui.get('BookingList').now(), ui.serverNow())
})

// From here on the screen was opened at 23:59:50 and it is 00:00:05: the day-change check has not reloaded the route yet.
async function justAfterMidnight(t: TestContext, options: Parameters<typeof openScreen>[1]) {
  const ui = await openScreen(t, { ...options, time: '23:59:50' })
  await ui.pass(15_000)
  return ui
}
const formDates = (ui: Awaited<ReturnType<typeof openScreen>>) => [ui.get('ReservationForm').initial.date, ui.get('ReservationForm').today]

for (const view of VIEWS) {
  test(`${view}: a new booking right after midnight starts on the new today`, async (t) => {
    const ui = await justAfterMidnight(t, { view })
    ui.get(VIEW_NAME[view]).onNew()
    assert.deepEqual(formDates(ui), ['2026-10-20', '2026-10-20'], '[form date, earliest date]')
  })

  test(`${view}: editing a booking without a date right after midnight starts on the new today`, async (t) => {
    const ui = await justAfterMidnight(t, { view })
    ui.get(VIEW_NAME[view]).onEdit({ id: 1, date: null })
    assert.deepEqual(formDates(ui), ['2026-10-20', '2026-10-20'], '[form date, earliest date]')
  })
}

test('walk-in right after midnight: not offered on the day that just ended', async (t) => {
  const ui = await justAfterMidnight(t, {})
  assert.equal(ui.get('KpiStrip').onWalkIn, undefined, 'the strip still offers it for yesterday')
  assert.equal(ui.get('ReservationPanel').onWalkIn, undefined, 'the panel still offers it for yesterday')
})

// The "today" each view draws (the "Today" label and the Seat button come from it).
const drawnToday = (ui: Awaited<ReturnType<typeof openScreen>>, view: Search['view']) => (view === 'list' ? ui.get('BookingList').today : ui.get(VIEW_NAME[view]).day.today)

for (const view of VIEWS) {
  test(`${view}: right after midnight the view draws the new today`, async (t) => {
    const ui = await justAfterMidnight(t, { view, date: '2026-10-19' })
    assert.equal(drawnToday(ui, view), '2026-10-20')
  })

  // The device sleeps from 23:30 to 00:10 and is used before any timer runs or the server is asked.
  for (const server of ['up', 'down']) {
    const wake = async (t: TestContext, date?: string) => {
      const ui = await openScreen(t, { view, date, time: '23:30:00' })
      ui.sleep(40 * 60_000)
      if (server === 'down') ui.stall()
      return ui
    }

    test(`${view}: a pick made on waking past midnight is kept, server ${server}`, async (t) => {
      const ui = await wake(t, '2026-10-20')
      await ui.pick('2026-10-19') // "previous day"
      assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
    })

    test(`${view}: "next day" pressed on waking past midnight does not pin the new today, server ${server}`, async (t) => {
      const ui = await wake(t)
      await ui.pick('2026-10-20')
      assert.equal(ui.url(), undefined, 'today was pinned in the URL')
    })
  }
}

test('a pick made after 10 minutes awake with the server down is kept', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-20', time: '23:30:00' })
  ui.sleep(40 * 60_000)
  ui.stall()
  await ui.pass(10 * 60_000)
  await ui.pick('2026-10-19')
  assert.equal(ui.url(), '2026-10-19', 'the pick was lost')
})

test('a monotonic clock that ran fast is corrected by the next server answer', async (t) => {
  const ui = await openScreen(t, { date: '2026-10-25', time: '23:50:00' })
  ui.driftMonotonic(15 * 60_000)
  await ui.pass(10_000)
  await ui.pick('2026-10-20') // still tomorrow
  assert.equal(ui.url(), '2026-10-20', 'taken for today')
})

// The walk-in picker is open, so no reload covers for the redraw. The clock is set 400 ms ahead and then the plan changes.
test('the midnight redraw is not lost when the device clock is a little ahead', async (t) => {
  const ui = await openScreen(t, { time: '23:59:00' })
  ui.get('KpiStrip').onWalkIn()
  ui.setDeviceAhead(400)
  ui.get('WalkInDialog').onSeated('1S', { bookingId: 1 })
  await ui.pass(59_000)
  await ui.pass(3_000, 50)
  assert.equal(ui.get('KpiStrip').onWalkIn, undefined, 'the screen was drawn before midnight and not again')
})

test('walk-in right after midnight: the Timeline takes its own from the same today', async (t) => {
  const ended = await justAfterMidnight(t, { view: 'timeline' })
  assert.equal(ended.get('Timeline').onWalkIn, undefined, 'still offered for yesterday')
})

test('walk-in right after midnight: offered on the day that just began', async (t) => {
  const ui = await justAfterMidnight(t, { date: '2026-10-20' })
  assert.equal(typeof ui.get('KpiStrip').onWalkIn, 'function', 'the strip does not offer it for today')
  assert.equal(typeof ui.get('ReservationPanel').onWalkIn, 'function', 'the panel does not offer it for today')
})
