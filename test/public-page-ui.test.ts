import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { expand, all, find, i18n, load, render, text } from './load-component.ts'
import { publicPageSearchSchema } from '../src/lib/route-search.ts'
import { isPublicPath } from '../src/lib/not-found.ts'
import { weekdayMsg, WEEKDAY_ORDER } from '../src/lib/availability.ts'

const ROUTE = 'src/routes/_public.r.$slug.index.tsx'

test('every public route matches its exact case', () => {
  const files = readdirSync('src/routes').filter((f) => /^_public[._]/.test(f) && f.endsWith('.tsx'))
  assert.ok(files.length >= 2, files.join())
  for (const f of files) assert.match(readFileSync(`src/routes/${f}`, 'utf8'), /^\s*caseSensitive: true,$/m, f)
})

test('under /r is public, and only that exact prefix', () => {
  for (const p of ['/r', '/r/casa', '/r/a/b']) assert.ok(isPublicPath(p), p)
  for (const p of ['/', '/R/casa', '/reservations', '/rx', '/platform/r']) assert.ok(!isPublicPath(p), p)
})

test('the scan marker is accepted and anything else is dropped without an error', () => {
  assert.deepEqual(publicPageSearchSchema.parse({ src: 'qr' }), { src: 'qr' })
  assert.deepEqual(publicPageSearchSchema.parse({ src: 'other', x: 1 }), { src: undefined })
})

test('the root asks for no language or look under /r: Spanish and the default look', async () => {
  let asked = 0
  const ask = async () => (asked++, {})
  const { Route } = await load('src/routes/__root.tsx', ['Route'], {
    createRootRoute: (options: object) => options,
    getLocale: ask,
    getAppearance: ask,
    appCss: '',
    DEFAULT_LOCALE: 'es',
    DEFAULT_APPEARANCE: { theme: 'classic', mode: 'system' },
  })
  const context = await Route.beforeLoad({ location: { pathname: '/r/casa' } })
  assert.equal(asked, 0)
  assert.deepEqual([context.locale, context.appearance], ['es', { theme: 'classic', mode: 'system' }])
  await Route.beforeLoad({ location: { pathname: '/R/casa' } })
  assert.equal(asked, 2)
})

test('the not-found page offers no link under /r', async () => {
  for (const [pathname, links] of [['/r/nope', 0], ['/r', 0], ['/R/nope', 1], ['/nope', 1]] as const) {
    const view = await render('src/components/not-found.tsx', 'NotFound', {}, { useLocation: () => pathname, Link: 'a' })
    assert.equal(all(view, (e) => e.type === 'a').length, links, pathname)
  }
})

const page = async (answer: object) => {
  const { PublicRefusal } = await load('src/components/public-refusal.tsx', ['PublicRefusal'], { useT: i18n('es') })
  return render(ROUTE, 'PublicPage', {}, { createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => answer }), useT: i18n('es'), weekdayMsg, WEEKDAY_ORDER, PublicRefusal })
}
const ok = (over: object) => ({ state: 'ok', page: { name: 'Casa <b>Prueba</b>', address: null, phone: null, email: null, hours: null, ...over } })
const tags = (node: unknown, name: string) => all(node, (e) => e.type === name)

test('only the name: one heading and one sentence, no empty block', async () => {
  const view = await page(ok({}))
  assert.deepEqual(tags(view, 'h1').map(text), ['Casa <b>Prueba</b>'])
  assert.equal(tags(view, 'h2').length, 0)
  assert.deepEqual(tags(view, 'p').map(text), ['El restaurante todavía no ha publicado sus datos.'])
})

test('every detail, with the days and the two words for a day without hours', async () => {
  const view = await page(
    ok({
      address: 'Calle 1',
      phone: '+57 (1) 234-5678',
      email: 'hola@example.com',
      hours: [
        { weekday: 1, day: { open: true, start: '12:00', end: '22:00' } },
        { weekday: 2, day: { open: false } },
        { weekday: 3, day: null },
      ],
    }),
  )
  assert.deepEqual(tags(view, 'h2').map(text), ['Dirección', 'Horario', 'Contacto'])
  assert.deepEqual(tags(view, 'dt').map(text), ['lunes', 'martes', 'miércoles'])
  assert.deepEqual(tags(view, 'dd').map(text), ['12:00 a 22:00', 'Cerrado', 'Por confirmar'])
  assert.deepEqual(tags(view, 'a').map((a) => a.props.href), ['tel:+5712345678', 'mailto:hola@example.com'])
  assert.doesNotMatch(text(view), /todavía no/)
})

