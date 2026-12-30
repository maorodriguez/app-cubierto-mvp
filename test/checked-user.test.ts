// The navigation that follows the Encuestas check reuses the check's answer, and the list asked along with it.
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { checkSent, takeChecked } from '../src/lib/checked-user.ts'
import { accountFetch } from '../src/lib/screen-account.ts'
import { all, find, load, text } from './load-component.ts'
import { byId, flush, screen } from './surveys-screen-harness.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'

const person = { account: '1:1', email: 'a@example.com', tenantName: 'A', role: 'admin', locale: 'es', theme: 'seen', mode: 'light' }

// The screen over the real `beforeLoad` of the root and of `_app`, run by the navigation a change starts.
async function app(ctx: TestContext, data: object = {}) {
  const g = globalThis as { window?: unknown; fetch: typeof fetch }
  const realFetch = g.fetch
  g.window = {}
  g.fetch = async () => new Response('{}')
  ctx.after(() => {
    delete g.window
    g.fetch = realFetch
  })
  const asked = { me: 0, locale: 0, look: 0 }
  const s = await screen(ctx, {}, data)
  s.state.check = async () => (asked.me++, person)
  const root = (await load<any>('src/routes/__root.tsx', ['Route'], {
    createRootRoute: (options: object) => options,
    getLocale: async () => (asked.locale++, 'en'),
    getAppearance: async () => (asked.look++, { theme: 'saved', mode: 'dark' }),
    DEFAULT_LOCALE: 'en',
    DEFAULT_APPEARANCE: {},
  })).Route
  const layout = (await load<any>('src/routes/_app.tsx', ['Route'], {
    createFileRoute: () => (options: object) => options,
    getMe: async () => (asked.me++, person),
  })).Route
  const loads: any[] = []
  const navigate = async () => {
    const context = await root.beforeLoad({ location: { pathname: '/surveys' } })
    const full = { ...context, ...(await layout.beforeLoad({ context })) }
    // The list's loader, for the address the change wrote.
    const to = s.navigations.at(-1)
    const deps = surveysSearchSchema.parse(to ? to.search(s.location.search) : s.location.search)
    loads.push({ ...full, data: await s.Route.options.loader({ deps, context: full }) })
  }
  s.state.navigated = navigate
  const change = async (status: string) => {
    s.set('survey-status-filter', status)
    await flush()
    await flush()
  }
  // A check the test answers when it chooses.
  const slowCheck = () => {
    let answer = () => {}
    s.state.check = () => (asked.me++, new Promise((done) => (answer = () => done(person))))
    return async () => {
      answer()
      await flush()
      await flush()
    }
  }
  return { s, root, asked, loads, navigate, change, slowCheck, save: () => accountFetch('/_serverFn/setAppearance', { method: 'POST' }) }
}

test('a change asks who is signed in once, and neither the language nor the look', async (ctx) => {
  const a = await app(ctx)
  await a.change('new')
  assert.deepEqual(a.asked, { me: 1, locale: 0, look: 0 })
  const [{ locale, appearance, user }] = a.loads
  assert.deepEqual([locale, appearance, user], ['es', { theme: 'seen', mode: 'light' }, person])
  // Used once: a navigation with no check of its own asks as ever.
  await a.navigate()
  assert.deepEqual(a.asked, { me: 2, locale: 1, look: 1 })
})

test('the answer is dropped when a newer load was asked for since the check was sent', async (ctx) => {
  const a = await app(ctx)
  const answer = a.slowCheck()
  await a.change('new')
  await a.navigate()
  await answer()
  assert.deepEqual(a.asked, { me: 3, locale: 2, look: 2 })
})

test('a language or a look saved while the check is out is not reverted', async (ctx) => {
  const a = await app(ctx)
  const answer = a.slowCheck()
  await a.change('new')
  await a.save()
  await answer()
  assert.deepEqual([a.loads[0].locale, a.loads[0].appearance], ['en', { theme: 'saved', mode: 'dark' }])
})

test('nor while that save is still on its way, whether it was sent before the check or after', async (ctx) => {
  for (const when of ['before', 'after']) {
    const a = await app(ctx)
    let land = () => {}
    ;(globalThis as { fetch: unknown }).fetch = () => new Promise((done) => (land = () => done(new Response('{}'))))
    const answer = a.slowCheck()
    const early = when === 'before' ? a.save() : undefined
    await a.change('new')
    const late = when === 'after' ? a.save() : undefined
    await answer()
    assert.equal(a.asked.locale, 1, when)
    land()
    await (early ?? late)
  }
})

test('a reading that saves nothing keeps the answer', async (ctx) => {
  const a = await app(ctx)
  const answer = a.slowCheck()
  await a.change('new')
  await accountFetch('/_serverFn/getTags')
  await answer()
  assert.equal(a.asked.locale, 0)
})

test('with nobody in the answer the navigation asks as ever', async (ctx) => {
  for (const nobody of [null, { unavailable: true }]) {
    const a = await app(ctx)
    a.s.state.check = async () => nobody
    await a.change('new')
    assert.deepEqual(a.asked, { me: 1, locale: 1, look: 1 }, JSON.stringify(nobody))
  }
})

