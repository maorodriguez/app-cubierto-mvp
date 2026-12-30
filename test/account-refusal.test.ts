import './api-harness.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountFetch, drawAccount } from '../src/lib/screen-account.ts'
import { load, render } from './load-component.ts'
import { tenantDb } from './helpers.ts'
import { bridgeFetch, type Handler } from './fetch-bridge.ts'

// Another account signs in from a second tab. Until the first tab notices, what it asks for and saves goes with the new cookie.
const g = globalThis as unknown as { __session?: string; __headers?: Record<string, string>; window?: unknown }

async function twoRestaurants(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  process.env.PLATFORM_DB_PATH ??= join(dir, 'platform.db')
  t.after(() => {
    rmSync(dir, { recursive: true, force: true })
    delete g.__session
    delete g.__headers
    delete g.window
  })
  const { platformDb } = await import('../src/server/platform-db.ts')
  const { createTenant } = await import('../src/server/tenants.ts')
  const { createSessionToken } = await import('../src/server/session.ts')
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, Handler>
  const platform = platformDb()
  const open = (name: string) => {
    const r = createTenant(platform, { name, adminEmail: `admin@${name}.test`, adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
    assert.ok(r.ok)
    const db = tenantDb(platform, r.tenant.id)!
    const { id } = db.prepare('SELECT id FROM users').get() as { id: number }
    return { db, account: `${r.tenant.id}:${id}`, token: createSessionToken(id, r.tenant.id) }
  }
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const a = open(`alfa${n}`)
  const b = open(`beta${n}`)

  // The screen: it has drawn A's account. Its requests go through the app's own fetch to the real handlers.
  const reloads = { count: 0 }
  g.window = { location: { pathname: '/customers', replace: (to: string) => (assert.equal(to, '/customers', 'the screen, without its query'), reloads.count++) } }
  drawAccount(a.account)
  g.__session = a.token
  bridgeFetch(t, api)
  const call = (name: string, data?: unknown) => accountFetch(name, { method: 'POST', body: data === undefined ? undefined : JSON.stringify(data) })
  return { platform, a, b, reloads, call }
}

const tags = (db: { prepare: (sql: string) => { all: () => unknown[] } }) => db.prepare('SELECT name FROM tags ORDER BY name').all().map((r) => (r as { name: string }).name)

test("a read with the screen's account and the cookie's matching works, and so does a write", async (t) => {
  const { a, reloads, call } = await twoRestaurants(t)
  assert.equal((await call('createTag', { name: 'Terraza' })).status, 200)
  const read = await call('getTags')
  assert.equal(read.status, 200)
  assert.deepEqual(((await read.json()) as { name: string }[]).map((tag) => tag.name).filter((n) => n === 'Terraza'), ['Terraza'])
  assert.ok(tags(a.db).includes('Terraza'))
  assert.equal(reloads.count, 0)
})

test("a list read with the last account's screen is refused and the document loads again", async (t) => {
  const { b, reloads, call } = await twoRestaurants(t)
  g.__session = b.token
  for (const read of ['getTags', 'listNotifications']) {
    const res = await call(read)
    assert.equal(res.status, 409, read)
    assert.equal(await res.text(), '', `${read}: nothing of the other restaurant`)
  }
  assert.equal(reloads.count, 2)
})

test("a save with the last account's screen is refused: nothing is written to the other restaurant", async (t) => {
  const { b, reloads, call } = await twoRestaurants(t)
  g.__session = b.token
  const before = tags(b.db)
  assert.equal((await call('createTag', { name: 'Terraza' })).status, 409)
  assert.deepEqual(tags(b.db), before)
  assert.equal(reloads.count, 1)
})

test("a sign-out from the last account's screen ends no session of the other one", async (t) => {
  const { b, reloads, call } = await twoRestaurants(t)
  g.__session = b.token
  assert.equal((await call('logout')).status, 409)
  assert.deepEqual(b.db.prepare('SELECT sessions_valid_after AS at FROM users').all().map((r) => r.at), [0])
  assert.equal(reloads.count, 1)
})

test('what has no session behind it is not refused by the account a screen states', async (t) => {
  const { call } = await twoRestaurants(t)
  delete g.__session
  assert.deepEqual(await (await call('logout')).json(), { signedOut: true })
})

test('an export link names the account on screen', async () => {
  const link = (account?: string) => render('src/components/customers/export-link.tsx', 'ExportLink', { href: '/api/export/customers?q=ana', testId: 'x' }, { useRouteContext: ({ select }: { select: (c: object) => unknown }) => select({ user: { account } }) })
  assert.equal(((await link('1:2')) as any).props.href, '/api/export/customers?q=ana&account=1%3A2')
  assert.equal(((await link()) as any).props.href, '/api/export/customers?q=ana')
})

test('the live channel of another account is refused, and one of its own or with none stated is not', async (t) => {
  const { a, b } = await twoRestaurants(t)
  const { Route } = (await import('../src/routes/api/events.ts')) as any
  const channel = (account?: string): Promise<Response> =>
    Route.options.server.handlers.GET({ request: new Request(`http://app.test/api/events${account ? `?account=${encodeURIComponent(account)}` : ''}`, { headers: { cookie: `session=${b.token}` } }) })
  const stale = await channel(a.account)
  await stale.body?.cancel() // were it open, its pings would keep the test running
  assert.deepEqual([stale.status, stale.headers.get('x-account-changed'), stale.body], [409, '1', null])
  for (const stated of [b.account, undefined]) {
    const own = await channel(stated)
    await own.body?.cancel()
    assert.deepEqual([own.status, own.headers.get('content-type')], [200, 'text/event-stream'])
  }
})

test("an export asked with the last account's link sends the browser back to its screen, with no file", async (t) => {
  const { platform, a, b } = await twoRestaurants(t)
  const { exportResponse } = await import('../src/server/export-http.ts')
  const download = (token: string, referer?: string) =>
    exportResponse(platform, new Request(`http://app.test/api/export/customers?account=${encodeURIComponent(a.account)}`, { headers: { cookie: `session=${token}`, ...(referer ? { referer } : {}) } }), 'exportCustomers')
  const same = download(a.token)
  assert.equal(same.status, 200)
  assert.match(same.headers.get('content-type')!, /text\/csv/)
  const other = download(b.token, 'http://app.test/customers?q=ana')
  assert.equal(other.status, 303)
  assert.equal(other.headers.get('location'), '/customers', 'nothing the last account typed goes along')
  assert.equal(other.headers.get('content-disposition'), null)
  assert.equal(await other.text(), '')
  assert.equal(download(b.token).headers.get('location'), '/')
  assert.equal(download(b.token, 'http://evil.test//evil.test/x').headers.get('location'), '/evil.test/x', 'only ever a path of this app')
})
