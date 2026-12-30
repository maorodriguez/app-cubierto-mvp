import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { load } from './load-component.ts'
import { startInstance } from '../src/start.ts'
import { isPlatformPath, isPublicPath, lowerCaseAddress, notFoundTarget } from '../src/lib/not-found.ts'
import { shell as es } from '../src/i18n/es/shell.ts'
import { shell as en } from '../src/i18n/en/shell.ts'

test('the way back stays inside the area of the URL', () => {
  assert.equal(notFoundTarget('/platform'), '/platform')
  assert.equal(notFoundTarget('/platform/nope'), '/platform')
  assert.equal(notFoundTarget('/does-not-exist'), '/')
  assert.equal(notFoundTarget('/reservas'), '/')
  assert.equal(notFoundTarget('/platformer'), '/')
})

test('the language/look scope and the way back use the same platform rule', () => {
  for (const p of ['/platform', '/platform/nope', '/platform/login', '/platformer', '/platform-old', '/', '/reservas']) {
    assert.equal(notFoundTarget(p) === '/platform', isPlatformPath(p), p)
  }
  assert.match(readFileSync('src/routes/__root.tsx', 'utf8'), /isPlatformPath\(location\.pathname\)/)
})

test('the not-found texts exist in both languages', () => {
  for (const k of ['notFound.title', 'notFound.text', 'notFound.cta'] as const) {
    assert.ok(es[k], k)
    assert.ok(en[k], k)
  }
})

test('the router uses the not-found page as its default', () => {
  assert.match(readFileSync('src/router.tsx', 'utf8'), /defaultNotFoundComponent: NotFound/)
})

// Node cannot import .tsx (ERR_UNKNOWN_FILE_EXTENSION) and the project has no DOM test runner, so these are source scans (as in field-component.test.ts).
test('the not-found page reads its texts through useT and links to the notFoundTarget of the current path', () => {
  const src = readFileSync('src/components/not-found.tsx', 'utf8')
  for (const k of ['notFound.title', 'notFound.text', 'notFound.cta']) assert.match(src, new RegExp(`t\\('${k}'\\)`))
  assert.match(src, /to=\{notFoundTarget\(pathname\)\}/)
})

test('the root route wraps the outlet, and so the not-found page, in the language and appearance providers', () => {
  const src = readFileSync('src/routes/__root.tsx', 'utf8')
  assert.match(src, /shellComponent: RootDocument/)
  assert.match(src, /<LocaleProvider[^>]*>\s*<AppearanceProvider[^>]*>\s*\{children\}\s*<\/AppearanceProvider>\s*<\/LocaleProvider>/)
})

// The server path: the request middleware of start.ts, then the server router with the options of router.tsx. A number is the status
// the router answers, a string the address of a redirect.
const server = async () => {
  Object.assign(globalThis, { self: globalThis }) // the router reads `self`, which Node does not have
  const root = createRootRoute()
  const routeTree = root.addChildren([
    ...['/metrics/qr', '/platform', '/platform/login', '/reset-password'].map((path) => createRoute({ getParentRoute: () => root, path })),
    createRoute({ getParentRoute: () => root, path: '/r/$slug', caseSensitive: true }),
  ])
  const { getRouter } = await load<any>('src/router.tsx', ['getRouter'], { createRouter: (options: object) => options })
  const options = getRouter()
  const { requestMiddleware = [] } = await startInstance.getOptions()
  return async (address: string, handlerType = 'router'): Promise<string | number> => {
    const request = new Request(`http://localhost${address}`, { headers: { 'Sec-Fetch-Site': 'same-origin' } })
    for (const { options: middleware } of requestMiddleware as any[]) {
      const answer = await middleware.server({ request, handlerType, next: () => undefined })
      if (answer) return answer.status === 307 ? answer.headers.get('location') : answer.status
    }
    const url = new URL(request.url)
    const router = createRouter({ ...options, routeTree, history: createMemoryHistory({ initialEntries: [url.pathname + url.search] }), isServer: true, origin: 'http://localhost' } as any)
    await router.load()
    const result = (router as any)._serverResult
    return result.type === 'redirect' ? result.redirect.options.href : result.status
  }
}

