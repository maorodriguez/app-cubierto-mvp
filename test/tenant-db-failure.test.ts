import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootPlatform } from '../src/server/boot.ts'
import { ERR_UNAUTHENTICATED, ERR_UNAVAILABLE, TenantUnavailableError, UNAVAILABLE, lookContext, meOrUnavailable, tenantContext, unavailableResponse } from '../src/server/context.ts'
import { streamAccess } from '../src/server/events.ts'
import { loginTenant } from '../src/server/auth.ts'
import { exportResponse } from '../src/server/export-http.ts'
import { createLoginThrottle, guardedLogin } from '../src/server/login-throttle.ts'
import { SESSION_COOKIE, createSessionToken } from '../src/server/session.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { closeTenantDb, createTenant, getTenant, openTenantDb } from '../src/server/tenants.ts'
import { listUsers } from '../src/server/tenant-users.ts'
import { errors as esErrors } from '../src/i18n/es/errors.ts'
import { errors as enErrors } from '../src/i18n/en/errors.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const JUNK = Buffer.from('this is not a sqlite database, it is a corrupt file '.repeat(200))

// Two restaurants with fake data; the second one's database file is then replaced by junk (a corrupt file), as after a bad disk or copy.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const mk = (name: string, email: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    return r.tenant
  }
  const good = mk('Alfa', 'a@alfa.co')
  const bad = mk('Beta', 'b@beta.co')
  const goodUserId = listUsers(openTenantDb(good.dbPath))[0].id
  const badUserId = listUsers(openTenantDb(bad.dbPath))[0].id
  closeTenantDb(bad.dbPath)
  for (const suffix of ['-wal', '-shm']) rmSync(bad.dbPath + suffix, { force: true })
  writeFileSync(bad.dbPath, JUNK)
  return { dir, platform, good, bad, goodUserId, badUserId }
}

test('boot: one restaurant whose database cannot be migrated does not stop the server, and its file is left untouched', () => {
  const s = setup()
  const logged: string[] = []
  const spies = (['error', 'warn', 'log'] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void logged.push(a.map(String).join(' '))))
  try {
    const r = bootPlatform(s.platform, { NODE_ENV: 'test', DATABASE_PATH: join(s.dir, 'none.db') } as unknown as NodeJS.ProcessEnv)
    assert.equal(r.migrated, 1) // the healthy restaurant
  } finally {
    spies.forEach((m) => m.mock.restore())
  }
  assert.ok(logged.some((l) => l.includes(s.bad.slug) && /not a database/i.test(l)), `the failing restaurant is logged with its slug and the error:\n${logged.join('\n')}`)
  assert.ok(readFileSync(s.bad.dbPath).equals(JUNK)) // never repaired or rewritten
  assert.ok(!existsSync(s.bad.dbPath + '-wal'))
  // Its staff are still known to the platform: the email index entry must not be reconciled away just because its database did not open.
  assert.ok(s.platform.prepare('SELECT 1 FROM user_emails WHERE email = ?').get('b@beta.co'))
  assert.equal(getTenant(s.platform, s.bad.id)?.deletedAt, null)
})

test('request: staff of a restaurant whose database cannot be opened get an "unavailable" error, not "not authenticated"; other restaurants are unaffected', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.equal(tenantContext(s.platform, createSessionToken(s.goodUserId, s.good.id)).tenantId, s.good.id)
    assert.throws(
      () => tenantContext(s.platform, createSessionToken(s.badUserId, s.bad.id)),
      (e: Error) => e.message !== ERR_UNAUTHENTICATED && !/not a database/i.test(e.message),
    )
  } finally {
    errors.mock.restore()
  }
})

test('sign-in: a restaurant whose database opens but cannot be read is "unavailable" too, with one log line', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    openTenantDb(s.good.dbPath).exec('ALTER TABLE users RENAME TO users_gone')
    assert.deepEqual(loginTenant(s.platform, { email: 'a@alfa.co', password: 'secreto123' }), { ok: false, error: ERR_UNAVAILABLE })
    assert.equal(errors.mock.calls.length, 1)
    assert.match(String(errors.mock.calls[0].arguments[0]), /restaurant alfa: no such table: users/)
  } finally {
    errors.mock.restore()
    closeTenantDb(s.good.dbPath)
  }
})

