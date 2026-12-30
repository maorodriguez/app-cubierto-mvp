import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { find, load, reactFakes } from './load-component.ts'
import { byId, flush, screen } from './surveys-screen-harness.ts'

// What waits for the server to answer in the survey list: which choice wins, what goes, and where the focus lands.
type Screen = Awaited<ReturnType<typeof screen>>
const notice = (s: Screen) => byId(s.view.current, 'surveys-stale')
const retry = (s: Screen) => find(notice(s), (e) => e.type === 'button')!.props.onClick()
const pages = (s: Screen) => find(s.view.current, (e) => e.type === 'Pagination')!.props
const list = (s: Screen) => find(s.view.current, (e) => e.type === 'section')!.props
const status = (s: Screen) => s.control('survey-status-filter').value
const withList = (ctx: TestContext, search: Record<string, unknown> = {}) => screen(ctx, search, { items: [{ id: 1 }], total: 25, pages: 3 })
// Checks held until the test answers them.
function hold(s: Screen) {
  const answers: (() => Promise<unknown>)[] = []
  s.state.check = () => new Promise((done) => answers.push(async () => (done({}), await flush())))
  return answers
}

test('a page asked for while another filter waits opens that filter at page 1', async (ctx) => {
  const s = await withList(ctx)
  s.state.up = false
  s.set('survey-status-filter', 'new')
  await flush()
  s.state.up = true
  pages(s).onPage(2)
  await flush()
  assert.deepEqual(s.written(), { status: 'new' })
  pages(s).onPage(2)
  await flush()
  assert.deepEqual(s.written(), { page: 2 }, 'with nothing else waiting, the page asked for')
})

test('after a page change without an answer, "Anterior" or another filter lands on page 1', async (ctx) => {
  for (const next of [(s: Screen) => pages(s).onPage(1), (s: Screen) => s.set('survey-status-filter', 'new')]) {
    const s = await withList(ctx)
    s.state.up = false
    pages(s).onPage(2)
    await flush()
    s.state.up = true
    next(s)
    await flush()
    assert.equal(s.written().page, undefined)
  }
})

test('a list that arrives while the first check is out drops the choice and its "Cargando…"', async (ctx) => {
  const s = await withList(ctx)
  const answers = hold(s)
  s.set('survey-status-filter', 'new')
  assert.deepEqual([status(s), list(s)['aria-busy']], ['new', true])
  s.arrive() // the menu's link to the same address
  assert.deepEqual([status(s), list(s)['aria-busy']], ['', false])
  await answers[0]()
  assert.deepEqual(s.navigations, [])
})

test('the load still on its way for the address does not drop a choice made meanwhile', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await withList(ctx, search)
  search.status = 'replied' // chosen and navigated: its list has not arrived
  s.view.rerender()
  const answers = hold(s)
  s.set('survey-sort', 'best')
  s.arrive({ key: '{"status":"replied"}' })
  assert.equal(s.control('survey-sort').value, 'best')
  await answers[0]()
  assert.equal(s.written().sort, 'best')
})

test('letters typed before the last filter was applied, and sent while its list is on its way, stay and are applied', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const search: Record<string, unknown> = {}
  const s = await screen(ctx, search, {}, undefined, true)
  s.set('survey-q', 'xim') // its timer keeps the screen of now, with nothing loading
  search.status = 'new'
  s.view.rerender()
  const answers = hold(s)
  ctx.mock.timers.tick(300)
  s.arrive({ key: '{"status":"new"}' })
  assert.equal(s.control('survey-q').value, 'xim')
  await answers[0]()
  assert.deepEqual(s.written(), { status: 'new', q: 'xim' })
})

test('a filter put back leaves the same address, whose reading does not drop the choice made meanwhile', async (ctx) => {
  const s = await withList(ctx)
  s.set('survey-status-filter', 'new')
  s.set('survey-status-filter', '')
  await flush()
  assert.deepEqual(s.written(), {})
  s.state.fetching = true
  const answers = hold(s)
  s.set('survey-sort', 'best')
  s.arrive()
  s.state.fetching = false
  assert.equal(s.control('survey-sort').value, 'best')
  await answers[0]()
  assert.deepEqual(s.written(), { sort: 'best' })
})