test('only a path with capitals is redirected: every other address answers directly, its query as typed', async () => {
  const open = await server()
  const typed = '?src=qr&utm_id=120213456789012345&v=1.0&q=1e3&a=1&a=2&t=AbC'
  for (const path of ['/r/casa', '/metrics/qr', '/platform', '/reset-password']) assert.equal(await open(path + typed), 200, path)
  for (const [address, sent] of [
    ['/METRICS/QR', '/metrics/qr'],
    ['/metrics/QR', '/metrics/qr'],
    ['/PLATFORM', '/platform'],
    ['/Platform/Login', '/platform/login'],
    ['/Reset-Password', '/reset-password'],
  ]) {
    assert.equal(await open(address + typed), sent + typed, address)
    assert.equal(await open(sent + typed), 200, `${sent} stays`)
  }
  assert.equal(await open('/R/casa'), 404)
  assert.equal(await open('/r/Casa'), 200) // its slug as written: the loader answers that it does not exist
})

test('server routes and server functions with capitals are not redirected', async () => {
  const open = await server()
  // The tiny router above serves none of them: 404 is its own answer, reached without a redirect.
  const routes = readdirSync('src/routes', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
  assert.ok(routes.includes('healthz.ts') && routes.includes('api/events.ts'))
  for (const f of routes) assert.equal(await open(`/${f.slice(0, -'.ts'.length).toUpperCase()}?q=Ana`), 404, f)
  assert.equal(await open('/_serverFn/AbC', 'serverFn'), 404)
})

test('an address nobody serves ends in not-found, never in a loop or on another host', async () => {
  const open = await server()
  // Percent escapes are not capitals of the path.
  assert.equal(await open('/caf%C3%A9'), 404)
  for (const address of ['/NADA', '/Caf%C3%89', '/A%2FB', '/A%25B', '//EVIL.example/X', '/%5CEVIL.example', '/\\EVIL.example']) {
    let answer: string | number = address
    for (let hop = 0; typeof answer === 'string'; hop++) {
      assert.ok(hop < 3, `${address} loops at ${answer}`)
      answer = await open(answer)
      if (typeof answer === 'string') assert.match(answer, /^\/(?![/\\])/, address)
    }
    assert.equal(answer, 404, address)
  }
})

test('a percent-escaped letter is read as that letter, so the lower-case rule applies to it too', async () => {
  const open = await server()
  assert.equal(await open('/metrics/%51R?src=qr'), '/metrics/qr?src=qr')
  assert.equal(await open('/metrics/%71r'), '/metrics/qr')
  // Diners' pages: the letters are written out, their case untouched.
  assert.equal(await open('/%72/casa/survey/AbC%64Ef'), '/r/casa/survey/AbCdEf')
  assert.equal(await open('/%52/casa'), '/R/casa') // as /R/casa: not found
  assert.equal(await open('/%72%2Fcasa'), '/r%2Fcasa') // an escaped slash stays escaped
  assert.equal(await open('/r%2Fcasa'), 404)
  // The rule itself, over every byte: only the escapes of the ASCII letters are written out, in either hex case, and only once.
  const sent = (address: string) => lowerCaseAddress(`http://localhost${address}`)
  for (let byte = 0; byte < 256; byte++) {
    const hex = byte.toString(16).padStart(2, '0')
    const char = String.fromCharCode(byte)
    for (const escape of [`%${hex}`, `%${hex.toUpperCase()}`]) assert.equal(sent(`/a${escape}`), /^[a-z]$/i.test(char) ? `/a${char.toLowerCase()}` : null, escape)
  }
  assert.equal(sent('/%2551'), null) // an escaped percent sign, not an escaped Q
  assert.equal(sent('/%48ealthz'), null) // server routes answer directly, escaped or not
  assert.equal(sent('/%41pi/Events'), null)
  assert.equal(sent('/%50latform'), '/platform')
  assert.equal(sent('/%72/Casa'), '/r/Casa') // sent here, not left to the router
  assert.equal(sent('//%45VIL.example?q=%51'), '/evil.example?q=%51') // never `//host`, the query as typed
})

// The redirect lowers the whole path: a parameter in a screen's path would lose its capitals.
test('every application route is lower case, and its only parameter outside /r is the numeric restaurant id', () => {
  const union = readFileSync('src/routeTree.gen.ts', 'utf8').match(/fullPaths:((?:\s*\| '[^']*')+)/)![1]
  const paths = [...union.matchAll(/'([^']*)'/g)].map((m) => m[1]).filter((p) => !isPublicPath(p))
  assert.ok(paths.includes('/metrics/qr') && paths.includes('/platform/restaurants/$id'))
  for (const p of paths) {
    assert.equal(p, p.toLowerCase(), p)
    for (const param of p.match(/\$[^/]*/g) ?? []) assert.equal(`${p} ${param}`, '/platform/restaurants/$id $id')
  }
})
