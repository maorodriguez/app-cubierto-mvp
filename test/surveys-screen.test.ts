import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, find, i18n, load, render, text, type Element } from './load-component.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'
import { SURVEY, card } from './survey-card-harness.ts'

import { byId, flush, screen, summary } from './surveys-screen-harness.ts'

test('the two averages get their own figures; with nothing at all it explains where links come from', async (ctx) => {
  const s = await screen(ctx, {}, { any: false })
  const cards = all(s.view.current, (e) => e.type === 'SummaryCard')
  assert.deepEqual(cards.map((c) => [c.props.title, c.props.summary]), [['Calificación general', s.loaded.general], ['Calificación promedio', s.loaded.period]])
  assert.match(text(byId(s.view.current, 'surveys-empty')), /Reservas/)
  assert.equal(find(byId(s.view.current, 'surveys-empty'), (e) => e.props.to === '/reservations') !== undefined, true)
  assert.equal(byId(s.view.current, 'surveys-clear'), undefined)
})

test('nothing matching offers to clear the criteria, keeping the sorting', async (ctx) => {
  const search = { status: 'replied', days: 30, q: 'ana', sort: 'worst' }
  const s = await screen(ctx, search)
  s.control('surveys-clear').onClick()
  await flush()
  assert.equal(s.state.resets, 1)
  assert.deepEqual(s.written(), { sort: 'worst' })
  // Without any criterion there is nothing to clear.
  assert.equal(byId((await screen(ctx)).view.current, 'surveys-clear'), undefined)
})

test('the sort control offers the default and every sort the address accepts', async (ctx) => {
  const options = all((await screen(ctx)).control('survey-sort').children, (e) => e.type === 'option').map((o) => [o.props.value, text(o)])
  assert.deepEqual(options, [['recent', 'Más recientes'], ['oldest', 'Más antiguas'], ['best', 'Mejor calificadas'], ['worst', 'Peor calificadas']])
  for (const [sort] of options.slice(1)) assert.equal(surveysSearchSchema.parse({ sort }).sort, sort)
})

test('each change of criteria returns to page 1 and default values are not written', async (ctx) => {
  const s = await screen(ctx, { status: 'replied', days: 90, sort: 'best' })
  for (const [id, value, expected] of [
    ['survey-status-filter', '', { days: 90, sort: 'best' }],
    ['survey-status-filter', 'follow_up', { status: 'follow_up', days: 90, sort: 'best' }],
    ['survey-period', '7', { status: 'replied', sort: 'best' }],
    ['survey-period', '30', { status: 'replied', days: 30, sort: 'best' }],
    ['survey-sort', 'recent', { status: 'replied', days: 90 }],
  ] as const) {
    s.set(id, value)
    await flush()
    assert.equal(s.navigations.at(-1).replace, true)
    assert.deepEqual(s.written(), expected, `${id}=${value}`)
  }
})

test('a chosen range reaches the address only once valid, and says why it does not', async (ctx) => {
  const s = await screen(ctx)
  s.set('survey-period', 'range')
  await flush()
  assert.deepEqual([s.control('survey-from').value, s.control('survey-to').value, s.navigations], ['2026-10-13', '2026-10-19', []])
  const alert = () => find(s.view.current, (e) => e.props.role === 'alert')
  s.set('survey-from', '2026-10-20')
  await flush()
  assert.deepEqual(s.navigations, [])
  assert.match(text(alert()), /366/)
  s.set('survey-from', '2026-10-01')
  await flush()
  assert.equal(alert(), undefined)
  assert.deepEqual(s.written(), { from: '2026-10-01', to: '2026-10-19' })
})

test('the list shows one card per survey and writes the page only after the first', async (ctx) => {
  const items = [{ id: 1 }, { id: 2 }]
  const s = await screen(ctx, {}, { items, total: 12, pages: 2 })
  assert.deepEqual(all(s.view.current, (e) => e.type === 'SurveyCard').map((c) => c.props.survey), items)
  const pages = find(s.view.current, (e) => e.type === 'Pagination')!.props
  pages.onPage(2)
  await flush()
  assert.deepEqual(s.written(), { page: 2 })
  pages.onPage(1)
  await flush()
  assert.deepEqual(s.written(), {})
})

test('the loader asks for the criteria of the address, and a card that saved reloads', async (ctx) => {
  const search = { status: 'replied', days: 30, q: 'ana', sort: 'worst', page: 2 }
  const s = await screen(ctx, search, { items: [{ id: 1 }], total: 1 })
  const deps = s.Route.options.loaderDeps({ search })
  await s.Route.options.loader({ deps, context: {} })
  assert.deepEqual(JSON.parse(JSON.stringify(s.asked)), [{ ...search, keep: [] }])
  await find(s.view.current, (e) => e.type === 'SurveyCard')!.props.reload()
  assert.equal(s.state.invalidations, 1)
})

test('the loader counts the list loads in the browser only: the server is one process for everyone', async (ctx) => {
  const s = await screen(ctx)
  const asked = async () => (await s.Route.options.loader({ deps: {}, context: {} })).asked
  assert.deepEqual([await asked(), await asked()], [0, 0])
  Object.assign(globalThis, { window: {} })
  ctx.after(() => delete (globalThis as { window?: unknown }).window)
  assert.deepEqual([await asked(), await asked()], [1, 2])
})