test('dates typed after the ones being checked stay when those are dropped', async (ctx) => {
  for (const up of [true, false]) {
    const s = await withList(ctx)
    if (up) hold(s) // the first check still out
    else s.state.up = false // under the notice
    s.set('survey-period', 'range')
    s.set('survey-from', '2026-10-01')
    await flush()
    s.set('survey-to', '2026-09-20') // no range: nothing is asked
    s.arrive() // read again after an action
    assert.deepEqual(['survey-period', 'survey-from', 'survey-to'].map((id) => byId(s.view.current, id)?.props.value), ['range', '2026-10-01', '2026-09-20'])
    assert.deepEqual([list(s)['aria-busy'], notice(s), s.navigations], [false, undefined, []])
  }
})

test('the next reading after the awaited load does drop the choice still being checked', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await withList(ctx, search)
  search.status = 'replied'
  s.view.rerender()
  const answers = hold(s)
  s.set('survey-sort', 'best')
  s.arrive({ key: '{"status":"replied"}' }) // the load on its way
  s.arrive() // read again
  assert.deepEqual([s.control('survey-sort').value, list(s)['aria-busy']], ['recent', false])
  await answers[0]()
  assert.deepEqual(s.navigations, [])
})

test('"Reintentar" after the address changed applies nothing that waited from before', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await withList(ctx, search)
  s.state.up = false
  s.set('survey-status-filter', 'new')
  await flush()
  search.sort = 'worst' // a link, not loaded yet
  s.view.rerender()
  s.state.up = true
  retry(s)
  await flush()
  assert.deepEqual([s.navigations.length, status(s), notice(s)], [0, '', undefined])
})

test('a newer search that drops an overtaken one keeps what is in the box', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const search: Record<string, unknown> = {}
  const s = await screen(ctx, search, {}, undefined, true)
  const answers = hold(s)
  const type = async (value: string) => {
    s.set('survey-q', value)
    ctx.mock.timers.tick(300)
    await flush()
  }
  await type('ana')
  search.sort = 'worst'
  s.view.rerender()
  await type('bea')
  assert.equal(s.control('survey-q').value, 'bea')
  await answers[1]()
  assert.deepEqual(s.written(), { sort: 'worst', q: 'bea' })
})

test('a newer date that drops an overtaken one keeps what is in the date boxes', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await withList(ctx, search)
  const answers = hold(s)
  s.set('survey-period', 'range')
  s.set('survey-from', '2026-10-01')
  search.sort = 'worst'
  s.view.rerender()
  s.set('survey-from', '2026-10-05')
  assert.equal(s.control('survey-from').value, '2026-10-05')
  await answers[1]()
  assert.deepEqual(s.written(), { sort: 'worst', from: '2026-10-05', to: '2026-10-19' })
})

test('a period chosen over dates that make no range is the one applied', async (ctx) => {
  const s = await withList(ctx)
  s.set('survey-period', 'range')
  s.set('survey-to', '2026-01-01')
  s.view.batch(() => s.set('survey-period', '30')) // the dates are still the old ones while the choice is asked
  await flush()
  assert.deepEqual(s.written(), { days: 30 })
})

test('a choice overtaken by the address is not applied after another one', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await withList(ctx, search)
  const answers = hold(s)
  s.set('survey-status-filter', 'new')
  search.sort = 'worst' // a link, not loaded yet
  s.view.rerender()
  s.set('survey-period', '30')
  await answers[0]()
  await answers[1]()
  assert.equal(s.navigations.length, 1)
  assert.deepEqual(s.written(), { sort: 'worst', days: 30 }, 'the address, and only the later choice')
})

