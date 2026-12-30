import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, find } from './load-component.ts'
import { byId, flush, screen } from './surveys-screen-harness.ts'

// What the list under its notice lets go of: another account's cards, and a change asked for that a later choice or reading overtakes.
type Screen = Awaited<ReturnType<typeof screen>>
const notice = (s: Screen) => byId(s.view.current, 'surveys-stale')
const retry = (s: Screen) => find(notice(s), (e) => e.type === 'button')!.props.onClick()
const cards = (s: Screen) => all(s.view.current, (e) => e.type === 'SurveyCard')
const arrive = (s: Screen, data: object) => s.arrive(data)
const range = (s: Screen) => [s.control('survey-period').value, byId(s.view.current, 'survey-from')?.props.value]
// A check held until the returned function answers it.
function held(s: Screen) {
  let answer = () => {}
  s.state.check = () => new Promise((done) => (answer = () => done({})))
  return async () => ((s.state.check = undefined), answer(), await flush())
}

for (const outage of [true, false]) {
  test(`another account's list takes none of the cards kept for the one before, ${outage ? 'after an outage' : 'with the server up'}`, async (ctx) => {
    const s = await screen(ctx, {}, { account: '1:1', items: [{ id: 1 }, { id: 2 }], total: 2 })
    assert.equal(s.page().props.key, '1:1')
    cards(s)[0].props.keep(true)('failed') // a card whose action failed
    if (outage) {
      s.state.up = false
      s.set('survey-status-filter', 'new')
      await flush()
      s.state.up = true
      retry(s)
      await flush()
    }
    arrive(s, { account: '2:1', items: [{ id: 5 }], total: 1, key: '{"status":"new"}' })
    assert.deepEqual(cards(s).map((c) => c.props.survey.id), [5])
    assert.equal(s.page().props.key, '2:1', 'the list is remounted: typed text and pending choices go too')
  })
}

test('a search dropped with the notice leaves the box, unless newer letters are waiting', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  for (const newer of [false, true]) {
    const search: Record<string, unknown> = { status: 'new' }
    const s = await screen(ctx, search, {}, undefined, true)
    s.state.up = false
    s.set('survey-q', 'zzzz')
    ctx.mock.timers.tick(300)
    await flush()
    assert.ok(notice(s))
    if (newer) s.set('survey-q', 'zzzzab')
    delete search.status // the menu's link: the whole list
    arrive(s, { key: '{}' })
    assert.deepEqual([notice(s), s.control('survey-q').value], [undefined, newer ? 'zzzzab' : ''])
  }
})

test('a range or period dropped with the notice leaves its controls, for the ones of the list', async (ctx) => {
  for (const [list, choose, shown] of [
    [{}, (s: Screen) => (s.set('survey-period', 'range'), s.set('survey-from', '2026-10-01')), ['7', undefined]],
    [{ from: '2026-09-01', to: '2026-09-30' }, (s: Screen) => s.set('survey-period', '30'), ['range', '2026-09-01']],
  ] as const) {
    const s = await screen(ctx, { ...list })
    s.state.up = false
    choose(s)
    await flush()
    arrive(s, { key: 'another' })
    assert.deepEqual([notice(s), ...range(s)], [undefined, ...shown])
  }
})

test('the list read again under the notice drops it, with what was asked', async (ctx) => {
  const s = await screen(ctx, {}, { items: [{ id: 1 }], total: 1 })
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  arrive(s, { items: [{ id: 1, status: 'new' }] }) // the same criteria
  assert.deepEqual([notice(s), s.control('survey-status-filter').value], [undefined, ''])
  s.state.up = true
  s.set('survey-sort', 'best')
  await flush()
  assert.deepEqual(s.written(), { sort: 'best' }, 'the filter dropped is not applied later')
})