test('a summary: the average, the four figures and the three totals; "N/A" without answers', async () => {
  const show = async (value: object) => {
    const view = await render('src/components/surveys/summary-card.tsx', 'SummaryCard', { title: 'T', summary: value, testId: 's' }, { useT: i18n('es') })
    return ['overall', 'food', 'ambience', 'experience', 'service', 'ratings', 'comments', 'customers'].map((key) => text(byId(view, `s-${key}`)))
  }
  assert.deepEqual(await show(summary({ overall: 14 / 3, food: 5, ambience: 4, experience: 4.5, service: 3, ratings: 3, comments: 2, customers: 1 })), ['4.67', '5', '4', '4.5', '3', '3', '2', '1'])
  assert.deepEqual(await show(summary()), ['N/A', 'N/A', 'N/A', 'N/A', 'N/A', '0', '0', '0'])
})

test('an answered card: origin, its three dates, the ratings, the average and "No hay comentarios"', async () => {
  const answered = { origin: 'qr', linkDate: '2026-10-17', bookingDate: '2026-10-16', answerDate: '2026-10-18', ratings: { food: 5, ambience: 4, experience: 5, service: 4 }, average: 4.5 }
  const { view } = await card(answered)
  const shown = text(view.current)
  for (const value of ['QR', '2026-10-17', '2026-10-16', '2026-10-18', 'Comida5', 'Ambiente4', 'Experiencia5', 'Servicio4']) assert.ok(shown.includes(value), value)
  assert.equal(text(byId(view.current, 'survey-average')), '4.5')
  assert.equal(text(byId(view.current, 'survey-comment')), 'No hay comentarios')
  assert.equal(text(byId((await card({ ...answered, comment: 'Muy rico' })).view.current, 'survey-comment')), 'Muy rico')
})

test('each status has its fixed color', async () => {
  for (const [status, color] of [['new', 'bg-nuevo'], ['in_progress', 'bg-alerta'], ['follow_up', 'bg-cancelada'], ['replied', 'bg-sentada']]) {
    const { view } = await card({ status })
    assert.ok(find(view.current, (e) => String(e.props.className).split(' ').includes(color)), `${status}: ${color}`)
  }
})

// Lost, answered by something else in the server's place, or a server error.
const noUsableAnswer = [() => Promise.reject(new Error('network')), () => ({}), () => ({ message: 'proxy' }), () => null, () => '<html>', () => ({ ok: 'false' }), () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), () => ({ error: { key: 'survey.error.statusChanged' } })]

test('a status refused or left without a usable answer shows its message, reads the list again and lets nothing go', async () => {
  for (const [saved, message] of [
    [() => ({ ok: false, error: { key: 'survey.error.statusChanged' } }), i18n('es')().t('survey.error.statusChanged')],
    ...noUsableAnswer.map((saved) => [saved, i18n('es')().t('surveys.unconfirmed')] as const),
  ] as const) {
    const c = await card({}, saved)
    byId(c.view.current, 'survey-status')!.props.onChange({ target: { value: 'replied' } })
    await flush()
    assert.equal(text(byId(c.view.current, 'survey-card-error')), message)
    assert.equal(byId(c.view.current, 'survey-status')!.props.value, 'new')
    assert.deepEqual([c.state.reloads, c.state.marked, c.state.released], [1, 1, 0], 'the reload brings the stored status')
    assert.equal(afterMessage(c.view.current), 'status', 'right under the status control')
    assert.equal(describedBy(c.view.current), byId(c.view.current, 'survey-card-error')!.props.id, 'the control is described by it')
  }
})

const describedBy = (card: unknown) => byId(card, 'survey-status')!.props['aria-describedby']

// What the card draws just above its message.
function afterMessage(card: any) {
  const parts = [card.props.children].flat().filter(Boolean)
  const above = parts[parts.findIndex((p: Element) => p.props['data-testid'] === 'survey-card-error') - 1]
  return byId(above, 'survey-status') ? 'status' : find(above, (e) => e.type === 'form') ? 'comments' : above?.type
}

