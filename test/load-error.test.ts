import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DEFAULT_LOCALE, msg, tr } from '../src/i18n/core.ts'
import { DEFAULT_APPEARANCE } from '../src/themes/cookies.ts'
import { all, find, load, reactFakes, text, useT, type Element } from './load-component.ts'
import { NOT_SIGNED_OUT } from './sign-out-answers.ts'

test('every route falls back to the shared load error: no route sets its own screen', () => {
  assert.match(readFileSync('src/router.tsx', 'utf8'), /defaultErrorComponent: LoadError/)
  const own = readdirSync('src/routes', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && /errorComponent/.test(readFileSync(`src/routes/${f}`, 'utf8')))
  assert.deepEqual(own, [])
})

test('load error: translated message, no error text, retry reloads the routes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const react = reactFakes()
  let reloads = 0
  let done = () => {}
  const invalidate = () => (reloads++, new Promise<void>((resolve) => (done = resolve)))
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, useRouter: () => ({ invalidate }) })
  const view = react.mount<unknown>(() => LoadError({ error: new Error('MARKER no such table: customers') }))
  assert.doesNotMatch(JSON.stringify(view.current), /MARKER/)
  const button = () => find(view.current, (e) => e.type === 'button')!
  assert.match(text(view.current), /This page could not be loaded\./)
  button().props.onClick()
  assert.equal(reloads, 1)
  assert.equal(button().props.disabled, true)
  assert.equal(text(button()), 'Loading…')
  done()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(button().props.disabled, false)
  assert.equal(text(button()), 'Try again')
  assert.equal(button().props.type, 'button')
  assert.equal(tr('es', msg('common.loadFailed')), 'No se pudo cargar la página.')
  assert.equal(tr('es', msg('common.retry')), 'Reintentar')
})

test('load error: an unavailable restaurant gets its own message and a sign-out, no retry', async () => {
  const react = reactFakes()
  const calls: string[] = []
  const router = { invalidate: async () => void calls.push('invalidate'), navigate: async ({ to }: { to: string }) => void calls.push(to) }
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, msg, tr, useRouter: () => router, logout: async () => (calls.push('logout'), { signedOut: true }) })
  const view = react.mount<Element>(() => LoadError({ error: new Error('tenant_unavailable') }))
  assert.equal(view.current.props.role, 'alert')
  assert.equal(view.current.props['data-testid'], undefined) // not a failed load: there is nothing to retry
  // The account's language cannot be read: both are shown, each marked with its own.
  const said = (lang: string) => all(view.current, (e) => e.props.lang === lang).map(text)
  assert.deepEqual(said('es'), ['Restaurante no disponible temporalmente. Inténtalo más tarde', 'Salir'])
  assert.deepEqual(said('en'), ['Restaurant temporarily unavailable. Try again later', 'Sign out'])
  assert.equal(all(view.current, (e) => e.type === 'button').length, 1)
  const button = () => find(view.current, (e) => e.type === 'button')!
  assert.equal(button().props.type, 'button')
  assert.equal(button().props['data-retry'], undefined) // a retry elsewhere never hands the focus to a sign-out
  assert.equal(text(button()), 'Salir / Sign out')
  button().props.onClick()
  assert.equal(button().props.disabled, true)
  assert.equal(text(button()), 'Cargando… / Loading…')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['logout', 'invalidate', '/login'])
  assert.equal(all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed').length, 0) // a sign-out that works says nothing
})

test('load error: a sign-out that cannot reach the server says so and leaves the button ready', async () => {
  const react = reactFakes()
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, msg, tr, useRouter: () => ({}), logout: async () => Promise.reject(new TypeError('Failed to fetch')) })
  const view = react.mount<Element>(() => LoadError({ error: new Error('tenant_unavailable') }))
  const button = () => find(view.current, (e) => e.type === 'button')!
  const failed = () => all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed')
  assert.equal(failed().length, 0)
  button().props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(button().props.disabled, false)
  assert.equal(text(failed()[0]), 'No se pudo cerrar la sesión. Intenta de nuevo.Could not sign out. Try again.')
  // A new press takes the message away, so that the next failure is announced again.
  button().props.onClick()
  assert.equal(failed().length, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(failed().length, 1)
})

