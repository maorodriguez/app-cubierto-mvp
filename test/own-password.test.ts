import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { es, esFields, tenantDb } from './helpers.ts'
import { ERR_UNAUTHENTICATED, ERR_UNAVAILABLE, lookContext, tryTenantContext } from '../src/server/context.ts'
import { streamStillValid } from '../src/server/events.ts'
import { changeOwnPassword } from '../src/server/own-password.ts'
import { readUserAgent } from '../src/lib/user-agent.ts'
import { tenantThrottle } from '../src/server/login-throttle.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken, readSessionToken, SESSION_COOKIE, sessionCookieOptions } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, setUserActive } from '../src/server/tenant-users.ts'

// The real handlers of src/server/api.ts, with the request and its cookies faked, as in sessions-api.test.ts.
type Request = { cookies: Record<string, string>; headers: Record<string, string>; ip: string | undefined; options?: unknown }
const g = globalThis as unknown as { __platform?: unknown; __req: Request }

const fake = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tanstack/react-start') {
      return fake('export const createServerFn = () => { let schema; const b = { validator: (s) => { schema = s; return b }, handler: (f) => async (o) => f({ data: schema ? schema.parse(o?.data) : o?.data }) }; return b }')
    }
    if (spec === '@tanstack/react-start/server') {
      return fake(`const r = () => globalThis.__req
        export const getRequest = () => undefined
        export const getCookie = (name) => r().cookies[name]
        export const setCookie = (name, value, options) => { r().cookies[name] = value; r().options = options }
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

process.env.SESSION_SECRET = 'a'.repeat(32)
process.env.TRUST_PROXY = '0'
const OLD = 'secreto123'
const NEW = 'otra-clave-456'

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
  const t = createTenant(platform, { name: 'Alfa', adminEmail: `admin${n}@example.com`, adminPassword: OLD }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(t.ok)
  tenantId = t.tenant.id
  db = tenantDb(platform, tenantId)!
  assert.ok(createUser(platform, tenantId, db, { email: `host${n}@example.com`, password: OLD, role: 'host' }).ok)
  device()
})

// A new browser; returns it, so a test can switch back with `use`.
function device(ip = `198.51.100.${n}`, cookie?: string): Request {
  return (g.__req = { cookies: cookie ? { [SESSION_COOKIE]: cookie } : {}, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Firefox/128.0' }, ip })
}
const use = (request: Request) => void (g.__req = request)
const email = (who: 'admin' | 'host') => `${who}${n}@example.com`
const signIn = (who: 'admin' | 'host', password = OLD) => api.login({ data: { email: email(who), password } })
const change = (currentPassword = OLD, newPassword = NEW, more: object = {}) => api.changePassword({ data: { currentPassword, newPassword, ...more } })
const token = () => g.__req.cookies[SESSION_COOKIE]
const valid = (cookie: string) => tryTenantContext(platform, cookie) !== null
const locked = (r: unknown) => r instanceof Response && r.status === 429 && Number(r.headers.get('Retry-After')) > 0
const users = () => db.prepare('SELECT email, password_hash, sessions_valid_after FROM users ORDER BY id').all().map((r) => ({ ...r }))

for (const who of ['host', 'admin'] as const) {
  test(`${who} changes their own password: the old one stops signing in and the new one works`, async () => {
    await signIn(who)
    assert.deepEqual(await change(), { ok: true })
    device()
    assert.equal((await signIn(who)).ok, false)
    assert.equal((await signIn(who, NEW)).ok, true)
  })
}

test('current password is required: without it or with a wrong one nothing changes and no cookie is set', async () => {
  await signIn('host')
  const cookie = token()
  const before = users()
  const empty = await change('')
  assert.deepEqual(esFields(empty.fields), { currentPassword: 'Escribe la contraseña' })
  const wrong = await change('not-my-password')
  assert.deepEqual(esFields(wrong.fields), { currentPassword: 'La contraseña actual no es correcta' })
  assert.doesNotMatch(JSON.stringify([empty, wrong]), /not-my-password|secreto123|otra-clave/)
  assert.deepEqual(users(), before)
  assert.equal(token(), cookie)
})

test('the user comes from the session: an id or an email in the request has no effect', async () => {
  await signIn('host')
  assert.deepEqual(await change(OLD, NEW, { userId: 1, id: 1, email: email('admin') }), { ok: true })
  device()
  assert.equal((await signIn('admin')).ok, true)
})

test('no session, a closed session or a deactivated user: not authenticated, and nothing is counted', async () => {
  await signIn('host')
  const closed = token()
  db.prepare('UPDATE sessions SET closed_at = 1').run()
  for (const cookie of [undefined, closed]) {
    device(undefined, cookie)
    for (let i = 0; i < 6; i++) await assert.rejects(change('wrong-password'), new RegExp(ERR_UNAUTHENTICATED))
  }
  device()
  await signIn('host')
  setUserActive(db, 2, false)
  await assert.rejects(change(), new RegExp(ERR_UNAUTHENTICATED))
  assert.equal(tenantThrottle.retryAfter(email('host'), g.__req.ip!), 0)
})

test('an invalid form answers its field, is not counted and wins over a wrong current password', async () => {
  await signIn('host')
  const cases = [
    ['wrong-password', '', { newPassword: 'Escribe la contraseña' }],
    ['wrong-password', 'short', { newPassword: 'Mínimo 8 caracteres' }],
    ['wrong-password', 'x'.repeat(501), { newPassword: 'Máximo 500 caracteres' }],
    ['', NEW, { currentPassword: 'Escribe la contraseña' }],
    ['x'.repeat(501), NEW, { currentPassword: 'Máximo 500 caracteres' }],
    ['', '', { currentPassword: 'Escribe la contraseña', newPassword: 'Escribe la contraseña' }],
  ] as const
  for (const [current, next, fields] of cases) assert.deepEqual(esFields((await change(current, next)).fields), fields)
  // Four failures are still allowed: none of the refused forms was counted.
  for (let i = 0; i < 4; i++) assert.equal((await change('wrong-password')).ok, false)
  assert.deepEqual(await change(), { ok: true })
})

test('shared throttle: five wrong current passwords lock the change and the sign-in from that address only', async () => {
  await signIn('host')
  const tablet = g.__req
  for (let i = 0; i < 5; i++) assert.equal((await change('wrong-password')).ok, false)
  const before = users()
  await assert.rejects(change(), locked)
  assert.deepEqual(esFields((await change(OLD, 'short')).fields), { newPassword: 'Mínimo 8 caracteres' }) // the form is checked first
  assert.deepEqual(users(), before)
  await assert.doesNotReject(api.getPlan()) // still signed in and working
  device()
  await assert.rejects(signIn('host'), locked)
  device('203.0.113.50')
  assert.equal((await signIn('host')).ok, true)
  // A change made from another address clears the lock of the first one.
  assert.deepEqual(await change(), { ok: true })
  assert.equal(tenantThrottle.retryAfter(email('host'), tablet.ip!), 0)
})

test('shared throttle: failures on the sign-in page and in the dialog add up', async () => {
  await signIn('host')
  const tablet = g.__req
  device()
  for (let i = 0; i < 3; i++) await signIn('host', 'wrong-password')
  use(tablet)
  for (let i = 0; i < 2; i++) await change('wrong-password')
  await assert.rejects(change(), locked)
})

test('other sessions end, this device is kept with one new session, other users are not touched', async () => {
  await signIn('host')
  const desk = g.__req
  const deskOld = token()
  const phone = device('203.0.113.7')
  await signIn('host')
  const phoneOld = token()
  device('203.0.113.8')
  await signIn('admin')
  const boss = g.__req
  use(desk)
  assert.deepEqual(await change(), { ok: true })

  assert.notEqual(token(), deskOld)
  assert.deepEqual([valid(deskOld), valid(phoneOld), valid(token()), valid(boss.cookies[SESSION_COOKIE])], [false, false, true, true])
  // The open live channel of an old cookie is closed at its next check.
  assert.deepEqual([deskOld, phoneOld, token()].map((c) => streamStillValid(db, lookContext(platform, c))), [false, false, true])
  await assert.doesNotReject(api.getPlan())
  use(phone)
  await assert.rejects(api.getPlan(), new RegExp(ERR_UNAUTHENTICATED))
  use(boss)
  const mine = (await api.listSessions()).items.filter((i: any) => i.email === email('host'))
  assert.deepEqual(mine.map((i: any) => i.id), [readSessionToken(desk.cookies[SESSION_COOKIE])!.sessionId])

  // "Salir" on a device signed out this way does not end the new session.
  use(phone)
  await api.logout()
  assert.ok(valid(desk.cookies[SESSION_COOKIE]))
})

test('the new session cookie has the options of a sign-in, and its row says which device it is', async () => {
  await signIn('host')
  g.__req.options = undefined
  await change()
  assert.deepEqual(g.__req.options, sessionCookieOptions())
  const row = db.prepare('SELECT os, browser, ip FROM sessions WHERE id = ?').get(readSessionToken(token())!.sessionId!)
  assert.deepEqual({ ...row }, { ...readUserAgent(g.__req.headers['user-agent']), ip: g.__req.ip })
})

test('one time for the password, the new session and the links: the new session is never older than the change', async () => {
  pendingLink()
  await signIn('host')
  const now = Date.now() + 60_000
  const res = changeOwnPassword(platform, tryTenantContext(platform, token())!, { currentPassword: OLD, newPassword: NEW }, { userAgent: undefined, ip: g.__req.ip! }, token(), now)
  assert.ok(res.ok)
  const stamps = [
    db.prepare('SELECT sessions_valid_after AS at FROM users WHERE id = 2').get(),
    db.prepare('SELECT opened_at AS at FROM sessions WHERE id = ?').get(readSessionToken(res.token, now)!.sessionId!),
    platform.prepare('SELECT used_at AS at FROM password_resets').get(),
  ]
  assert.deepEqual(stamps.map((r) => r!.at), [now, now, now])
})

test('behind a trusted proxy the failures count against the forwarded address, not the proxy', async (t) => {
  process.env.TRUST_PROXY = '1'
  t.after(() => void (process.env.TRUST_PROXY = '0'))
  await signIn('host')
  g.__req.headers['x-forwarded-for'] = `192.0.2.${n}`
  for (let i = 0; i < 5; i++) await change('wrong-password')
  await assert.rejects(change(), locked)
  assert.ok(tenantThrottle.retryAfter(email('host'), `192.0.2.${n}`) > 0)
  assert.equal(tenantThrottle.retryAfter(email('host'), g.__req.ip!), 0)
})

test('this device appears as current, and a cookie from before stored sessions gets a stored one', async () => {
  device(undefined, createSessionToken(1, tenantId))
  assert.deepEqual(await change(), { ok: true })
  assert.ok(readSessionToken(token())!.sessionId)
  const list = await api.listSessions()
  assert.deepEqual(list.items.map((i: any) => [i.email, i.current]), [[email('admin'), true]])
})

test('all or nothing: if the session cannot be stored, or the password cannot be written, everything keeps working', async (t) => {
  t.mock.method(console, 'error', () => {})
  await signIn('host')
  const desk = g.__req
  const cookie = token()
  device('203.0.113.7')
  await signIn('host')
  const other = token()
  use(desk)
  const before = users()
  const unchanged = () => {
    assert.deepEqual(users(), before)
    assert.deepEqual([token(), valid(cookie), valid(other)], [cookie, true, true])
  }
  db.exec("CREATE TRIGGER no_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  assert.deepEqual(await change(), { ok: false, error: ERR_UNAVAILABLE })
  unchanged()
  db.exec('DROP TRIGGER no_insert')
  db.exec("CREATE TRIGGER no_update BEFORE UPDATE OF password_hash ON users BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  await assert.rejects(change(), /disk full/)
  unchanged()
})

const pendingLink = () => platform.prepare('INSERT INTO password_resets (token_hash, email, tenant_id, user_id, created_at, expires_at) VALUES (?, ?, ?, 2, ?, ?)').run(`hash${n}`, email('host'), tenantId, Date.now(), Date.now() + 3_600_000)
const linkUsed = () => (platform.prepare('SELECT used_at FROM password_resets').get() as { used_at: number | null }).used_at !== null

test('recovery links are used up by the change, and not by a refused one', async () => {
  pendingLink()
  await signIn('host')
  await change('wrong-password')
  assert.equal(linkUsed(), false)
  await change()
  assert.equal(linkUsed(), true)
})

test('only the links of this user in this restaurant are used up', async () => {
  const other = createTenant(platform, { name: 'Beta', adminEmail: `beta${n}@example.com`, adminPassword: OLD }, { tenantsDir: join(roots.at(-1)!, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(other.ok)
  const link = platform.prepare('INSERT INTO password_resets (token_hash, email, tenant_id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
  for (const [hash, tenant, user] of [['mine', tenantId, 2], ['colleague', tenantId, 1], ['elsewhere', other.tenant.id, 2]] as const) link.run(hash, `${hash}@example.com`, tenant, user, Date.now(), Date.now() + 3_600_000)
  await signIn('host')
  await change()
  assert.deepEqual(platform.prepare('SELECT token_hash FROM password_resets WHERE used_at IS NOT NULL').all().map((r) => r.token_hash), ['mine'])
})

test('a failure using up the links is logged, without any password, and the change is still done', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  pendingLink()
  platform.exec("CREATE TRIGGER keep_link BEFORE UPDATE ON password_resets BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  await signIn('host')
  const cookie = token()
  assert.deepEqual(await change(), { ok: true })
  assert.notEqual(token(), cookie)
  assert.ok(valid(token()))
  assert.equal(log.mock.callCount(), 1)
  assert.doesNotMatch(String(log.mock.calls[0].arguments[0]), /secreto123|otra-clave|[0-9a-f]{32}/)
})

test('a change that is rolled back leaves the sign-in lock of another address in place', async (t) => {
  t.mock.method(console, 'error', () => {})
  await signIn('host')
  const desk = g.__req
  const tablet = device('203.0.113.60')
  for (let i = 0; i < 5; i++) await signIn('host', 'wrong-password')
  use(desk)
  db.exec("CREATE TRIGGER no_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  assert.equal((await change()).ok, false)
  assert.ok(tenantThrottle.retryAfter(email('host'), tablet.ip!) > 0, 'the lock was cleared by a change that did not happen')
  db.exec('DROP TRIGGER no_sessions')
  assert.deepEqual(await change(), { ok: true })
  assert.equal(tenantThrottle.retryAfter(email('host'), tablet.ip!), 0)
})
