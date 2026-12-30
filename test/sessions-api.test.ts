import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ERR_FORBIDDEN } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED, ERR_UNAVAILABLE, tryPlatformContext, tryTenantContext } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createPlatformToken, PLATFORM_COOKIE, readSessionToken, SESSION_COOKIE } from '../src/server/session.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

// The real handlers of src/server/api.ts, with the request and its cookies faked: sign-in, "Salir", list, close and last use as wired.
type Request = { cookies: Record<string, string>; headers: Record<string, string>; ip: string | undefined }
const g = globalThis as unknown as { __platform?: unknown; __req: Request }

const fake = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(spec, ctx, next) {
    // Without the bundler's compiler `createServerFn` drops the return value: the builder returns the handler, behind its validator.
    if (spec === '@tanstack/react-start') {
      return fake('export const createServerFn = () => { let schema; const b = { validator: (s) => { schema = s; return b }, handler: (f) => async (o) => f({ data: schema ? schema.parse(o?.data) : o?.data }) }; return b }')
    }
    if (spec === '@tanstack/react-start/server') {
      return fake(`const r = () => globalThis.__req
        export const getRequest = () => undefined
        export const getCookie = (name) => r().cookies[name]
        export const setCookie = (name, value) => { r().cookies[name] = value }
        export const deleteCookie = (name) => { delete r().cookies[name] }
        export const getRequestHeader = (name) => r().headers[name]
        export const getRequestIP = () => r().ip
        export const setResponseStatus = () => {}
        export const setResponseHeader = () => {}`)
    }
    if (spec.startsWith('.') && !/\.[a-z]+$/.test(spec) && ctx.parentURL) {
      const u = new URL(`${spec}.ts`, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
    return next(spec, ctx)
  },
})
const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o?: { data: unknown }) => Promise<any>>
const platformApi = (await import('../src/server/platform-api.ts')) as unknown as Record<string, () => Promise<unknown>>

process.env.SESSION_SECRET = 'a'.repeat(32)
process.env.TRUST_PROXY = '0'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

let platform: ReturnType<typeof openPlatform>
let tenantId: number
let db: NonNullable<ReturnType<typeof tenantDb>>
let n = 0

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  platform = openPlatform(':memory:')
  g.__platform = platform
  n += 1 // the login throttle is process-wide and keyed by email and address: each test has its own
  const t = createTenant(platform, { name: 'Alfa', adminEmail: `admin${n}@example.com`, adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(t.ok)
  tenantId = t.tenant.id
  db = tenantDb(platform, tenantId)!
  assert.ok(createUser(platform, tenantId, db, { email: `host${n}@example.com`, password: 'secreto123', role: 'host' }).ok)
  device()
})

// A new browser; returns it, so a test can switch back with `use`.
function device(cookie?: string): Request {
  return (g.__req = { cookies: cookie ? { [SESSION_COOKIE]: cookie } : {}, headers: { 'user-agent': IPHONE }, ip: `198.51.100.${n}` })
}
const use = (request: Request) => void (g.__req = request)
const signIn = (who: 'admin' | 'host', password = 'secreto123') => api.login({ data: { email: `${who}${n}@example.com`, password } })
const token = () => g.__req.cookies[SESSION_COOKIE]
const id = (request: Request) => readSessionToken(request.cookies[SESSION_COOKIE])!.sessionId!
const rows = () => db.prepare('SELECT * FROM sessions').all().map((r) => ({ ...r })) as Record<string, any>[]
const validAfter = () => db.prepare('SELECT sessions_valid_after AS v FROM users ORDER BY id').all().map((r) => r.v)

