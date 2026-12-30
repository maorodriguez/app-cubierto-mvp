import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { expand, fakes, find, i18n, load, reactFakes, text } from './load-component.ts'
import { booking } from './booking-fixtures.ts'
import { openScreen as openReservations, VIEWS, type Search } from './reservations-screen-harness.ts'

// The date of /reservations across the restaurant's midnight, in the three views. The device runs on UTC and the restaurant on
// Tokyo time (+09:00).
process.env.TZ = 'UTC'

// The screen is opened ten seconds before the restaurant's midnight of 2026-10-19; the day-change check runs every 30 s.
async function openScreen(t: TestContext, initial: Search) {
  const ui = await openReservations(t, { ...initial, time: '23:59:50' })
  // The date each component of the current view is drawing.
  const shown = () =>
    initial.view === 'list' ? [ui.get('BookingList').date] : initial.view === 'timeline' ? [ui.get('Timeline').day.date] : [ui.get('PlanView').date, ui.get('ReservationPanel').day.date]
  const on = (date: string) => (initial.view === 'map' ? [date, date] : [date])
  return { shown, onDate: ui.pick, pass: ui.pass, on, url: ui.url }
}

for (const view of VIEWS) {
  test(`${view}: a screen on today moves to the new day at midnight`, async (t) => {
    const ui = await openScreen(t, { view })
    assert.deepEqual(ui.shown(), ui.on('2026-10-19'))
    await ui.pass(60_000)
    assert.deepEqual(ui.shown(), ui.on('2026-10-20'))
    assert.equal(ui.url(), undefined)
  })

  test(`${view}: a picked date stays through midnight and the periodic check`, async (t) => {
    const ui = await openScreen(t, { view, date: '2026-10-25' })
    await ui.pass(3 * 60_000)
    assert.deepEqual(ui.shown(), ui.on('2026-10-25'))
    assert.equal(ui.url(), '2026-10-25')
  })

  // The loaded "today" is still the 19th: the periodic check has not run since midnight.
  test(`${view}: the day that just ended, picked right after midnight, is not replaced by today`, async (t) => {
    const ui = await openScreen(t, { view, date: '2026-10-20' })
    await ui.pass(15_000) // 00:00:05
    await ui.onDate('2026-10-19') // "previous day"
    assert.deepEqual(ui.shown(), ui.on('2026-10-19'), 'the picked date was dropped: the screen shows the new today')
    assert.equal(ui.url(), '2026-10-19')
    await ui.pass(60_000)
    assert.deepEqual(ui.shown(), ui.on('2026-10-19'))
  })

  test(`${view}: the new today, picked right after midnight, still moves at the next midnight`, async (t) => {
    const ui = await openScreen(t, { view })
    await ui.pass(15_000) // 00:00:05
    await ui.onDate('2026-10-20') // "next day": it is today now
    assert.deepEqual(ui.shown(), ui.on('2026-10-20'))
    assert.equal(ui.url(), undefined, 'today was pinned in the URL')
    await ui.pass(24 * 60 * 60_000)
    assert.deepEqual(ui.shown(), ui.on('2026-10-21'))
  })
}

// The button gets the loaded "today" too: it must keep meaning today, not the day that just ended.
test('"Today", pressed right after midnight, goes to the new day', async (t) => {
  const ui = await openScreen(t, { view: 'map', date: '2026-10-25' })
  await ui.pass(15_000) // 00:00:05
  const { DateNav } = await load('src/components/reservations/date-nav.tsx', ['DateNav'], fakes())
  let picked: Promise<void> | undefined
  const nav = expand(DateNav({ date: '2026-10-25', today: '2026-10-19', onDate: (date: string) => (picked = ui.onDate(date)) }))
  find(nav, (e) => e.type === 'button' && text(e) === 'Today')!.props.onClick()
  await picked
  assert.deepEqual(ui.shown(), ui.on('2026-10-20'))
  assert.equal(ui.url(), undefined)
})

// The real survey dialog, on the props the screen gives it: its link can only be seen right after it is created.
async function surveyOnToday(t: TestContext, answer: () => unknown = () => ({ ok: true, path: '/r/casa/survey/tok', expiresAt: 0, publicAddress: { available: false } })) {
  const ui = await openReservations(t, { view: 'map', time: '23:59:50' })
  ;(globalThis as any).document = { activeElement: null, addEventListener() {}, removeEventListener() {} }
  ;(globalThis as any).window = { location: { origin: 'https://app.test' } }
  const react = reactFakes()
  const { SurveyDialog } = await load('src/components/surveys/survey-dialog.tsx', ['SurveyDialog'], {
    ...react.fakes,
    useT: i18n(),
    useModalFocus: () => {},
    getSurveyLink: async () => ({ ok: true, link: { state: 'none' }, timezone: 'Asia/Tokyo' }),
    createSurveyLink: async () => answer(),
  })
  ui.get('ReservationPanel').onSurvey(booking({ id: 7 }))
  let props = ui.get('SurveyDialog')
  const dialog = react.mount<any>(() => expand(SurveyDialog((props = ui.get('SurveyDialog') ?? props))))
  await ui.flush()
  const get = (id: string) => find(dialog.current, (e) => e.props['data-testid'] === id)
  return {
    ...ui,
    link: () => get('survey-link')?.props.value,
    create: async () => (get('survey-create')!.props.onClick(), await ui.flush()),
    close: async () => {
      find(dialog.current, (e) => e.props['aria-label'] === 'Close')!.props.onClick()
      dialog.unmount()
      await ui.flush()
    },
  }
}

test('a fresh survey link holds the midnight reload, which runs when the dialog closes', async (t) => {
  const ui = await surveyOnToday(t)
  await ui.create()
  await ui.pass(60_000) // past midnight and the periodic check
  assert.ok(ui.get('SurveyDialog'), 'the midnight reload closed the survey dialog: the link is lost')
  assert.equal(ui.link(), 'https://app.test/r/casa/survey/tok')
  assert.equal(ui.shown(), '2026-10-19')
  await ui.close()
  assert.equal(ui.get('SurveyDialog'), undefined)
  assert.equal(ui.shown(), '2026-10-20', 'the held reload did not run on close')
})

test('midnight while the link is still being created waits for it to be shown and closed', async (t) => {
  let answer!: (res: object) => void
  const ui = await surveyOnToday(t, () => new Promise((done) => (answer = done)))
  await ui.create()
  await ui.pass(60_000)
  assert.ok(ui.get('SurveyDialog'), 'the midnight reload closed the dialog while the link was being created')
  answer({ ok: true, path: '/r/casa/survey/tok', expiresAt: 0, publicAddress: { available: false } })
  await ui.flush()
  assert.equal(ui.link(), 'https://app.test/r/casa/survey/tok')
  assert.equal(ui.shown(), '2026-10-19')
  await ui.close()
  assert.equal(ui.shown(), '2026-10-20', 'the held reload did not run on close')
})

test('a survey dialog without a fresh link does not hold the midnight reload', async (t) => {
  const ui = await surveyOnToday(t)
  await ui.pass(60_000)
  assert.equal(ui.shown(), '2026-10-20')
  assert.equal(ui.get('SurveyDialog'), undefined)
})
