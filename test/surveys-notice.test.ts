import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, find, sizePx, text } from './load-component.ts'
import { byId, flush, screen } from './surveys-screen-harness.ts'

// A change of criteria with the server out of reach: the list stays under its notice (docs/surveys.md).
test('a change of filter the server does not answer keeps the list under a notice, and "Reintentar" applies it', async (ctx) => {
  const items = [{ id: 1 }, { id: 2 }]
  const s = await screen(ctx, { status: 'new' }, { items, total: 2 })
  const notice = () => byId(s.view.current, 'surveys-stale')
  const cards = () => all(s.view.current, (e) => e.type === 'SurveyCard')
  const asked = async () => (await s.Route.options.loader({ deps: { status: 'new' }, context: {} }), (s.asked.at(-1) as { keep: number[] }).keep)
  cards()[0].props.keep(true)('failed') // a card whose action failed
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  assert.deepEqual(s.navigations, [], 'the error screen would take the place of the list')
  assert.equal(notice()!.props.role, 'alert')
  assert.match(text(notice()), /No se pudo actualizar la lista\. Puede que falten los últimos cambios\./)
  assert.deepEqual([cards().length, s.control('survey-status-filter').value], [2, 'replied'])
  s.set('survey-sort', 'best')
  await flush()
  assert.deepEqual([s.navigations.length, s.control('survey-status-filter').value, s.control('survey-sort').value], [0, 'replied', 'best'])
  s.state.up = true
  find(notice(), (e) => e.type === 'button' && text(e) === 'Reintentar')!.props.onClick()
  await flush()
  assert.deepEqual(s.written(), { status: 'replied', sort: 'best' }, 'both choices, from page 1')
  assert.equal(notice(), undefined)
  // The cards marked, which hold customer data, do not outlive the list.
  assert.deepEqual(await asked(), [1])
  s.view.unmount()
  assert.deepEqual(await asked(), [])
})

test('a page in the server\'s place is no answer to a change of filter; a session that is over goes on to the login', async (ctx) => {
  const s = await screen(ctx)
  s.state.user = new Response('<html></html>')
  s.set('survey-status-filter', 'replied')
  await flush()
  assert.deepEqual([s.navigations.length, !!byId(s.view.current, 'surveys-stale')], [0, true])
  s.state.user = null
  s.set('survey-status-filter', 'follow_up')
  await flush()
  assert.deepEqual([s.written(), byId(s.view.current, 'surveys-stale')], [{ status: 'follow_up' }, undefined])
})

test('only the latest of two checks navigates, and none once the list was left', async (ctx) => {
  const s = await screen(ctx)
  const answers: (() => void)[] = []
  s.state.check = () => new Promise((done) => answers.push(() => done({})))
  s.set('survey-status-filter', 'replied')
  s.set('survey-period', '30')
  answers[1]()
  answers[0]()
  await flush()
  assert.deepEqual([s.navigations.length, s.written()], [1, { status: 'replied', days: 30 }])
  s.set('survey-status-filter', 'new')
  s.state.path = '/reservations'
  answers[2]()
  await flush()
  assert.equal(s.navigations.length, 1)
  // Left and back on the same address before the answer: the screen that was left still writes nothing.
  s.state.path = '/surveys'
  s.set('survey-status-filter', 'new')
  s.view.unmount()
  answers[3]()
  await flush()
  assert.equal(s.navigations.length, 1)
})

test('a list that arrives by itself after a change without an answer drops the notice and what was asked', async (ctx) => {
  const s = await screen(ctx)
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  s.arrive({ key: '{"sort":"best"}' })
  assert.deepEqual([byId(s.view.current, 'surveys-stale'), s.control('survey-status-filter').value], [undefined, ''])
})

type Screen = Awaited<ReturnType<typeof screen>>
const pages = (s: Screen) => find(s.view.current, (e) => e.type === 'Pagination')!.props
const retry = (s: Screen) => find(byId(s.view.current, 'surveys-stale'), (e) => e.type === 'button')!.props.onClick()

test('the search, the period, the range, the pages and "Quitar filtros" ask the server first too', async (ctx) => {
  for (const [name, items, choose, written] of [
    ['search', 1, (s: Screen) => s.state.box!.apply('beto'), { status: 'new', q: 'beto' }],
    ['period', 1, (s: Screen) => s.set('survey-period', '30'), { status: 'new', days: 30 }],
    ['range', 1, (s: Screen) => (s.set('survey-period', 'range'), s.set('survey-from', '2026-10-01')), { status: 'new', from: '2026-10-01', to: '2026-10-19' }],
    ['page', 1, (s: Screen) => pages(s).onPage(2), { status: 'new', page: 2 }],
    ['clear', 0, (s: Screen) => s.control('surveys-clear').onClick(), {}],
  ] as const) {
    const s = await screen(ctx, { status: 'new' }, { items: items ? [{ id: 1 }] : [], total: items })
    s.state.up = false
    choose(s)
    await flush()
    assert.deepEqual([s.navigations.length, !!byId(s.view.current, 'surveys-stale')], [0, true], name)
    s.state.up = true
    retry(s)
    await flush()
    assert.deepEqual(s.written(), written, name)
  }
})

test('the notice is brought into view, clear of the top bar, at each change left without an answer', async (ctx) => {
  const s = await screen(ctx, {}, { items: [{ id: 1 }], total: 12, pages: 2 })
  s.state.up = false
  pages(s).onPage(2)
  await flush()
  const box = find(s.view.current, (e) => !!e.props.ref && !!byId(e, 'surveys-stale'))!
  const scrolled: unknown[] = []
  box.props.ref.current = { scrollIntoView: (how: unknown) => scrolled.push(how) } // the fake React attaches no element
  pages(s).onPage(2)
  await flush()
  retry(s)
  await flush()
  assert.deepEqual(JSON.parse(JSON.stringify(scrolled)), [{ block: 'nearest' }, { block: 'nearest' }])
  assert.ok(sizePx(box.props.className.split(' ').find((c: string) => c.startsWith('scroll-mt-')), { vars: { '--topbar-height': 146 } }) > 146)
})

test('while the server is asked the list says "Cargando…"; another list arriving drops a retry still out', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await screen(ctx, search)
  const list = () => find(s.view.current, (e) => e.type === 'section')!
  const busy = () => [list().props['aria-busy'], text(find(list(), (e) => e.props.role === 'status'))]
  s.state.up = false
  s.set('survey-status-filter', 'replied')
  await flush()
  let answer = () => {}
  s.state.check = () => new Promise((done) => (answer = () => done({})))
  retry(s)
  assert.deepEqual(busy(), [true, 'Cargando…'])
  Object.assign(search, { page: 2 }) // Back, say: the address and then its list
  s.arrive({ key: '{"page":2}' })
  assert.deepEqual(busy(), [false, ''])
  answer()
  await flush()
  assert.deepEqual(s.navigations, [], 'it would take the new list back to page 1')
})