test('a comment refused or failed leaves its message under the comments and keeps what was typed', async () => {
  for (const saved of [() => ({ ok: false, error: { key: 'survey.error.statusChanged' } }), ...noUsableAnswer]) {
    const c = await card({}, saved)
    find(c.view.current, (e) => e.type === 'textarea')!.props.onChange({ target: { value: 'llamar' } })
    find(c.view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
    await flush()
    assert.equal(find(c.view.current, (e) => e.type === 'textarea')!.props.value, 'llamar')
    assert.deepEqual([c.state.reloads, c.state.released], [1, 0])
    assert.equal(afterMessage(c.view.current), 'comments')
    assert.equal(describedBy(c.view.current), undefined, 'it is not about the status')
  }
})

test('a comment that could not be deleted leaves its message under the comments', async () => {
  const c = await card({ notes: [{ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 }] }, () => Promise.reject(new Error('network')))
  assert.equal(describedBy(c.view.current), undefined)
  await c.press('note-delete-8')
  await c.press('note-delete-confirm-8')
  assert.equal(afterMessage(c.view.current), 'comments')
})

test('internal comments: author and date, deleted only after confirming, and a saved one empties the box', async () => {
  const c = await card({ notes: [{ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 }] })
  assert.match(text(c.view.current), /llamaradmin@x\.co42/)
  await c.press('note-delete-8')
  assert.deepEqual(c.calls, [])
  await c.press('note-delete-confirm-8')
  assert.deepEqual(c.calls, [['delete', { id: 8 }]])

  const box = () => find(c.view.current, (e: Element) => e.type === 'textarea')!
  box().props.onChange({ target: { value: 'hecho' } })
  find(c.view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
  await flush()
  assert.deepEqual(c.calls.at(-1), ['add', { surveyId: 3, text: 'hecho' }])
  assert.deepEqual([box().props.value, c.state.reloads], ['', 2])
})

test('internal comments: cancelling a deletion closes the question and sends nothing', async () => {
  const c = await card({ notes: [{ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 }] })
  await c.press('note-delete-8')
  find(c.view.current, (e) => e.type === 'button' && text(e) === i18n('es')().t('common.cancel'))!.props.onClick()
  assert.equal(byId(c.view.current, 'note-delete-confirm-8'), undefined)
  assert.ok(byId(c.view.current, 'note-delete-8'))
  assert.deepEqual(c.calls, [])
})

test('the search box shows what is typed, and its text reaches the address from page 1', async (ctx) => {
  const s = await screen(ctx, { q: 'ana', status: 'replied' })
  assert.equal(s.state.box!.value, 'ana')
  assert.equal(s.control('survey-q').value, 'en la caja')
  s.set('survey-q', 'anab')
  assert.deepEqual([s.state.typed, s.navigations], [['anab'], []])
  s.state.box!.apply('beto')
  await flush()
  assert.deepEqual(s.written(), { q: 'beto', status: 'replied' })
  s.state.box!.apply('')
  await flush()
  assert.deepEqual(s.written(), { status: 'replied' })
})

test('a text still waiting when another screen was asked for is applied on coming back before it opened', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await screen(ctx, {}, {}, undefined, true)
  s.set('survey-q', 'ana')
  s.location.pathname = '/customers'
  ctx.mock.timers.tick(300)
  await flush()
  assert.equal(s.navigations.length, 0)
  s.location.pathname = '/surveys'
  ctx.mock.timers.tick(300)
  await flush()
  assert.deepEqual(s.written(), { q: 'ana' })
})

// The other tab takes the list's place as soon as it is asked for, its search box included.
test('a text still waiting is dropped with the list when the Métricas tab is asked for', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await screen(ctx, {}, {}, undefined, true)
  s.set('survey-q', 'ana')
  Object.assign(s.location, { search: { view: 'metrics' } })
  s.view.rerender()
  assert.equal(byId(s.view.current, 'survey-q'), undefined)
  s.view.unmount() // what React does to the list it removes; the harness does not
  ctx.mock.timers.tick(300)
  await flush()
  assert.equal(s.navigations.length, 0)
})

test('while the screen is mounted a slow answer does not replace it with "Cargando…"', async (ctx) => {
  const s = await screen(ctx)
  assert.equal(s.Route.options.pendingMs, Infinity)
  s.view.unmount()
  assert.equal(s.Route.options.pendingMs, undefined)
})

test('the range fields follow a range that changes in the address', async (ctx) => {
  const search: Record<string, unknown> = {}
  const s = await screen(ctx, search)
  const dates = () => ['survey-from', 'survey-to'].map((id) => byId(s.view.current, id)?.props.value)
  assert.deepEqual(dates(), [undefined, undefined])
  Object.assign(search, { from: '2026-10-01', to: '2026-10-05' })
  s.view.rerender()
  assert.deepEqual(dates(), ['2026-10-01', '2026-10-05'])
  delete search.from
  delete search.to
  s.view.rerender()
  assert.deepEqual(dates(), [undefined, undefined])
})

// The real card inside the screen, under the filter "Nuevo". One card only: the fake React has no keys. Each reload answers
// as the server would with `stored`: the card is on the page only while its status is "new", and otherwise among the kept ones.
async function filtered(ctx: TestContext) {
  ;(globalThis as any).document = { getElementById: () => ({ focus() {} }) }
  const stored = { ...SURVEY, notes: [] as object[] }
  const server = { answer: (): unknown => ({ ok: true }) }
  const call = async () => server.answer()
  const s = await screen(ctx, { status: 'new' }, { items: [SURVEY], total: 1 }, { setSurveyStatus: call, addSurveyComment: call, deleteSurveyComment: call })
  let deps = s.Route.options.loaderDeps({ search: { status: 'new' } })
  // The status the list shows; `undefined` is "Todos".
  let filter: string | undefined = 'new'
  s.arrive({ key: JSON.stringify(deps) })
  const reread = async () => {
    await s.Route.options.loader({ deps, context: {} })
    const asked = (s.asked.at(-1) as { keep: number[] }).keep
    const listed = filter === undefined || stored.status === filter
    // A copy, comments included: the screen sees a change only by reading it.
    const read = { ...stored, notes: [...stored.notes] }
    s.arrive({ key: JSON.stringify(deps), items: listed ? [read] : [], total: listed ? 1 : 0, kept: !listed && asked.includes(stored.id) ? [read] : [] })
  }
  // Another filter chosen: the list of the new criteria arrives.
  const choose = async (to?: string) => {
    filter = to
    deps = s.Route.options.loaderDeps({ search: to ? { status: to } : { sort: 'best' } })
    await reread()
  }
  let reading = Promise.resolve()
  s.state.reload = () => (reading = reread())
  const box = () => find(s.view.current, (e) => e.type === 'textarea')
  const type = (value: string) => box()!.props.onChange({ target: { value } })
  const status = async (to: string) => {
    server.answer = () => ((stored.status = to), { ok: true })
    s.set('survey-status', to)
    await flush()
  }
  const send = async () => {
    find(s.view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
    await flush()
  }
  return { s, stored, server, choose, reread, reading: () => reading, box, type, status, send, message: () => text(byId(s.view.current, 'survey-card-error')) }
}

test('a status change with nothing typed leaves the filtered list, as before', async (ctx) => {
  const f = await filtered(ctx)
  await f.status('in_progress')
  // `sync`: the reload resolves only once its list is on screen (test/surveys-reload.test.ts), and only then is the card let go.
  assert.equal(JSON.stringify(f.s.state.how), '[{"sync":true}]')
  assert.equal(f.box(), undefined)
  assert.ok(byId(f.s.view.current, 'surveys-empty'))
})

test('a status change with an unsent comment keeps the card, with the new status and the text, until closed', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.status('in_progress')
  assert.deepEqual([f.s.control('survey-status').value, f.box()!.props.value], ['in_progress', 'llamar'])
  assert.equal(byId(f.s.view.current, 'surveys-empty'), undefined)
  f.s.control('survey-dismiss').onClick()
  assert.equal(f.box(), undefined)
})