test('load error: retry reloads the document when a code file failed to download', async () => {
  const messages = [
    'Failed to fetch dynamically imported module: http://x/assets/a.js', // Chrome
    'error loading dynamically imported module: http://x/assets/a.js', // Firefox
    'Importing a module script failed.', // Safari
  ]
  let reloads = 0
  ;(globalThis as any).window = { location: { reload: () => reloads++ } }
  try {
    for (const message of messages) {
      const react = reactFakes()
      const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, useRouter: () => ({ invalidate: () => assert.fail('invalidate cannot fetch the file again') }) })
      const view = react.mount<unknown>(() => LoadError({ error: new TypeError(message) }))
      find(view.current, (e) => e.type === 'button')!.props.onClick()
    }
    assert.equal(reloads, messages.length)
  } finally {
    delete (globalThis as any).window
  }
})

test('root document: a failure of the root keeps the last language and look seen, else the defaults', async () => {
  const react = reactFakes()
  let context: { locale?: string; appearance?: object } = {}
  const LocaleProvider = () => null
  const { Route } = await load('src/routes/__root.tsx', ['Route'], {
    ...react.fakes,
    createRootRoute: (options: object) => ({ ...options, useRouteContext: () => context }),
    useAppearanceState: (appearance: object) => ({ look: appearance, value: appearance }),
    LocaleProvider,
    DEFAULT_LOCALE,
    DEFAULT_APPEARANCE,
  })
  const page = 'the page or its error screen'
  const view = react.mount<Element>(() => Route.shellComponent({ children: page }))
  const shown = () => {
    view.rerender()
    const provider = find(view.current, (e) => e.type === LocaleProvider)!
    assert.ok(find(provider, (e) => [e.props.children].flat().includes(page)), 'the screen is inside the providers')
    assert.equal(provider.props.locale, view.current.props.lang)
    return [view.current.props.lang, view.current.props['data-theme']]
  }
  const fresh = () => [view.current.props.lang, view.current.props['data-theme']]
  assert.deepEqual(fresh(), [DEFAULT_LOCALE, DEFAULT_APPEARANCE.theme])
  context = { locale: 'en', appearance: { theme: 'seen', mode: 'dark' } }
  assert.deepEqual(shown(), ['en', 'seen'])
  context = {}
  assert.deepEqual(shown(), ['en', 'seen'])
})

// The root document over its real `beforeLoad`: `ask` starts a load of the root (the server answers with the account's language of that moment), `end` commits it.
async function mountRoot() {
  const react = reactFakes()
  const state = { account: 'en', context: {} as object, path: '/customers' }
  const LocaleProvider = () => null
  const { Route } = await load('src/routes/__root.tsx', ['Route'], {
    ...react.fakes,
    createRootRoute: (options: object) => ({ ...options, useRouteContext: () => state.context }),
    useAppearanceState: (appearance: object) => ({ look: appearance, value: appearance }),
    getLocale: async () => state.account,
    getAppearance: async () => DEFAULT_APPEARANCE,
    LocaleProvider,
    DEFAULT_LOCALE,
    DEFAULT_APPEARANCE,
  })
  const view = react.mount<Element>(() => Route.shellComponent({ children: 'page' }))
  const ask = (path = state.path): Promise<object> => {
    state.path = path
    view.rerender()
    return Route.beforeLoad({ location: { pathname: path } })
  }
  // A failed root ends with no context.
  const end = async (answer: Promise<object> | object) => {
    state.context = await answer
    view.rerender()
    view.rerender()
  }
  const choose = (locale: string, saving?: Promise<unknown>) => find(view.current, (e) => e.type === LocaleProvider)!.props.setLocale(locale, saving)
  const shown = () => view.current.props.lang
  await end(ask())
  return { state, ask, end, choose, shown }
}

async function inBrowser(run: () => Promise<void>) {
  ;(globalThis as any).window = {}
  try {
    await run()
  } finally {
    delete (globalThis as any).window
  }
}