test('one detail alone brings only its own heading, and no "nothing published" sentence', async () => {
  const day = { weekday: 1, day: { open: false } }
  for (const [detail, heading, links] of [
    [{ address: 'Calle 1' }, 'Dirección', []],
    [{ hours: [day] }, 'Horario', []],
    [{ phone: '601 234 5678' }, 'Contacto', ['tel:6012345678']],
    [{ email: 'hola@example.com' }, 'Contacto', ['mailto:hola@example.com']],
  ] as const) {
    const view = await page(ok(detail))
    assert.deepEqual(tags(view, 'h2').map(text), [heading])
    assert.deepEqual(tags(view, 'a').map((a) => a.props.href), links)
    assert.doesNotMatch(text(view), /todavía no/)
  }
})

test('too many visits and unavailable are a message with no button or link', async () => {
  for (const [state, message] of [
    ['throttled', 'Demasiadas visitas seguidas. Inténtalo de nuevo en un minuto.'],
    ['unavailable', 'Restaurante no disponible temporalmente. Inténtalo más tarde'],
  ]) {
    const view = await page({ state })
    assert.equal(text(view), message)
    assert.ok(find(view, (e) => e.props.role === 'alert'), state) // read out as it appears
    assert.equal(find(view, (e) => e.type === 'button' || e.type === 'a'), undefined)
  }
})

test('the loader turns "not found" into the not-found page and the title into the name', async () => {
  class NotFound {}
  let answer: object = { state: 'not-found' }
  const { Route } = await load(ROUTE, ['Route'], {
    createFileRoute: () => (options: object) => options,
    notFound: () => new NotFound(),
    getPublicPage: async () => answer,
    publicPageSearchSchema,
  })
  await assert.rejects(() => Route.loader({ params: { slug: 'x' } }), NotFound)
  assert.equal((Route as { validateSearch?: unknown }).validateSearch, publicPageSearchSchema)
  answer = ok({})
  assert.equal(await Route.loader({ params: { slug: 'x' } }), answer)
  // No error screen of its own: a failed read reaches the router's shared load-error screen.
  assert.equal(Route.errorComponent, undefined)
  const failed = new Error('boom')
  const { Route: failing } = await load(ROUTE, ['Route'], { createFileRoute: () => (options: object) => options, getPublicPage: async () => Promise.reject(failed), publicPageSearchSchema })
  await assert.rejects(() => failing.loader({ params: { slug: 'x' } }), (err) => err === failed)
  assert.deepEqual(Route.head({ loaderData: answer }), { meta: [{ title: 'Casa <b>Prueba</b>' }] })
  for (const loaderData of [undefined, { state: 'throttled' }]) assert.deepEqual(Route.head({ loaderData }), {})
})

test('the scan marker leaves the address once the page shows, keeping the router\'s state and without its patched method', async (t) => {
  const g = globalThis as unknown as Record<string, unknown>
  const before = { location: g.location, history: g.history, History: g.History }
  t.after(() => Object.assign(g, before))
  const calls: unknown[][] = []
  g.History = class { replaceState(...args: unknown[]) { calls.push([this, ...args]) } }
  const history = { state: { __TSR_index: 3 }, replaceState: () => assert.fail('the router would load the page again') }
  g.history = history
  const at = async (href: string, answer: object) => {
    g.location = { href }
    calls.length = 0
    await render(ROUTE, 'PublicPage', {}, { createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => answer }), useT: i18n('es'), weekdayMsg, WEEKDAY_ORDER, useEffect: (run: () => void) => run() })
    return calls.map(([self, state, , url]) => (assert.equal(self, history), assert.equal(state, history.state), String(url)))
  }
  assert.deepEqual(await at('http://x.co/r/casa?src=qr', ok({})), ['http://x.co/r/casa'])
  assert.deepEqual(await at('http://x.co/r/casa?src=qr&x=1', ok({})), ['http://x.co/r/casa?x=1'])
  for (const href of ['http://x.co/r/casa', 'http://x.co/r/casa?src=other']) assert.deepEqual(await at(href, ok({})), [], href)
  for (const state of ['throttled', 'unavailable']) assert.deepEqual(await at('http://x.co/r/casa?src=qr', { state }), [], state)
})

test('the layout of the public pages shows the page inside its column', async () => {
  const { Route } = await load('src/routes/_public.tsx', ['Route'], { createFileRoute: () => (options: object) => options, Outlet: 'Outlet' })
  const view = expand(Route.component({}))
  assert.ok(find(find(view, (e) => e.type === 'main'), (e) => e.type === 'Outlet'))
})