// Owner decision: a comment saved on a card already outside the filter leaves it on screen; a status change with nothing typed does not.
test('a comment saved on a card outside the filter keeps it, showing the comment, until closed', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.status('in_progress')
  f.server.answer = () => (f.stored.notes.push({ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 }), { ok: true })
  await f.send()
  assert.equal(f.box()?.props.value, '')
  assert.match(text(f.s.view.current), /llamaradmin@x\.co/)
  await f.reread()
  assert.ok(f.box(), 'also after a later reading')
  f.s.control('survey-dismiss').onClick()
  assert.equal(f.box(), undefined)
})

test('after such a comment, a status change with nothing typed makes the card leave', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.status('in_progress')
  await f.send()
  await f.status('replied')
  assert.equal(f.box(), undefined)
})

// The last ended action decides: a status change after the comment ends the hold the comment gave.
test('after such a comment, a status change with text in the box lets the card go once the box is erased', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.status('in_progress')
  await f.send()
  f.type('x')
  await f.status('replied')
  f.type('')
  await f.reread()
  assert.equal(f.box(), undefined)
})

test('a comment deleted on a card outside the filter keeps it too', async (ctx) => {
  const f = await filtered(ctx)
  f.stored.notes.push({ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 })
  await f.reread()
  f.type('x')
  await f.status('in_progress')
  f.type('')
  f.s.control('note-delete-8').onClick()
  f.server.answer = () => (f.stored.notes.pop(), { ok: true })
  f.s.control('note-delete-confirm-8').onClick()
  await flush()
  assert.deepEqual([f.box() !== undefined, byId(f.s.view.current, 'note-delete-8')], [true, undefined])
})

test('a comment saved on a listed card does not hold it once a later change takes it out of the filter', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.send()
  assert.equal(f.box()?.props.value, '')
  f.stored.status = 'replied'
  await f.reread()
  assert.equal(f.box(), undefined)
})

test('text typed while the reload of a status change runs keeps the card', async (ctx) => {
  const f = await filtered(ctx)
  let finish = () => {}
  const reread = f.s.state.reload
  f.s.state.reload = () => new Promise<void>((done) => (finish = () => (reread(), done())))
  await f.status('in_progress')
  f.type('llamar')
  finish()
  await flush()
  assert.deepEqual([f.s.control('survey-status').value, f.box()?.props.value], ['in_progress', 'llamar'])
})

test('a card with typed text stays when someone else moved its survey out of the filter; once erased it leaves', async (ctx) => {
  for (const [typed, stays] of [['llamar', true], ['', false], ['   ', false]] as const) {
    const f = await filtered(ctx)
    f.type('x')
    f.type(typed)
    f.stored.status = 'replied'
    await f.reread()
    assert.equal(f.box() !== undefined, stays, JSON.stringify(typed))
  }
})

test('an empty comment reloads nothing and keeps its card, listed or already kept', async (ctx) => {
  const empty = { ok: false, error: { key: 'survey.error.noteEmpty' }, fields: { text: { key: 'survey.error.noteEmpty' } } }
  const listed = await filtered(ctx)
  listed.server.answer = () => empty
  await listed.send()
  assert.equal(listed.s.state.invalidations, 0)
  listed.stored.status = 'replied'
  await listed.reread()
  assert.ok(byId(listed.s.view.current, 'note-error'))

  const off = await filtered(ctx)
  off.type('x')
  await off.status('replied')
  off.type('   ')
  off.server.answer = () => empty
  await off.send()
  assert.equal(off.s.state.invalidations, 1, 'only the status change')
  assert.ok(byId(off.s.view.current, 'note-error'))
})

test('a change stored but left unanswered keeps the card with its message, the stored data and the typed text', async (ctx) => {
  for (const act of ['status', 'comment'] as const) {
    const f = await filtered(ctx)
    f.type('llamar')
    f.server.answer = () => {
      f.stored.status = 'replied'
      return Promise.reject(new Error('lost'))
    }
    if (act === 'status') f.s.set('survey-status', 'replied')
    else await f.send()
    await flush()
    assert.equal(f.message(), i18n('es')().t('surveys.unconfirmed'))
    assert.deepEqual([f.s.control('survey-status').value, f.box()!.props.value], ['replied', 'llamar'], act)
  }
})