test('login stores the device of the request and its cookie names that row', async () => {
  assert.equal((await signIn('admin')).ok, true)
  const [row] = rows()
  assert.deepEqual([rows().length, row.id, row.os, row.browser, row.ip], [1, id(g.__req), 'iOS', 'Safari', `198.51.100.${n}`])

  // Behind a proxy the stored address is the one the proxy reports.
  process.env.TRUST_PROXY = '1'
  try {
    device().headers['x-forwarded-for'] = '203.0.113.99'
    assert.equal((await signIn('host')).ok, true)
    assert.equal(rows().find((r) => r.id === id(g.__req))!.ip, '203.0.113.99')
  } finally {
    process.env.TRUST_PROXY = '0'
  }
})

test('login that cannot store the row answers unavailable and sets no cookie at all', async (t) => {
  t.mock.method(console, 'error', () => {})
  db.exec("CREATE TRIGGER no_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  assert.deepEqual(await signIn('admin'), { ok: false, error: ERR_UNAVAILABLE })
  assert.deepEqual(g.__req.cookies, {})
})

test('a failed, throttled or suspended login stores nothing and closes nothing; a good one closes the session it replaces', async () => {
  await signIn('admin')
  const first = token()
  const untouched = (when: string) => {
    assert.equal(token(), first, when)
    assert.deepEqual(rows().map((r) => r.closed_at), [null], when)
  }
  assert.equal((await signIn('host', 'wrong-password')).ok, false)
  untouched('wrong password')
  setTenantStatus(platform, tenantId, TenantStatus.suspended)
  assert.equal((await signIn('host')).ok, false)
  untouched('suspended')
  setTenantStatus(platform, tenantId, TenantStatus.active)

  for (let i = 0; i < 20; i++) await signIn('admin', 'wrong-password').catch(() => {})
  await assert.rejects(signIn('admin'), (r: Response) => r.status === 429)
  untouched('throttled')

  assert.equal((await signIn('host')).ok, true)
  assert.equal(tryTenantContext(platform, first), null)
  assert.ok(tryTenantContext(platform, token()))
})

test('an administrator lists and closes; the closed device is refused on its next request', async () => {
  const boss = g.__req
  await signIn('admin')
  const tablet = device()
  await signIn('host')
  use(boss)
  const list = await api.listSessions()
  assert.deepEqual(list.items.map((i: any) => [i.id, i.current]).sort(), [[id(boss), true], [id(tablet), false]].sort())

  assert.deepEqual(await api.closeSession({ data: { id: id(boss) } }), { ok: false, error: { key: 'error.session.own' } })
  await assert.rejects(api.closeSession({ data: { id: 'x'.repeat(65) } }))
  assert.deepEqual(await api.closeSession({ data: { id: id(tablet) } }), { ok: true })

  use(tablet)
  for (const call of [() => api.getPlan(), () => api.listNotifications(), () => api.listSessions()]) await assert.rejects(call(), new RegExp(ERR_UNAUTHENTICATED))
  use(boss)
  assert.deepEqual((await api.listSessions()).items.map((i: any) => i.id), [id(boss)])
})

test('a host and a request with no session get no list, close nothing and delete nothing', async () => {
  await signIn('admin')
  const boss = g.__req
  db.prepare('INSERT INTO sessions (id, user_id, opened_at, last_used_at, closed_at) VALUES (?, 1, 1, 1, 1)').run('old-enough-to-delete')
  device()
  await signIn('host')
  const before = rows()
  for (const [request, error] of [[g.__req, ERR_FORBIDDEN], [device(), ERR_UNAUTHENTICATED]] as const) {
    use(request)
    await assert.rejects(api.listSessions(), new RegExp(error))
    await assert.rejects(api.closeSession({ data: { id: id(boss) } }), new RegExp(error))
  }
  assert.deepEqual(rows(), before)
})

test('the calls the notification bell and the page make by themselves do not count as last use', async () => {
  await signIn('admin')
  db.prepare('UPDATE sessions SET last_used_at = 1').run()
  const lastUsed = () => rows()[0].last_used_at
  await api.listNotifications()
  await api.getUnseenCount()
  await api.markNotificationsSeen()
  await api.getMe()
  assert.equal(lastUsed(), 1)
  await api.getPlan()
  assert.ok(lastUsed() > 1)
})

test('"Salir" from a closed device drops its cookie and ends nobody; from an open one it ends all of that user\'s devices', async () => {
  const boss = g.__req
  await signIn('admin')
  const lost = device()
  await signIn('host')
  const lostToken = token()
  const desk = device()
  await signIn('host')
  use(boss)
  await api.closeSession({ data: { id: id(lost) } })

  use(lost)
  await api.logout()
  assert.equal(lost.cookies[SESSION_COOKIE], undefined)
  assert.deepEqual(validAfter(), [0, 0])
  assert.ok(tryTenantContext(platform, desk.cookies[SESSION_COOKIE]))

  const phone = device()
  await signIn('host')
  const deskToken = desk.cookies[SESSION_COOKIE]
  use(phone)
  setTenantStatus(platform, tenantId, TenantStatus.suspended) // "Salir" still works while suspended
  await api.logout()
  setTenantStatus(platform, tenantId, TenantStatus.active)
  assert.equal(tryTenantContext(platform, deskToken), null)
  assert.equal(tryTenantContext(platform, lostToken), null)
  assert.ok(tryTenantContext(platform, boss.cookies[SESSION_COOKIE]))
})

// The browser counts "Salir" only on this exact answer (use-sign-out.ts, load-error.tsx).
test('"Salir" confirms that it signed out, with a session or with none left', async () => {
  await signIn('host')
  assert.deepEqual(await api.logout(), { signedOut: true })
  assert.deepEqual(await api.logout(), { signedOut: true })
})

test('"Salir" that cannot be recorded keeps the cookie and every session; pressing again ends them all', async (t) => {
  t.mock.method(console, 'error', () => {})
  const desk = device()
  await signIn('host')
  const phone = device()
  await signIn('host')
  const [deskToken, phoneToken] = [desk.cookies[SESSION_COOKIE], token()]
  db.exec('PRAGMA query_only = ON')
  t.after(() => db.exec('PRAGMA query_only = OFF'))
  assert.deepEqual(await api.logout(), { signedOut: false })
  assert.equal(phone.cookies[SESSION_COOKIE], phoneToken)
  assert.ok(tryTenantContext(platform, deskToken))
  db.exec('PRAGMA query_only = OFF')
  await new Promise((done) => setTimeout(done, 5)) // a session opened at the very millisecond of the sign-out stays open
  assert.deepEqual(await api.logout(), { signedOut: true })
  assert.equal(token(), undefined)
  assert.equal(tryTenantContext(platform, deskToken), null)
  assert.equal(tryTenantContext(platform, phoneToken), null)
})

test('"Cerrar sesión" that cannot be recorded keeps the cookie and every session; pressing again ends them all', async (t) => {
  t.mock.method(console, 'error', () => {})
  platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@example.com', 'x', 1)").run()
  const { id: admin } = platform.prepare("SELECT id FROM platform_admins WHERE email = 'root@example.com'").get() as { id: number }
  const [here, there] = [createPlatformToken(admin, Date.now() - 2000), createPlatformToken(admin, Date.now() - 1000)]
  g.__req.cookies[PLATFORM_COOKIE] = here
  platform.exec('PRAGMA query_only = ON')
  t.after(() => platform.exec('PRAGMA query_only = OFF'))
  assert.deepEqual(await platformApi.platformLogout(), { signedOut: false })
  assert.equal(g.__req.cookies[PLATFORM_COOKIE], here)
  assert.ok(tryPlatformContext(platform, there))
  platform.exec('PRAGMA query_only = OFF')
  assert.deepEqual(await platformApi.platformLogout(), { signedOut: true })
  assert.equal(g.__req.cookies[PLATFORM_COOKIE], undefined)
  assert.equal(tryPlatformContext(platform, here), null)
  assert.equal(tryPlatformContext(platform, there), null)
})