test('root document: a language chosen while a page is loading stays when the load ends', () =>
  inBrowser(async () => {
    const root = await mountRoot()
    const loading = root.ask('/reservations') // asked before the choice: it answers with the old language
    root.choose('es')
    assert.equal(root.shown(), 'es')
    await root.end(loading)
    assert.equal(root.shown(), 'es')

    // The next answer, asked after the choice, is the account's language again.
    await root.end(root.ask('/settings'))
    assert.equal(root.shown(), 'en')
  }))

test('root document: a retry after a server outage shows the language of the account, not an unsaved choice', () =>
  inBrowser(async () => {
    const root = await mountRoot()
    root.choose('es') // the server is down: the account never gets it
    root.state.path = '/reservations'
    await root.end({})
    assert.equal(root.shown(), 'es')

    await root.end(root.ask()) // retry: same page
    assert.equal(root.shown(), 'en')
  }))

test('root document: over a server-rendered page, a choice holds until the browser asks again', async () => {
  // The server and the browser each have their own copy of the root, and the server has answered other pages before this one.
  const server = await mountRoot()
  const root = await mountRoot()
  await server.ask()
  const rendered = await server.ask() // no window: the answer of the server render
  await inBrowser(async () => {
    await root.end(rendered) // hydration
    root.choose('es')
    assert.equal(root.shown(), 'es')
    await root.end(root.ask('/settings'))
    assert.equal(root.shown(), 'en')
  })
})

test('root document: a language just chosen stays when the page reloads its data before it is saved', () =>
  inBrowser(async () => {
    const root = await mountRoot()
    let saved = () => {}
    const saving = new Promise<void>((resolve) => (saved = resolve))
    const { useChooseLocale } = await load('src/i18n/react.tsx', ['useChooseLocale'], {
      createContext: () => ({}),
      useContext: () => ({ locale: root.shown(), setLocale: root.choose }),
      useCallback: (fn: unknown) => fn,
    })
    const chosen: Promise<void> = useChooseLocale(() => saving).choose('es')

    await root.end(root.ask()) // the save is in flight: the server still says English
    assert.equal(root.shown(), 'es')

    const stale = root.ask() // asked before the save lands, answered after
    root.state.account = 'es'
    saved()
    await chosen
    await root.end(stale)
    assert.equal(root.shown(), 'es')

    await root.end(root.ask())
    assert.equal(root.shown(), 'es')
    root.state.account = 'en' // changed on another device: the account's language again
    await root.end(root.ask())
    assert.equal(root.shown(), 'en')
  }))

test('root document: a choice that could not be saved gives way to the account on the next load', () =>
  inBrowser(async () => {
    const root = await mountRoot()
    let fail = () => {}
    const saving = new Promise<void>((_, reject) => (fail = () => reject(new Error('offline'))))
    root.choose('es', saving)
    await root.end(root.ask()) // still in flight
    assert.equal(root.shown(), 'es')

    fail()
    await assert.rejects(saving)
    assert.equal(root.shown(), 'es', 'nothing changes under the reader until a load')
    await root.end(root.ask())
    assert.equal(root.shown(), 'en')
  }))

test('load error: the retry button takes the focus back, unless it is elsewhere', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const body = {}
  let focused = 0
  let shown = true // false once the page loads and the screen is gone
  const doc = { body, activeElement: body as object, querySelector: (s: string) => (s === '[data-retry]' && shown ? { focus: () => focused++ } : null) }
  Object.assign(globalThis, { document: doc })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, useRouter: () => ({ invalidate: async () => {} }) })
  const view = react.mount<Element>(() => LoadError({ error: new Error('boom') }))
  const retry = async () => {
    const button = find(view.current, (e) => e.type === 'button')!
    assert.equal(button.props['data-retry'], true)
    button.props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(focused, before) // not before React has drawn: the button is still disabled
    t.mock.timers.tick(0)
  }
  let before = 0
  await retry()
  assert.equal(focused, 1)
  before = 1
  doc.activeElement = {} // the user moved on while it loaded
  await retry()
  assert.equal(focused, 1)
  doc.activeElement = body
  shown = false
  await retry()
  assert.equal(focused, 1)
})