test('with the server out of reach the screen stays, and the list is read once when the connection returns', async (ctx) => {
  const f = await filtered(ctx)
  const connection = (up: boolean) => ((f.s.state.connected = up), f.s.view.rerender())
  connection(true)
  assert.equal(f.s.state.invalidations, 0, 'the first connection reloads nothing')
  connection(false)
  connection(true)
  assert.equal(f.s.state.invalidations, 0, 'nor one with nothing owed')

  f.type('llamar')
  f.server.answer = () => ((f.stored.status = 'replied'), Promise.reject(new Error('lost')))
  f.s.state.up = false
  f.s.set('survey-status', 'replied')
  await flush()
  assert.deepEqual([f.s.state.invalidations, f.s.control('survey-status').value, f.box()!.props.value], [0, 'new', 'llamar'])
  connection(false)
  f.s.state.up = true
  connection(true)
  await flush()
  await f.reading()
  assert.deepEqual([f.s.state.invalidations, f.s.control('survey-status').value, f.box()!.props.value], [1, 'replied', 'llamar'])
  connection(false)
  connection(true)
  await flush()
  assert.equal(f.s.state.invalidations, 1, 'owed once')
})

test('an action that ends after the screen was left reads nothing', async (ctx) => {
  const f = await filtered(ctx)
  f.s.state.path = '/reservations'
  await f.status('replied')
  assert.equal(f.s.state.invalidations, 0)
})

test('new criteria let every card go, but a listed card with text is marked again', async (ctx) => {
  const f = await filtered(ctx)
  const ids = () => f.s.Route.options.loader({ deps: { status: 'new', sort: 'best' }, context: {} }).then(() => (f.s.asked.at(-1) as { keep: number[] }).keep)
  f.type('llamar')
  f.s.arrive({ key: JSON.stringify(f.s.Route.options.loaderDeps({ search: { status: 'new', sort: 'best' } })) })
  assert.deepEqual(await ids(), [3])
  f.stored.status = 'replied'
  f.s.arrive({ items: [], key: 'another' })
  assert.equal(f.box(), undefined)
  assert.deepEqual(await ids(), [])
})

test('a status or comment refused on a filtered-out card keeps it with its message and the stored status, until closed', async (ctx) => {
  for (const act of ['status', 'comment'] as const) {
    const f = await filtered(ctx)
    f.server.answer = () => ((f.stored.status = 'in_progress'), { ok: false, error: { key: 'survey.error.statusChanged' } })
    if (act === 'status') f.s.set('survey-status', 'replied')
    else await f.send()
    await flush()
    assert.deepEqual([f.message(), f.s.control('survey-status').value], [i18n('es')().t('survey.error.statusChanged'), 'in_progress'], act)
    f.s.control('survey-dismiss').onClick()
    assert.equal(f.box(), undefined)
  }
})

test('a comment deletion stored but left unanswered keeps the card with its message, without the comment', async (ctx) => {
  const f = await filtered(ctx)
  f.stored.notes.push({ id: 8, text: 'llamar', author: 'admin@x.co', createdAt: 42 })
  await f.reread()
  f.s.control('note-delete-8').onClick()
  f.server.answer = () => ((f.stored.notes.pop(), (f.stored.status = 'replied')), Promise.reject(new Error('lost')))
  f.s.control('note-delete-confirm-8').onClick()
  await flush()
  assert.equal(f.message(), i18n('es')().t('surveys.unconfirmed'))
  assert.doesNotMatch(text(f.s.view.current), /admin@x\.co/)
})

test('typing and erasing while an action runs, or over its message, does not let go of a refused card', async (ctx) => {
  const refusal = { ok: false, error: { key: 'survey.error.statusChanged' } }
  const during = await filtered(ctx)
  let answer = () => {}
  during.server.answer = () => new Promise((done) => (answer = () => ((during.stored.status = 'replied'), done(refusal))))
  during.s.set('survey-status', 'replied')
  during.type('x')
  during.type('')
  answer()
  await flush()
  assert.equal(during.message(), i18n('es')().t('survey.error.statusChanged'))

  for (const [refused, shown] of [
    [refusal, 'survey-card-error'],
    [{ ...refusal, fields: { text: { key: 'survey.error.noteEmpty' } } }, 'note-error'],
  ] as const) {
    const after = await filtered(ctx)
    after.server.answer = () => refused
    await after.send()
    after.type('x')
    after.type('')
    after.stored.status = 'replied'
    await after.reread()
    assert.ok(byId(after.s.view.current, shown), shown)
  }
})

test('an action that ends after its list was unmounted, on the same address, still reads the list again', async (ctx) => {
  const f = await filtered(ctx)
  let answer = () => {}
  f.server.answer = () => new Promise((done) => (answer = () => done({ ok: true })))
  f.s.set('survey-status', 'replied')
  f.s.view.unmount()
  answer()
  await flush()
  assert.equal(f.s.state.invalidations, 1)
})

test('an owed reading is dropped once a later action reads the list, or the criteria change', async (ctx) => {
  for (const paid of ['action', 'criteria'] as const) {
    const f = await filtered(ctx)
    f.type('llamar')
    f.s.state.up = false
    await f.status('in_progress')
    f.s.state.up = true
    if (paid === 'action') await f.status('follow_up')
    else {
      f.s.arrive({ key: 'another', asked: 1 }) // a list asked for after the loss
    }
    const before = f.s.state.invalidations
    f.s.state.connected = true
    f.s.view.rerender()
    await flush()
    assert.equal(f.s.state.invalidations, before, paid)
  }
})