test('a second choice made while a check is out shows, and a reading meanwhile does not take it away', async (ctx) => {
  const s = await screen(ctx)
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  const answer = held(s)
  retry(s)
  s.set('survey-sort', 'best')
  assert.equal(s.control('survey-sort').value, 'best')
  arrive(s, { items: [{ id: 1 }], total: 1 })
  assert.equal(s.control('survey-sort').value, 'best')
  await answer()
  assert.deepEqual([s.navigations.length, s.written()], [1, { status: 'replied', sort: 'best' }])
})

test('a change whose address was left while the server was asked is not applied', async (ctx) => {
  const search: Record<string, unknown> = { status: 'new' }
  const s = await screen(ctx, search)
  const answer = held(s)
  s.set('survey-sort', 'best')
  delete search.status // the menu's link, before the answer
  await answer()
  assert.deepEqual([s.navigations, s.control('survey-sort').value], [[], 'recent'])
})

test('a check answered while another screen is loading leaves nothing waiting on the list', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await screen(ctx, { status: 'new', q: 'ana' }, {}, undefined, true)
  const answer = held(s)
  s.set('survey-status-filter', 'replied')
  s.set('survey-q', 'bob')
  ctx.mock.timers.tick(300)
  // The menu's link, not loaded yet: the list is still up, and Back would bring its address again.
  Object.assign(s.location, { pathname: '/reservations', search: {} })
  await answer()
  const list = find(s.view.current, (e) => e.type === 'section')!
  assert.deepEqual([s.navigations, list.props['aria-busy'], s.control('survey-status-filter').value, s.control('survey-q').value], [[], false, 'new', 'ana'])
})

// A range on screen under an address that takes what the screen writes, when `land` says so.
async function ranged(ctx: Parameters<typeof screen>[0]) {
  const search: Record<string, unknown> = { from: '2026-10-10', to: '2026-10-18' }
  const s = await screen(ctx, search)
  const show = (next: object) => {
    for (const k of Object.keys(search)) delete search[k]
    Object.assign(search, next)
    s.view.rerender()
  }
  return { s, show, land: () => show(s.written()) }
}

test('a date typed while an earlier one is checked is not replaced by it', async (ctx) => {
  const { s, show, land } = await ranged(ctx)
  let answer = held(s)
  s.set('survey-from', '2026-10-02')
  s.set('survey-from', '0002-10-02') // the year half typed: no range, nothing asked
  await answer()
  land()
  assert.deepEqual(range(s), ['range', '0002-10-02'])
  // An address from elsewhere still writes the boxes, also one that was written from here before.
  for (const from of ['2026-10-01', '2026-10-02']) {
    show({ from, to: '2026-10-18' })
    assert.deepEqual(range(s), ['range', from])
  }
  answer = held(s)
  s.set('survey-from', '2026-10-03')
  await answer()
  held(s)
  s.set('survey-from', '2026-10-04') // typed before the address of the one before shows
  land()
  assert.deepEqual(range(s), ['range', '2026-10-04'])
})

test('a period chosen while another is checked stays chosen', async (ctx) => {
  const { s, land } = await ranged(ctx)
  const answer = held(s)
  s.set('survey-period', '30')
  s.set('survey-period', 'range')
  await answer()
  land()
  assert.deepEqual([...range(s), byId(s.view.current, 'survey-to')?.props.value], ['range', '2026-09-20', '2026-10-19'])
})

test('"Reintentar" does not bring back a date replaced by one that makes no range', async (ctx) => {
  const { s, land } = await ranged(ctx)
  s.state.up = false
  s.set('survey-from', '2026-10-02')
  s.set('survey-status-filter', 'replied')
  await flush()
  s.set('survey-from', '2026-10-25') // after "Hasta"
  s.state.up = true
  retry(s)
  await flush()
  assert.deepEqual(s.written(), { from: '2026-10-10', to: '2026-10-18', status: 'replied' }, 'what the controls show')
  land()
  assert.deepEqual([notice(s), ...range(s)], [undefined, 'range', '2026-10-25'])
})