test('a navigation that never loads leaves nothing for a later one', async (ctx) => {
  const a = await app(ctx)
  a.s.state.navigated = async () => {}
  await a.change('new')
  await a.navigate()
  assert.deepEqual(a.asked, { me: 2, locale: 1, look: 1 })
})

test("a platform page takes nothing from a restaurant's check", async (ctx) => {
  const a = await app(ctx)
  checkSent()(person)
  const context = await a.root.beforeLoad({ location: { pathname: '/platform' } })
  assert.deepEqual([context.locale, context.checked, a.asked.locale], ['en', undefined, 1])
})

test('a navigation that ends late forgets only its own answer, not a newer one', () => {
  const forget = checkSent()(person)
  const newer = { ...person }
  checkSent()(newer)
  forget()
  assert.equal(takeChecked()?.user, newer)
})

// The list, asked along with the check.

// A list request the test answers, or refuses, when it chooses.
function heldList(s: Awaited<ReturnType<typeof app>>['s']) {
  const held: { answer: (list?: object) => Promise<void>; fail: () => Promise<void> }[] = []
  s.state.list = () =>
    new Promise((done, refuse) =>
      held.push({
        answer: async (list = { items: [] }) => {
          done(list)
          await flush()
          await flush()
        },
        fail: async () => {
          refuse(new Error(''))
          await flush()
          await flush()
        },
      }),
    )
  return held
}
const stale = (a: Awaited<ReturnType<typeof app>>) => byId(a.s.view.current, 'surveys-stale')

test('the check and the list leave together, and the navigation asks for neither', async (ctx) => {
  const a = await app(ctx)
  Object.assign(a.s.location.search, { sort: 'best', page: 3 })
  const answer = a.slowCheck()
  const held = heldList(a.s)
  await a.change('new')
  assert.deepEqual([a.asked.me, JSON.parse(JSON.stringify(a.s.asked))], [1, [{ status: 'new', sort: 'best', keep: [], ahead: true }]], 'as the loader asks it, from page 1, marked as asked along with the check')
  await answer()
  assert.equal(a.loads.length, 0, 'it waits for both')
  await held[0].answer({ items: [{ id: 7 }] })
  assert.deepEqual([a.asked.me, a.s.asked.length, a.loads[0].data.items, a.loads[0].data.key], [1, 1, [{ id: 7 }], '{"status":"new","sort":"best"}'])
  // Used once: a navigation with no check of its own asks as ever.
  a.s.state.list = undefined
  await a.navigate()
  assert.equal(a.s.asked.length, 2)
})

test('while a slow list is out the one on screen stays, with the choice made, "Cargando…" and no notice', async (ctx) => {
  const a = await app(ctx, { items: [{ id: 3 }] })
  const held = heldList(a.s)
  await a.change('new')
  const section = find(a.s.view.current, (e) => e.type === 'section')!.props
  const cards = all(a.s.view.current, (e) => e.type === 'SurveyCard').length
  const said = text(find(find(a.s.view.current, (e) => e.type === 'section'), (e) => e.props.role === 'status'))
  assert.deepEqual([section['aria-busy'], said, cards, a.s.control('survey-status-filter').value, !!stale(a), a.s.navigations.length], [true, 'Cargando…', 1, 'new', false, 0])
  await held[0].answer()
  assert.equal(a.loads.length, 1)
})

test('a list is used only for the criteria it was asked for', async (ctx) => {
  const a = await app(ctx)
  const ahead = { key: '{"status":"new"}', items: [] }
  const loader = (status: string) => a.s.Route.options.loader({ deps: { status }, context: { ahead } })
  assert.equal(await loader('new'), ahead)
  assert.notEqual(await loader('replied'), ahead)
  assert.equal(a.s.asked.length, 1)
})

test('a list sent before something was saved, or before a newer load, is asked again', async (ctx) => {
  for (const meanwhile of ['save', 'load']) {
    const a = await app(ctx)
    const held = heldList(a.s)
    await a.change('new')
    a.s.state.list = undefined
    await (meanwhile === 'save' ? a.save() : a.navigate())
    const before = a.s.asked.length
    await held[0].answer({ items: [{ id: 7 }] })
    assert.equal(a.s.asked.length, before + 1, meanwhile)
    assert.equal(a.loads.at(-1).data.items, undefined, meanwhile)
  }
})

test('a list owes its number to when it was sent', async (ctx) => {
  const a = await app(ctx)
  const answer = a.slowCheck()
  await a.change('new')
  const meanwhile = await a.s.Route.options.loader({ deps: {}, context: {} })
  await answer()
  assert.ok(a.loads[0].data.asked < meanwhile.asked)
})