test('request: sign-in, exports and the thrown error all say "unavailable" for the broken restaurant, and sign-in is not counted as a failed attempt', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(loginTenant(s.platform, { email: 'b@beta.co', password: 'secreto123' }), { ok: false, error: ERR_UNAVAILABLE })
    assert.deepEqual(loginTenant(s.platform, { email: 'a@alfa.co', password: 'secreto123' }), { ok: true, userId: s.goodUserId, tenantId: s.good.id })
    const res = exportResponse(s.platform, new Request('http://x/api/export/customers', { headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(s.badUserId, s.bad.id)}` } }), 'exportCustomers')
    assert.equal(res.status, 503)
    assert.equal(exportResponse(s.platform, new Request('http://x/api/export/metrics', { headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(s.badUserId, s.bad.id)}` } }), 'exportMetrics').status, 503)
    assert.throws(() => tenantContext(s.platform, createSessionToken(s.badUserId, s.bad.id)), TenantUnavailableError)
    const throttle = createLoginThrottle()
    const g = guardedLogin(throttle, { email: 'b@beta.co', password: 'x' }, 'ip', () => ({ ok: false as const, error: ERR_UNAVAILABLE }))
    assert.ok(!g.blocked)
    assert.equal(throttle.retryAfter('b@beta.co', 'ip'), 0) // never locked by an outage
    for (let i = 0; i < 20; i++) guardedLogin(throttle, { email: 'b@beta.co', password: 'x' }, 'ip', () => ({ ok: false as const, error: ERR_UNAVAILABLE }))
    assert.equal(throttle.retryAfter('b@beta.co', 'ip'), 0)
  } finally {
    errors.mock.restore()
  }
})

test('boot: a failure of the platform database still stops the start', () => {
  const platform = openPlatform(':memory:')
  platform.close()
  assert.throws(() => bootPlatform(platform, { NODE_ENV: 'test' } as unknown as NodeJS.ProcessEnv))
})

test('page path: getMe answers a marker (not a crash, not "signed out") for the broken restaurant; the look and language fall back to signed-out', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    const bad = createSessionToken(s.badUserId, s.bad.id)
    assert.equal(meOrUnavailable(s.platform, bad), UNAVAILABLE)
    assert.equal((meOrUnavailable(s.platform, createSessionToken(s.goodUserId, s.good.id)) as { email: string }).email, 'a@alfa.co')
    assert.equal(meOrUnavailable(s.platform, undefined), null)
    assert.equal(lookContext(s.platform, bad), null)
    assert.equal(lookContext(s.platform, createSessionToken(s.goodUserId, s.good.id))?.tenantId, s.good.id)
    s.platform.close() // anything that is not "its restaurant is unavailable" is not absorbed
    assert.throws(() => lookContext(s.platform, bad), (e: Error) => !(e instanceof TenantUnavailableError))
    assert.throws(() => meOrUnavailable(s.platform, bad), (e: Error) => !(e instanceof TenantUnavailableError))
  } finally {
    errors.mock.restore()
  }
})

test('/api/events: 503 with the unavailable message for the broken restaurant, 401 signed out, the context for a healthy one', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    const res = streamAccess(s.platform, createSessionToken(s.badUserId, s.bad.id))
    assert.ok(res instanceof Response)
    assert.equal(res.status, 503)
    assert.equal((streamAccess(s.platform, undefined) as Response).status, 401)
    assert.equal((streamAccess(s.platform, createSessionToken(s.goodUserId, s.good.id)) as { tenantId: number }).tenantId, s.good.id)
    assert.equal(unavailableResponse(new Error('boom')), null) // only that error is mapped
    assert.equal(unavailableResponse(new TenantUnavailableError())?.status, 503)
  } finally {
    errors.mock.restore()
  }
})

test('boot: a migration that clashes with an existing object skips that restaurant and leaves its database as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const mk = (name: string, email: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    return r.tenant
  }
  mk('Alfa', 'a@alfa.co')
  const clash = mk('Beta', 'b@beta.co')
  closeTenantDb(clash.dbPath)
  // Beta looks like it never ran 022 although its column already exists, as after a hand-made change: 022 (ADD COLUMN deleted_at) now clashes.
  const raw = new DatabaseSync(clash.dbPath)
  raw.exec("DELETE FROM schema_migrations WHERE name = '022_user_soft_delete.sql'")
  raw.close()
  const logged: string[] = []
  const spies = (['error', 'warn', 'log'] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void logged.push(a.map(String).join(' '))))
  try {
    assert.equal(bootPlatform(platform, { NODE_ENV: 'test', DATABASE_PATH: join(dir, 'none.db') } as unknown as NodeJS.ProcessEnv).migrated, 1)
  } finally {
    spies.forEach((m) => m.mock.restore())
  }
  assert.ok(logged.some((l) => l.includes(clash.slug) && l.includes('022_user_soft_delete.sql') && /duplicate column/i.test(l)), logged.join('\n'))
  const after = new DatabaseSync(clash.dbPath)
  assert.equal(after.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE name = '022_user_soft_delete.sql'").get()?.n, 0) // nothing was recorded or repaired
  assert.equal(after.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'b@beta.co'").get()?.n, 1)
  after.close()
  assert.ok(platform.prepare('SELECT 1 FROM user_emails WHERE email = ?').get('b@beta.co'))
})

