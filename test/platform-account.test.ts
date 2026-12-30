import './api-harness.ts'
import { test, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountFetch, drawAccount } from '../src/lib/screen-account.ts'
import { fakes, load, reactFakes } from './load-component.ts'
import { tenantDb } from './helpers.ts'
import { bridgeFetch, callHandler, type Handler } from './fetch-bridge.ts'

// Another platform administrator signs in from a second tab. Until the first tab notices, what it asks for goes with the new cookie.
const g = globalThis as unknown as { __session?: string; __headers?: Record<string, string>; __dropped?: string[]; window?: unknown }

const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
Object.assign(process.env, { PLATFORM_DB_PATH: join(dir, 'platform.db'), TENANTS_DIR: join(dir, 'tenants'), DATABASE_PATH: join(dir, 'app.db') })
after(() => rmSync(dir, { recursive: true, force: true }))

// First: the drawn account is the document's, and this file is one document.
test('a server render of the panel records no account', async () => {
  let account = 'p:1'
  const { PlatformLayout } = await load(
    'src/routes/_platform.tsx',
    ['PlatformLayout'],
    // Effects do not run on the server, nor under these.
    fakes({ createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ admin: { account, email: 'ana@example.com' } }) }) }),
  )
  assert.ok(PlatformLayout())
  account = 'p:2'
  assert.ok(PlatformLayout())
})

test('under another administrator nothing of the last one is drawn and the document loads again', async (t) => {
  let reloads = 0
  g.window = { location: { pathname: '/platform/restaurants/3', replace: (to: string) => (assert.equal(to, '/platform/restaurants/3'), reloads++) } }
  t.after(() => delete g.window)
  const react = reactFakes()
  let admin = { account: 'p:1', email: 'ana@example.com' }
  const { PlatformLayout } = await load(
    'src/routes/_platform.tsx',
    ['PlatformLayout'],
    fakes({ ...react.fakes, createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ admin }) }) }),
  )
  const view = react.mount<any>(() => PlatformLayout())
  view.rerender()
  assert.ok(view.current)
  assert.equal(reloads, 0)
  admin = { account: 'p:2', email: 'bea@example.com' }
  view.rerender()
  assert.equal(view.current, null)
  assert.equal(reloads, 1)
})