// The second action stands for the one a card drawn again (to "Métricas" and back) starts while the first still runs.
test('an older action that ends well after a newer one was refused leaves the card and its message', async (ctx) => {
  const f = await filtered(ctx)
  const answers: ((res: object) => void)[] = []
  f.server.answer = () => new Promise((done) => answers.push(done))
  f.s.set('survey-status', 'in_progress')
  f.s.set('survey-status', 'replied')
  f.stored.status = 'in_progress'
  answers[1]({ ok: false, error: { key: 'survey.error.statusChanged' } })
  await flush()
  answers[0]({ ok: true })
  await flush()
  assert.equal(f.message(), i18n('es')().t('survey.error.statusChanged'))
})

// The screen with inert cards, driven through what it hands each one.
async function inert(ctx: TestContext) {
  const items = [1, 2, 3, 4].map((id) => ({ id, status: 'new' }))
  const s = await screen(ctx, {}, { items, total: 4, key: '{}' })
  const cards = () => all(s.view.current, (e) => e.type === 'SurveyCard')
  const of = (id: number) => cards().find((c) => c.props.survey.id === id)!.props
  const shown = () => cards().map((c) => [c.props.survey.id, c.props.survey.status, !!c.props.onDismiss])
  // A reading without those cards, and with whatever else it brings.
  const drop = (ids: number[], more: object = {}) => s.arrive({ items: (s.loaded as any).items.filter((i: { id: number }) => !ids.includes(i.id)), ...more })
  const asked = async () => (await s.Route.options.loader({ deps: {}, context: {} }), (s.asked.at(-1) as { keep: number[] }).keep)
  return { s, of, shown, drop, asked }
}

test('two kept cards keep their places and each its data, and close one by one', async (ctx) => {
  const c = await inert(ctx)
  c.of(3).keep(true)
  c.of(1).keep(true)
  assert.deepEqual(await c.asked(), [3, 1])
  // The reading brings one as stored; the other was marked after it was asked for and shows what was drawn last.
  c.drop([1, 3], { kept: [{ id: 3, status: 'replied' }] })
  assert.deepEqual(c.shown(), [[1, 'new', true], [2, 'new', false], [3, 'replied', true], [4, 'new', false]])
  // A reading without it keeps what was last drawn, not what the card had when marked.
  c.s.arrive({ kept: [] })
  assert.deepEqual(c.shown()[2], [3, 'replied', true])
  c.of(1).onDismiss()
  assert.deepEqual(c.shown(), [[2, 'new', false], [4, 'new', false], [3, 'replied', true]])
  assert.deepEqual(await c.asked(), [3])
})

test('an action that ends late never lets go of the card a newer one marked', async (ctx) => {
  const c = await inert(ctx)
  const older = c.of(2).keep(true)
  c.of(2).keep() // typing: the same mark
  const newer = c.of(2).keep(true)
  older('leaves')
  assert.deepEqual(await c.asked(), [2])
  newer('leaves')
  assert.deepEqual(await c.asked(), [])
})

test('typing during an action keeps its mark, so the action can still let it go', async (ctx) => {
  const c = await inert(ctx)
  const release = c.of(2).keep(true)
  c.of(2).keep()
  release('leaves')
  assert.deepEqual(await c.asked(), [])
})

test('a kept card returns to the place it was last drawn at, under its survey as key', async (ctx) => {
  const c = await inert(ctx)
  c.of(3).keep(true)
  const [one, two, three, four] = (c.s.loaded as any).items
  c.s.arrive({ items: [three, one, two, four] })
  c.drop([3])
  assert.deepEqual(c.shown().map(([id]) => id), [3, 1, 2, 4])
  // The key is what keeps each card's message and typed text with its survey when cards move.
  assert.deepEqual(all(c.s.view.current, (e) => e.type === 'SurveyCard').map((e) => e.props.key), [3, 1, 2, 4])
})

test('the loader sends no mark of other criteria, but the one of an action still running', async (ctx) => {
  const c = await inert(ctx)
  c.of(2).keep()
  const end = c.of(3).keep(true)
  const other = async () => (await c.s.Route.options.loader({ deps: { status: 'new' }, context: {} }), (c.s.asked.at(-1) as { keep: number[] }).keep)
  assert.deepEqual(await other(), [3])
  end('stays')
  assert.deepEqual(await other(), [])
  c.of(4).keep(true)('failed')
  assert.deepEqual(await other(), [4], 'and the one of an action refused or failed')
})

// The answer is held so that the filter can change before it arrives.
function held(f: Awaited<ReturnType<typeof filtered>>) {
  let answer = (_: () => unknown) => {}
  f.server.answer = () => new Promise((done, fail) => (answer = (give) => Promise.resolve().then(give).then(done, fail)))
  return async (give: () => unknown) => (answer(give), await flush())
}

test('a refusal or a lost answer that arrives after the filter changed keeps its card with the message', async (ctx) => {
  const refusal = () => ({ ok: false, error: { key: 'survey.error.statusChanged' } })
  const lost = () => Promise.reject(new Error('lost'))
  // Listed or not by the new filter when it arrives: the change may already be stored.
  for (const [give, key] of [[refusal, 'survey.error.statusChanged'], [lost, 'surveys.unconfirmed']] as const) {
    for (const storedBefore of [false, true]) {
      const f = await filtered(ctx)
      await f.choose(undefined)
      const arrive = held(f)
      f.s.set('survey-status', 'in_progress')
      if (storedBefore) f.stored.status = 'in_progress'
      await f.choose('new')
      f.stored.status = 'in_progress'
      await arrive(give)
      assert.deepEqual([f.box() && f.message(), f.box() && f.s.control('survey-status').value], [i18n('es')().t(key), 'in_progress'], `${key}, ${storedBefore}`)
    }
  }
})