test('sign-in: a broken restaurant answers "unavailable" before the password is checked (wrong password too); unknown emails and a deleted restaurant stay "invalid credentials"', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(loginTenant(s.platform, { email: 'b@beta.co', password: 'wrong-password' }), { ok: false, error: ERR_UNAVAILABLE }) // documented in docs/auth.md
    const unknown = loginTenant(s.platform, { email: 'nobody@beta.co', password: 'secreto123' })
    assert.ok(!unknown.ok && unknown.error !== ERR_UNAVAILABLE)
    s.platform.prepare('UPDATE tenants SET deleted_at = 1 WHERE id = ?').run(s.bad.id)
    const deleted = loginTenant(s.platform, { email: 'b@beta.co', password: 'secreto123' })
    assert.ok(!deleted.ok && deleted.error !== ERR_UNAVAILABLE) // a deleted restaurant's database is not even opened
  } finally {
    errors.mock.restore()
  }
})

test('every caller that must not crash on a broken restaurant goes through the absorbing helpers (a throw inside the 25 s ping or a language lookup would take the request down)', () => {
  const read = (f: string) => readFileSync(f, 'utf8')
  const events = read('src/routes/api/events.ts')
  assert.match(events, /streamStillValid\(ctx\.db, lookContext\(/) // the ping re-check
  assert.doesNotMatch(events, /tryTenantContext/)
  const api = read('src/server/api.ts')
  assert.match(api, /getMe = createServerFn[^\n]*meOrUnavailable\(/)
  assert.equal((api.match(/tenant: lookContext\(/g) ?? []).length, 2) // getLocale and getAppearance
  assert.doesNotMatch(api, /tenant: tryTenantContext\(/)
  assert.doesNotMatch(api, /\btryTenantContext\(/) // login's look-up after the cookie is set too: a broken database there must not fail a sign-in that already succeeded
  assert.match(api, /const me = lookContext\(platformDb\(\), token\)/)
  const notify = read('src/routes/api/dev/notify.ts')
  assert.match(notify, /unavailableResponse\(err\)/) // dev route: 503 instead of an unhandled throw
})

test('the signed-in layout turns the unavailable marker into the "temporarily unavailable" screen, in both languages', () => {
  const layout = readFileSync('src/routes/_app.tsx', 'utf8')
  assert.match(layout, /if \('unavailable' in user\) throw new Error\(UNAVAILABLE_ERROR\)/)
  assert.ok(layout.indexOf("'unavailable' in user") < layout.indexOf('return { user }')) // before the user is handed to the pages
  assert.doesNotMatch(layout, /errorComponent/) // the router's shared screen answers for it
  const screen = readFileSync('src/components/load-error.tsx', 'utf8')
  assert.match(screen, /role="alert"/)
  assert.match(screen, /message === UNAVAILABLE_ERROR/)
  assert.match(screen, /say\(down \? 'error\.tenant\.unavailable'/)
  assert.match(esErrors['error.tenant.unavailable'], /no disponible/i)
  assert.match(enErrors['error.tenant.unavailable'], /unavailable/i)
})

test('startup checks TRUST_PROXY before it touches any database', () => {
  const plugin = readFileSync('server/plugins/startup.ts', 'utf8')
  assert.match(plugin, /\btrustProxy\(\)/)
  assert.ok(plugin.indexOf('trustProxy()') < plugin.indexOf('bootPlatform(platformDb())'))
  assert.doesNotMatch(plugin, /proxyWarning/) // the warn-only check is gone
})

test('.env.example leaves DATABASE_PATH to the Docker image: the line is commented out, and TRUST_PROXY is there to be chosen', () => {
  const lines = readFileSync('.env.example', 'utf8').split('\n')
  assert.ok(!lines.some((l) => /^DATABASE_PATH=/.test(l)), 'an active DATABASE_PATH in --env-file would override the image and put the databases outside /data')
  assert.ok(lines.some((l) => /^# DATABASE_PATH=/.test(l)))
  assert.ok(lines.some((l) => /^TRUST_PROXY=$/.test(l)))
})