test('no control applies dates that the boxes have replaced with ones that make no range', async (ctx) => {
  const s = await withList(ctx)
  s.set('survey-period', 'range')
  s.state.up = false
  s.set('survey-from', '2026-10-01')
  await flush()
  s.set('survey-to', '2026-09-01')
  s.state.up = true
  s.set('survey-sort', 'best')
  await flush()
  assert.deepEqual(s.written(), { sort: 'best' })
})

test('"Reintentar" drops a period still waiting once the boxes make no range', async (ctx) => {
  const s = await withList(ctx)
  s.state.up = false
  s.set('survey-period', '30')
  await flush()
  s.set('survey-period', 'range')
  s.set('survey-to', '2026-01-01')
  s.state.up = true
  retry(s)
  await flush()
  assert.deepEqual(s.written(), {})
})

test('a "Reintentar" that works hands the focus to the list, and a filter change leaves it where it is', async (ctx) => {
  const doc = (globalThis as { document?: unknown }).document
  ctx.after(() => ((globalThis as { document?: unknown }).document = doc))
  let inNotice = false
  const focused: string[] = []
  ;(globalThis as { document?: unknown }).document = { activeElement: { closest: (selector: string) => (inNotice && selector === '[data-stale]' ? {} : null) } }
  const s = await withList(ctx)
  list(s).ref.current = { focus: () => focused.push('list') }
  assert.equal(list(s).tabIndex, -1)
  s.set('survey-status-filter', 'new')
  await flush()
  assert.deepEqual(focused, [])
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  assert.ok('data-stale' in notice(s)!.props, 'what the focus check looks for')
  inNotice = true
  retry(s)
  await flush()
  assert.deepEqual(focused, [], 'not while it still fails')
  s.state.up = true
  retry(s)
  await flush()
  assert.deepEqual(focused, ['list'])
})

test('a page in the place of the server is no answer, and a session over is one only for a change of screen', async () => {
  let user: unknown = {}
  const { serverAnswers } = await load<any>('src/components/server-answers.ts', ['serverAnswers'], { getMe: async () => user })
  assert.deepEqual([await serverAnswers(), await serverAnswers(true)], [true, true])
  user = null
  assert.deepEqual([await serverAnswers(), await serverAnswers(true)], [true, false])
  user = new Response('<html></html>')
  assert.equal(await serverAnswers(), false)
})

// The shared search box itself.
async function searchBox(ctx: TestContext) {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const react = reactFakes()
  const sent: string[] = []
  let q = ''
  const { useSearchText } = await load<any>('src/components/events/use-search-text.ts', ['useSearchText'], { ...react.fakes, useStillHere: () => () => true })
  const view = react.mount<any>(() => useSearchText(q, (text: string) => sent.push(text)))
  return { sent, box: () => view.current, url: (next: string) => ((q = next), view.rerender()), tick: () => ctx.mock.timers.tick(300) }
}

test('useSearchText: its own text coming back from the URL does not erase newer letters', async (ctx) => {
  const s = await searchBox(ctx)
  s.box().type('an ')
  s.tick()
  s.box().type('an maria')
  s.url('an') // the trimmed text that was sent
  assert.equal(s.box().text, 'an maria')
  s.tick()
  assert.deepEqual(s.sent, ['an', 'an maria'])
})

test('useSearchText: a text sent and not applied goes back, unless newer letters wait or nothing was sent', async (ctx) => {
  const s = await searchBox(ctx)
  s.box().type('ana')
  s.box().revert('')
  assert.equal(s.box().text, 'ana', 'still waiting')
  s.tick()
  s.box().revert('')
  assert.equal(s.box().text, '', 'sent')
  s.box().type('bea')
  s.box().reset()
  s.box().revert('eva')
  assert.equal(s.box().text, 'eva', 'nothing waits after a reset')
  // Reverted to `eva`: that text coming from the URL changes nothing typed since.
  s.box().type('eva m')
  s.url('eva')
  assert.equal(s.box().text, 'eva m')
})