test('a filter change during a save leaves no card with nothing to show', async (ctx) => {
  // A comment saved while the filter changes, listed by the new one and later moved out by someone else.
  const listed = await filtered(ctx)
  await listed.choose(undefined)
  listed.type('llamar')
  const arrive = held(listed)
  await listed.send()
  await listed.choose('new')
  await arrive(() => ({ ok: true }))
  listed.stored.status = 'replied'
  await listed.reread()
  assert.equal(listed.box(), undefined)

  // A status change that ends well on a card the new filter does not list.
  const gone = await filtered(ctx)
  await gone.choose(undefined)
  const end = held(gone)
  gone.s.set('survey-status', 'in_progress')
  gone.stored.status = 'in_progress'
  await gone.choose('new')
  await end(() => ({ ok: true }))
  assert.equal(gone.box(), undefined)

  // A comment saved on a kept card, then another filter before it ends.
  const kept = await filtered(ctx)
  kept.type('llamar')
  await kept.status('in_progress')
  const saved = held(kept)
  await kept.send()
  await kept.choose('replied')
  await saved(() => ({ ok: true }))
  assert.equal(kept.box(), undefined)
})

test('an action that ended well holds nothing across a change of filter, and leaving the list drops a running one', async (ctx) => {
  const saved = await filtered(ctx)
  saved.type('llamar')
  await saved.status('in_progress')
  await saved.choose('replied')
  assert.equal(saved.box(), undefined)

  const left = await filtered(ctx)
  held(left)
  left.s.set('survey-status', 'replied')
  left.s.view.unmount()
  await left.s.Route.options.loader({ deps: left.s.Route.options.loaderDeps({ search: { status: 'new' } }), context: {} })
  assert.deepEqual((left.s.asked.at(-1) as { keep: number[] }).keep, [])
})

// The action is over while the screen still has the old criteria: the check failed, or an empty comment reads nothing.
test('a card refused or failed before the list of the new filter arrives is on it with its message', async (ctx) => {
  const failed = await filtered(ctx)
  const arrive = held(failed)
  failed.s.set('survey-status', 'in_progress')
  failed.stored.status = 'in_progress'
  failed.s.state.up = false
  await arrive(() => Promise.reject(new Error('lost')))
  await failed.choose('replied')
  assert.equal(failed.box() && failed.message(), i18n('es')().t('surveys.unconfirmed'))

  const empty = await filtered(ctx)
  empty.server.answer = () => ({ ok: false, error: { key: 'survey.error.noteEmpty' }, fields: { text: { key: 'survey.error.noteEmpty' } } })
  await empty.send()
  await empty.choose('replied')
  assert.ok(byId(empty.s.view.current, 'note-error'))
  empty.s.control('survey-dismiss').onClick()
  assert.equal(empty.box(), undefined)
})

test('a card still showing its failure after a change of filter stays at the next reading, until a change on it ends well', async (ctx) => {
  const f = await filtered(ctx)
  f.server.answer = () => Promise.reject(new Error('lost'))
  f.s.set('survey-status', 'replied')
  await flush()
  await f.choose(undefined)
  f.stored.status = 'replied'
  await f.choose('new')
  assert.equal(f.box() && f.message(), i18n('es')().t('surveys.unconfirmed'))
  await f.status('follow_up')
  assert.equal(f.box(), undefined)
})

test('a check that fails once the live connection is already back is tried again', async (ctx) => {
  const f = await filtered(ctx)
  const connection = (up: boolean) => ((f.s.state.connected = up), f.s.view.rerender())
  connection(true)
  f.type('llamar')
  let fail = () => {}
  f.s.state.check = () => new Promise((_, reject) => (fail = () => reject(new Error('down'))))
  await f.status('in_progress')
  connection(false)
  connection(true) // back while the check is still on its way
  f.s.state.check = undefined
  fail()
  await flush()
  await f.reading()
  assert.deepEqual([f.s.state.invalidations, f.s.control('survey-status').value, f.box()!.props.value], [1, 'in_progress', 'llamar'])
})

test('with the session over, the card, its text and the message stay and nothing is reloaded', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  f.s.state.user = null
  f.server.answer = () => Promise.reject(new Error('No autenticado'))
  f.s.set('survey-status', 'replied')
  await flush()
  assert.deepEqual([f.s.state.invalidations, f.message(), f.box()!.props.value], [0, i18n('es')().t('surveys.unconfirmed'), 'llamar'])
})

test('a page in place of the check is no answer: nothing is reloaded and the card stays', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  f.s.state.user = new Response('<html>', { headers: { 'content-type': 'text/html' } })
  f.server.answer = () => Promise.reject(new Error('portal'))
  f.s.set('survey-status', 'replied')
  await flush()
  assert.deepEqual([f.s.state.invalidations, f.message(), f.box()!.props.value], [0, i18n('es')().t('surveys.unconfirmed'), 'llamar'])
})