const signIns = async () => {
  const { platformDb } = await import('../src/server/platform-db.ts')
  const { createPlatformToken } = await import('../src/server/session.ts')
  const { createTenant, deleteTenant } = await import('../src/server/tenants.ts')
  const api = (await import('../src/server/platform-api.ts')) as unknown as Record<string, Handler>
  const platform = platformDb()
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const admin = (name: string) => {
    const id = Number(platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, 'x', 1)").run(`${name}${n}@example.com`).lastInsertRowid)
    return { id, account: `p:${id}`, token: createPlatformToken(id) }
  }
  const restaurant = (name: string) => {
    const r = createTenant(platform, { name, adminEmail: `admin@${name}.test`, adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
    assert.ok(r.ok)
    return r.tenant
  }
  const [a, b] = [admin('ana'), admin('bea')]
  const live = restaurant(`alfa${n}`)
  const gone = restaurant(`beta${n}`)
  assert.ok(deleteTenant(platform, gone.id, b.id, { confirmName: gone.name }).ok)
  const userId = (tenantDb(platform, live.id)!.prepare('SELECT id FROM users').get() as { id: number }).id
  const call = async (name: string, data?: unknown): Promise<any> => callHandler(api, name, data)
  const stored = () => JSON.stringify([...['platform_admins', 'tenants', 'password_resets'].map((table) => platform.prepare(`SELECT * FROM ${table}`).all()), tenantDb(platform, live.id)!.prepare('SELECT * FROM users').all()])
  return { platform, api, a, b, live, gone, userId, call, stored }
}
const setup = (t: TestContext) => {
  t.after(() => {
    delete g.__session
    delete g.__headers
    delete g.__dropped
  })
  return signIns()
}

test('every platform function refuses the account of a screen that is not the cookie, and changes nothing', async (t) => {
  const { api, a, b, live, gone, userId, call, stored } = await setup(t)
  const tenantId = live.id
  // Each with what would succeed, so that "changes nothing" says something.
  const calls: Record<string, unknown> = {
    platformLogout: undefined,
    setPlatformLocale: { locale: 'en' },
    setPlatformAppearance: { mode: 'dark' },
    getTenants: undefined,
    createTenantFn: { name: 'Gama', adminEmail: 'admin@gama.test', adminPassword: 'secreto123' },
    createDemoDataFn: { confirm: true, adminEmail: 'demo@example.com', adminPassword: 'secreto123' },
    updateTenantFn: { id: tenantId, form: { name: 'Nuevo', timezone: 'America/Bogota' } },
    setTenantStatusFn: { id: tenantId, status: 'suspendido' },
    deleteTenantFn: { id: tenantId, form: { confirmName: live.name } },
    restoreTenantFn: { id: gone.id },
    getTenantDetail: { id: tenantId },
    createTenantUser: { tenantId, form: { email: 'host@gama.test', password: 'clave12345', role: 'host' } },
    setTenantUserRole: { tenantId, userId, role: 'host' },
    setTenantUserActive: { tenantId, userId, active: false },
    resetTenantUserPassword: { tenantId, userId, password: 'otra-clave-1' },
    deleteTenantUser: { tenantId, userId },
    restoreTenantUser: { tenantId, userId },
  }
  // getPlatformMe says who the screen is for, and signing in is how the account changes.
  assert.deepEqual(Object.keys(calls).sort(), Object.keys(api).filter((n) => n !== 'getPlatformMe' && n !== 'platformLogin').sort(), 'a new platform function belongs in this list')
  g.__session = b.token
  g.__headers = { 'x-account': a.account }
  const before = stored()
  for (const [name, data] of Object.entries(calls)) {
    const refused = await call(name, data).then(
      () => assert.fail(`${name} was not refused`),
      (err: unknown) => err as Response,
    )
    assert.ok(refused instanceof Response, `${name}: ${refused}`)
    assert.deepEqual([refused.status, refused.headers.get('x-account-changed'), refused.body], [409, '1', null], name)
  }
  assert.equal(stored(), before)
})

test("the screen's own administrator, and a request that states no account, are served: the deletion is recorded as theirs", async (t) => {
  const { platform, a, live, call } = await setup(t)
  g.__session = a.token
  for (const headers of [{ 'x-account': a.account }, {}]) {
    g.__headers = headers as Record<string, string>
    assert.ok((await call('getTenants')).tenants.length)
  }
  g.__headers = { 'x-account': a.account }
  assert.equal((await call('deleteTenantFn', { id: live.id, form: { confirmName: live.name } })).ok, true)
  assert.equal((platform.prepare('SELECT deleted_by FROM tenants WHERE id = ?').get(live.id) as { deleted_by: number }).deleted_by, a.id)
})

test("a sign-out from the last administrator's screen ends no session of the other one and keeps the cookie", async (t) => {
  const { platform, a, b, call } = await setup(t)
  const after = (id: number) => (platform.prepare('SELECT sessions_valid_after AS at FROM platform_admins WHERE id = ?').get(id) as { at: number }).at
  g.__dropped = []
  g.__session = b.token
  g.__headers = { 'x-account': a.account }
  await assert.rejects(call('platformLogout'), Response)
  assert.deepEqual([after(a.id), after(b.id), g.__dropped], [0, 0, []])
  g.__headers['x-account'] = b.account
  assert.deepEqual(await call('platformLogout'), { signedOut: true })
  assert.ok(after(b.id) > 0)
  assert.deepEqual(g.__dropped, ['platform_session'])
})

test('with no platform session there is no other account to refuse', async (t) => {
  const { a, call } = await setup(t)
  delete g.__session
  g.__headers = { 'x-account': a.account }
  assert.deepEqual(await call('platformLogout'), { signedOut: true })
})

test("a restaurant account stated to the panel is not an administrator's", async (t) => {
  const { a, call } = await setup(t)
  g.__session = a.token
  g.__headers = { 'x-account': `1:${a.id}` }
  await assert.rejects(call('getTenants'), Response)
})

test('signing in is not refused to a document that still states the last administrator', async (t) => {
  const { platform, a, call } = await setup(t)
  const { hashPassword } = await import('../src/server/password.ts')
  const email = `cora${Date.now().toString(36)}@example.com`
  platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 1)').run(email, hashPassword('secreto123'))
  delete g.__session // signed out in this tab, which keeps what it had drawn
  g.__headers = { 'x-account': a.account }
  assert.equal((await call('platformLogin', { email, password: 'secreto123' })).ok, true)
  g.__session = a.token // and with a cookie already there, signed in from another tab
  g.__headers = { 'x-account': 'p:0' }
  assert.equal((await call('platformLogin', { email, password: 'secreto123' })).ok, true)
})

// The panel's document states its account to api.ts too: the root asks there for the language and the look, a restaurant session or not.
test("the panel's language and look are answered beside a restaurant session", async (t) => {
  const { a, live, userId } = await setup(t)
  const { createSessionToken } = await import('../src/server/session.ts')
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, Handler>
  g.__session = createSessionToken(userId, live.id)
  g.__headers = { 'x-account': a.account }
  for (const name of ['getLocale', 'getAppearance']) assert.ok(await api[name]({ data: { scope: 'platform' } }), name)
})

test('who is signed in is always answered, with the account the screen will state', async (t) => {
  const { a, b, call } = await setup(t)
  g.__session = b.token
  g.__headers = { 'x-account': a.account }
  const me = await call('getPlatformMe')
  assert.deepEqual([me.id, me.account], [b.id, b.account])
})

test("the panel's requests state the drawn administrator, and a refusal loads the document again", async (t) => {
  const { a, b, api } = await setup(t)
  let reloads = 0
  g.window = { location: { pathname: '/platform', replace: (to: string) => (assert.equal(to, '/platform'), reloads++) } }
  t.after(() => delete g.window)
  drawAccount(a.account)
  bridgeFetch(t, api)
  g.__session = a.token
  assert.equal((await accountFetch('getTenants', { method: 'GET' })).status, 200)
  assert.equal(reloads, 0)
  g.__session = b.token
  assert.equal((await accountFetch('getTenants', { method: 'GET' })).status, 409)
  assert.equal(reloads, 1)
})