test('whoever cannot see the list is not left waiting for it, nor under "Reintentar"', async (ctx) => {
  for (const nobody of [null, { unavailable: true }, { ...person, role: 'host' }]) {
    for (const outcome of ['fails', 'never answers']) {
      const a = await app(ctx)
      a.s.state.check = async () => nobody
      a.s.state.navigated = async () => {}
      const held = heldList(a.s)
      await a.change('new')
      if (outcome === 'fails') await held[0].fail()
      assert.deepEqual([a.s.navigations.length, !!stale(a)], [1, false], `${JSON.stringify(nobody)}, the list ${outcome}`)
    }
  }
})

test('a list that fails for a person who can see it leaves the old one under the notice; "Reintentar" applies the change and hands the focus', async (ctx) => {
  for (const failure of [async () => Promise.reject(new Error('')), async () => new Response('<html></html>')]) {
    const a = await app(ctx)
    a.s.state.list = failure
    await a.change('new')
    assert.deepEqual([a.s.navigations.length, !!stale(a), a.s.control('survey-status-filter').value], [0, true, 'new'])
    const doc = (globalThis as unknown as { document: { activeElement: unknown } }).document
    const focused: string[] = []
    find(a.s.view.current, (e) => e.type === 'section')!.props.ref.current = { focus: () => focused.push('list') }
    doc.activeElement = { closest: () => true }
    ctx.after(() => void (doc.activeElement = null))
    const retry = () => find(stale(a), (e) => e.type === 'button')!.props.onClick()
    retry()
    await flush()
    await flush()
    assert.deepEqual([focused, !!stale(a)], [[], true], 'still failing')
    a.s.state.list = undefined
    retry()
    await flush()
    await flush()
    assert.deepEqual([focused, !!stale(a), a.s.written(), a.loads.length, a.s.asked.length], [['list'], false, { status: 'new' }, 1, 3])
  }
})

test('with the check unanswered the list is ignored, whatever it says', async (ctx) => {
  const a = await app(ctx)
  a.s.state.up = false
  a.s.state.check = undefined
  a.s.state.list = async () => Promise.reject(new Error(''))
  await a.change('new')
  assert.deepEqual([a.s.navigations.length, !!stale(a)], [0, true])
})

test('the list of an overtaken change, or of an address that changed meanwhile, is not applied', async (ctx) => {
  const a = await app(ctx)
  const held = heldList(a.s)
  await a.change('new')
  await a.change('replied')
  await held[1].answer({ items: [{ id: 2 }] })
  await held[0].answer({ items: [{ id: 1 }] })
  assert.deepEqual([a.loads.length, a.loads[0].data.items], [1, [{ id: 2 }]])
  await a.change('new')
  Object.assign(a.s.location.search, { sort: 'best' })
  await held.at(-1)!.answer()
  assert.equal(a.loads.length, 1)
})

test('the early list carries the ids of the cards that stay, and a change of page asks for that page', async (ctx) => {
  const a = await app(ctx, { items: [{ id: 3 }, { id: 4 }], total: 2 })
  all(a.s.view.current, (e) => e.type === 'SurveyCard')[0].props.keep(true)
  await a.change('new')
  find(a.s.view.current, (e) => e.type === 'Pagination')!.props.onPage(2)
  await flush()
  await flush()
  assert.deepEqual(JSON.parse(JSON.stringify(a.s.asked)), [{ status: 'new', keep: [3], ahead: true }, { page: 2, keep: [3], ahead: true }])
})

test('a reading that arrives while the list is out drops the choice, and the late list is not applied', async (ctx) => {
  const a = await app(ctx)
  const held = heldList(a.s)
  await a.change('new')
  a.s.arrive()
  await held[0].answer()
  assert.deepEqual([a.loads.length, a.s.control('survey-status-filter').value], [0, ''])
})

test('a save that ends in failure after the list was sent drops it too', async (ctx) => {
  const a = await app(ctx)
  const held = heldList(a.s)
  let lose = () => {}
  ;(globalThis as { fetch: unknown }).fetch = () => new Promise((_, refuse) => (lose = () => refuse(new Error('lost'))))
  const saved = a.save().catch(() => 'lost')
  await a.change('new')
  a.s.state.list = undefined
  lose()
  assert.equal(await saved, 'lost')
  await held[0].answer({ items: [{ id: 7 }] })
  assert.deepEqual([a.s.asked.length, a.loads[0].data.items], [2, undefined])
})

test("a page in the server's place is not taken for a list by the loader either", async (ctx) => {
  const a = await app(ctx)
  a.s.state.list = async () => new Response('<html></html>')
  await assert.rejects(a.s.Route.options.loader({ deps: {}, context: {} }), /no usable answer/)
})

test('another account is not kept waiting under "Reintentar": the navigation that reloads the document starts', async (ctx) => {
  for (const outcome of ['fails', 'never answers']) {
    const a = await app(ctx, { account: '1:1' })
    a.s.state.check = async () => ({ ...person, account: '2:1' })
    a.s.state.navigated = async () => {}
    a.s.state.list = () => (outcome === 'fails' ? Promise.reject(new Error('')) : new Promise(() => {}))
    await a.change('new')
    assert.deepEqual([a.s.navigations.length, !!stale(a)], [1, false], outcome)
  }
})