test('load error: a retry that works hands the focus to the page, unless it is elsewhere', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const body = {}
  let focused = 0
  const heard: Record<string, ((e: { type: string }) => void)[]> = {}
  let options: unknown
  const main = {
    tabIndex: undefined as number | undefined,
    focus: (o: unknown) => ((options = o), focused++),
    addEventListener: (type: string, f: (e: { type: string }) => void) => (heard[type] ??= []).push(f),
    removeEventListener: (type: string, f: unknown) => (heard[type] = heard[type].filter((g) => g !== f)),
    removeAttribute: (name: string) => (assert.equal(name, 'tabindex'), (main.tabIndex = undefined)),
  }
  const hear = (type: string) => [...(heard[type] ?? [])].forEach((f) => f({ type }))
  const doc = { body, activeElement: body as object, querySelector: (s: string): object | null => (s === 'main' ? main : null) }
  Object.assign(globalThis, { document: doc })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, useRouter: () => ({ invalidate: async () => {} }) })
  const view = react.mount<Element>(() => LoadError({ error: new Error('boom') }))
  const retry = async () => {
    find(view.current, (e) => e.type === 'button')!.props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    t.mock.timers.tick(0)
  }
  await retry()
  assert.equal(focused, 1)
  assert.equal(main.tabIndex, -1) // without it <main> cannot take the focus
  assert.deepEqual(options, { preventScroll: true }) // or a tall page opens under the top bar
  // Left behind, the tabindex would make every later click on plain text focus <main>, and Tab start from its top.
  doc.activeElement = main
  hear('blur') // the window lost the focus: <main> still has it
  assert.equal(main.tabIndex, -1)
  for (const type of ['blur', 'mousedown']) {
    main.tabIndex = -1
    doc.activeElement = body
    if (type === 'mousedown') await retry()
    doc.activeElement = type === 'blur' ? body : main
    hear(type)
    assert.equal(main.tabIndex, undefined, type)
    assert.deepEqual([heard.blur, heard.mousedown], [[], []], type)
  }
  focused = 1
  doc.activeElement = body
  doc.activeElement = {} // the user moved on while it loaded
  await retry()
  assert.equal(focused, 1)
  doc.activeElement = body
  let again = 0 // it failed again: the new screen sits inside <main>, and its button wins over the page
  doc.querySelector = (s: string) => (s === 'main' ? main : { tabIndex: 0, focus: () => again++ })
  await retry()
  assert.deepEqual([again, focused], [1, 1])
  doc.querySelector = () => null // a page with no <main>: nothing to focus, and nothing thrown
  await retry()
  assert.equal(focused, 1)
})

test('load error: a failed sign-out gives the focus back to its button, unless it is elsewhere', async (t) => {
  const body = {}
  const doc = { body, activeElement: body as object }
  Object.assign(globalThis, { document: doc })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, useRouter: () => ({}), logout: async () => Promise.reject(new TypeError('Failed to fetch')) })
  const view = react.mount<Element>(() => LoadError({ error: new Error('tenant_unavailable') }))
  const button = () => find(view.current, (e) => e.type === 'button')!
  let focused = 0
  button().props.ref.current = { focus: () => (assert.equal(button().props.disabled, false), focused++) }
  const signOut = async () => {
    button().props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
  }
  await signOut()
  assert.equal(focused, 1)
  await signOut() // and again after a second failure
  assert.equal(focused, 2)
  doc.activeElement = {}
  await signOut()
  assert.equal(focused, 2)
})

test('load error: a sign-out counts only when the server confirms it', async () => {
  for (const [name, answer] of [...NOT_SIGNED_OUT, ['the confirmation', async () => ({ signedOut: true })] as const]) {
    const react = reactFakes()
    const calls: string[] = []
    const router = { invalidate: async () => void calls.push('invalidate'), navigate: async () => void calls.push('navigate') }
    const { LoadError } = await load('src/components/load-error.tsx', ['LoadError'], { ...react.fakes, useT, msg, tr, useRouter: () => router, logout: answer })
    const view = react.mount<Element>(() => LoadError({ error: new Error('tenant_unavailable') }))
    const button = () => find(view.current, (e) => e.type === 'button')!
    button().props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    const confirmed = name === 'the confirmation'
    assert.equal(all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed').length, confirmed ? 0 : 1, name)
    assert.equal(button().props.disabled, false, name)
    assert.deepEqual(calls, confirmed ? ['invalidate', 'navigate'] : [], name)
  }
})
