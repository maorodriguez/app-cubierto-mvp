import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { load } from './load-component.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'

// How the router treats overlapping loads of the surveys list, on which the cards that stay rest:
// the real router, the app's router options and the list route's loader, with each answer released by hand.
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec === '@tanstack/router-core/isServer' ? { ...ctx, conditions: ['browser', ...ctx.conditions] } : ctx),
})
Object.assign(globalThis, { self: globalThis, scrollTo: () => {} })

const tick = () => new Promise((done) => setTimeout(done, 5))
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}

async function app() {
  const { createRouter, createRootRoute, createRoute, createMemoryHistory } = await import('@tanstack/react-router')
  let stored = 'new'
  let hold = false
  // The list loads that have read the database and not answered yet, in the order asked.
  const held: (() => void)[] = []
  const { Route } = await load<{ Route: any }>('src/routes/_app.surveys.index.tsx', ['Route'], {
    createFileRoute: () => (options: object) => options,
    surveysSearchSchema,
    listSurveys: async () => {
      const read = stored
      if (hold) await new Promise<void>((done) => held.push(done))
      return { items: [{ id: 3, status: read }] }
    },
    getSurveyMetrics: async () => ({}),
  })
  const { getRouter } = await load<{ getRouter: () => any }>('src/router.tsx', ['getRouter'], { createRouter: (options: object) => options })
  const { routeTree: _tree, scrollRestoration: _scroll, ...appOptions } = getRouter()
  const { component: _component, pendingComponent: _pending, ...routeOptions } = Route
  const root = createRootRoute()
  const history = createMemoryHistory({ initialEntries: ['/surveys'] })
  const router = createRouter({
    ...appOptions,
    routeTree: root.addChildren([createRoute({ ...routeOptions, validateSearch: surveysSearchSchema, getParentRoute: () => root, path: '/surveys' })]),
    history,
    origin: 'http://localhost',
  })
  assert.equal(router.isServer, false)
  router.startTransition = async (commit: () => void) => (commit(), true)
  history.subscribe(router.load) // as the app's Transitioner does
  await router.load()
  return {
    router,
    history,
    held,
    hold: () => void (hold = true),
    store: (status: string) => void (stored = status),
    status: () => (router.state.matches.at(-1) as any).loaderData.items?.[0].status,
    reload: () => router.invalidate({ sync: true }),
  }
}

const orders = [
  ['the newest answers first', (held: (() => void)[]) => held.splice(0).reverse()],
  ['the answers arrive in order', (held: (() => void)[]) => held.splice(0)],
] as const

for (const [order, take] of orders) {
  test(`a list asked for earlier does not overwrite the reload of an action, ${order}`, async () => {
    const a = await app()
    a.hold()
    const early = a.router.invalidate() // reads "new" and is still on its way
    await settle()
    a.store('replied')
    const after = a.reload()
    await settle()
    assert.equal(a.held.length, 2)
    for (const answer of take(a.held)) (answer(), await settle())
    await Promise.all([early, after])
    assert.equal(a.status(), 'replied')
  })

  test(`to "Métricas" and back with the action still running ends with the stored data, ${order}`, async () => {
    const a = await app()
    a.history.push('/surveys?view=metrics')
    await settle()
    a.hold()
    a.history.push('/surveys') // coming back loads again, and this load reads "new"
    await settle()
    a.store('replied') // the action ends
    const after = a.reload()
    await settle()
    assert.equal(a.held.length, 2)
    for (const answer of take(a.held)) (answer(), await settle())
    await after
    assert.equal(a.status(), 'replied')
  })

  test(`two overlapping reloads end with what the second one read, ${order}`, async () => {
    const a = await app()
    a.hold()
    a.store('in_progress')
    const first = a.reload()
    await settle()
    a.store('replied')
    const second = a.reload()
    await settle()
    assert.equal(a.held.length, 2)
    for (const answer of take(a.held)) (answer(), await settle())
    await Promise.all([first, second])
    assert.equal(a.status(), 'replied')
  })
}

test('a synchronous reload resolves only once its list is on screen', async () => {
  const a = await app()
  a.hold()
  a.store('replied')
  let done = false
  const after = a.reload().then(() => void (done = true))
  await settle()
  assert.deepEqual([done, a.status()], [false, 'new'])
  a.held.splice(0).forEach((answer) => answer())
  await after
  assert.equal(a.status(), 'replied')
})