test('the loader sends the 100 newest marks', async (ctx) => {
  const items = Array.from({ length: 102 }, (_, i) => ({ id: i + 1 }))
  const s = await screen(ctx, {}, { items, total: 102, key: '{}' })
  for (const c of all(s.view.current, (e) => e.type === 'SurveyCard')) c.props.keep(true)
  await s.Route.options.loader({ deps: {}, context: {} })
  const { keep } = s.asked.at(-1) as { keep: number[] }
  assert.deepEqual([keep.length, keep[0], keep.at(-1)], [100, 3, 102])
})

test('a server render marks no card', async () => {
  const asked: { keep: number[] }[] = []
  // Drawn once without effects, as the server does, by a card that marks itself from an effect.
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...fakes(),
    createFileRoute: () => (options: object) => ({ options, useLoaderData: () => ({ view: 'list', today: '2026-10-19', items: [SURVEY], kept: [], general: summary(), period: summary(), key: '{}' }) }),
    useRouterState: () => '{}',
    useSearchText: () => ({ text: '' }),
    useLive: () => ({ connected: false }),
    surveysSearchSchema,
    listSurveys: async ({ data }: any) => (asked.push(data), {}),
  })
  expand(Route.options.component())
  await Route.options.loader({ deps: {}, context: {} })
  assert.deepEqual(JSON.parse(JSON.stringify(asked.map((a) => a.keep))), [[]])
})

// New tests of the leftovers: an owed reading, the places of kept cards and an erased box.
test('a list asked for before the lost change keeps the reading owed, though it arrives after', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  // The other filter's list is asked for before the change is stored.
  const early = await f.s.Route.options.loader({ deps: { sort: 'best' }, context: {} })
  f.server.answer = () => ((f.stored.status = 'replied'), Promise.reject(new Error('lost')))
  f.s.state.up = false
  f.s.set('survey-status', 'replied')
  await flush()
  f.s.arrive({ key: 'other', asked: early.asked })
  f.s.state.up = true
  f.s.state.connected = true
  f.s.view.rerender()
  await flush()
  await f.reading()
  assert.equal(f.s.state.invalidations, 1)
})

test('two kept cards keep their order when the list changes around them', async (ctx) => {
  const c = await inert(ctx)
  const [one, , three, four] = (c.s.loaded as any).items
  c.of(2).keep(true)
  c.of(3).keep(true)
  c.s.arrive({ items: [one, three, four] }) // 2 left: 3 is now listed under it
  c.s.arrive({ items: [one, four] })
  assert.deepEqual(c.shown().map(([id]) => id), [1, 2, 3, 4])
})

test('a card off the list whose box is erased leaves at the next reading, unless typed in again', async (ctx) => {
  for (const [again, stays] of [['', false], ['   ', false], ['otra', true]] as const) {
    const f = await filtered(ctx)
    f.type('llamar')
    await f.status('in_progress')
    f.type('')
    assert.ok(f.box(), 'not under the cursor')
    if (again) f.type(again)
    await f.reread()
    assert.equal(f.box() !== undefined, stays, JSON.stringify(again))
  }
})

test('a card held for a saved comment stays when its box is typed in and erased', async (ctx) => {
  const f = await filtered(ctx)
  f.type('llamar')
  await f.status('in_progress')
  await f.send()
  f.type('x')
  f.type('')
  await f.reread()
  assert.ok(f.box())
})

test('spaces alone do not mark a card', async (ctx) => {
  ctx.after(() => delete (globalThis as { document?: unknown }).document)
  const c = await card()
  const type = (value: string) => find(c.view.current, (e) => e.type === 'textarea')!.props.onChange({ target: { value } })
  type('   ')
  assert.equal(c.state.marked, 0)
  type(' a ')
  assert.equal(c.state.marked, 1)
})

// No DOM: the classes are the layout. 1024 px is Tailwind's `lg`.
test('under 1024 px the search box takes a row of its own', async (ctx) => {
  const s = await screen(ctx)
  const box = find(s.view.current, (e) => e.type === 'label' && !!byId(e.props.children, 'survey-q'))!
  const classes: string[] = box.props.className.split(' ')
  assert.ok(classes.includes('basis-full') && classes.includes('lg:basis-0'), box.props.className)
})

test('the search box keeps a 16rem floor, but never more than its row', async (ctx) => {
  const s = await screen(ctx)
  const box = find(s.view.current, (e) => e.type === 'label' && !!byId(e.props.children, 'survey-q'))!
  // The only minimum width, at any breakpoint: a second one would win or lose by CSS order.
  assert.deepEqual(box.props.className.split(' ').filter((c: string) => /(^|:)min-w-/.test(c)), ['min-w-[min(16rem,100%)]'])
})

test('the search box shows the short words and is still read with the full ones', async (ctx) => {
  for (const [locale, shown, read] of [
    ['es', 'Nombre, teléfono o correo', 'Buscar por nombre, teléfono o correo'],
    ['en', 'Name, phone or email', 'Search by name, phone or email'],
  ] as const) {
    const input = (await screen(ctx, {}, {}, undefined, false, locale)).control('survey-q')
    assert.deepEqual([input.placeholder, input['aria-label']], [shown, read])
  }
})

test('the search box keeps its magnifier', async (ctx) => {
  const s = await screen(ctx)
  const box = find(s.view.current, (e) => e.type === 'label' && !!byId(e.props.children, 'survey-q'))!
  assert.ok(find(box.props.children, (e) => e.type === 'IconSearch'))
})
