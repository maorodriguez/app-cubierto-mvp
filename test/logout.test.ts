import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { endPlatformSessions, endTenantSessions, meOrUnavailable, signOutAnswer, tryPlatformContext, tryTenantContext } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createPlatformToken, createSessionToken } from '../src/server/session.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const T = Date.now()

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const r = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(r.ok)
  const u = createUser(platform, r.tenant.id, tenantDb(platform, r.tenant.id)!, { email: 'host@alfa.co', password: 'secreto123', role: 'host' })
  assert.ok(u.ok)
  return { dir, platform, tenantId: r.tenant.id, userId: u.user.id, adminId: 1 }
}

test('getMe tells accounts apart even when two restaurants number their users alike', () => {
  const s = setup()
  const me = meOrUnavailable(s.platform, createSessionToken(s.userId, s.tenantId, T), T + 1) as { account: string }
  assert.equal(me.account, `${s.tenantId}:${s.userId}`)
})

test('logout ends the session on the server: the same cookie, and the ones of other devices, stop working', () => {
  const s = setup()
  const tablet = createSessionToken(s.userId, s.tenantId, T)
  const other = createSessionToken(s.userId, s.tenantId, T + 1)
  const colleague = createSessionToken(s.adminId, s.tenantId, T)
  endTenantSessions(s.platform, tablet, T + 10)
  assert.equal(tryTenantContext(s.platform, tablet, T + 11), null)
  assert.equal(tryTenantContext(s.platform, other, T + 11), null)
  assert.ok(tryTenantContext(s.platform, colleague, T + 11), 'other users keep their sessions')
  assert.ok(tryTenantContext(s.platform, createSessionToken(s.userId, s.tenantId, T + 20), T + 21), 'signing in again works')
})

test('a revoked cookie replayed to logout does not sign out the new session, and no cookie is not an error', () => {
  const s = setup()
  const old = createSessionToken(s.userId, s.tenantId, T)
  endTenantSessions(s.platform, old, T + 10)
  const fresh = createSessionToken(s.userId, s.tenantId, T + 20)
  endTenantSessions(s.platform, old, T + 30)
  assert.ok(tryTenantContext(s.platform, fresh, T + 31))
  endTenantSessions(s.platform, undefined, T)
  endTenantSessions(s.platform, 'garbage.token', T)
})

test('logout while the restaurant is suspended still ends the session for after the reactivation', () => {
  const s = setup()
  const token = createSessionToken(s.userId, s.tenantId, T)
  setTenantStatus(s.platform, s.tenantId, TenantStatus.suspended, T + 1)
  endTenantSessions(s.platform, token, T + 10)
  setTenantStatus(s.platform, s.tenantId, TenantStatus.active, T + 11)
  assert.equal(tryTenantContext(s.platform, token, T + 12), null)
})

test('platform logout ends the administrator session on the server', () => {
  const s = setup()
  s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run()
  const id = (s.platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const token = createPlatformToken(id, T)
  assert.ok(tryPlatformContext(s.platform, token, T + 1))
  endPlatformSessions(s.platform, token, T + 10)
  assert.equal(tryPlatformContext(s.platform, token, T + 11), null)
  assert.ok(tryPlatformContext(s.platform, createPlatformToken(id, T + 20), T + 21))
})

test('a revoked or missing administrator cookie sent to platform logout signs nobody out', () => {
  const s = setup()
  s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run()
  const id = (s.platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const old = createPlatformToken(id, T)
  endPlatformSessions(s.platform, old, T + 10)
  const fresh = createPlatformToken(id, T + 20)
  endPlatformSessions(s.platform, old, T + 30)
  endPlatformSessions(s.platform, undefined, T + 30)
  endPlatformSessions(s.platform, createSessionToken(id, s.tenantId, T + 20), T + 30) // a restaurant cookie is not an administrator one
  assert.ok(tryPlatformContext(s.platform, fresh, T + 31))
})

test('an expired cookie sent to logout signs nobody out', () => {
  const s = setup()
  const old = createSessionToken(s.userId, s.tenantId, T)
  const later = T + 13 * 3600 * 1000 // sessions last 12 hours
  const fresh = createSessionToken(s.userId, s.tenantId, later)
  endTenantSessions(s.platform, old, later + 1)
  assert.ok(tryTenantContext(s.platform, fresh, later + 2))
})

test('logout with a restaurant database that cannot be opened still signs this device out, and logs it', (t) => {
  const s = setup()
  const broken = join(s.dir, 'broken.db')
  writeFileSync(broken, 'not a database, '.repeat(100))
  s.platform.prepare('UPDATE tenants SET db_path = ? WHERE id = ?').run(broken, s.tenantId)
  const log = t.mock.method(console, 'error', () => {})
  assert.equal(endTenantSessions(s.platform, createSessionToken(s.userId, s.tenantId, T), T + 10), true)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not end the sessions of a user of restaurant alfa/)
})

test('platform logout that cannot write says so: nothing is confirmed and it is logged', (t) => {
  const s = setup()
  s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run()
  const id = (s.platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const token = createPlatformToken(id, T)
  s.platform.exec('PRAGMA query_only = ON')
  const log = t.mock.method(console, 'error', () => {})
  assert.equal(endPlatformSessions(s.platform, token, T + 10), false)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not end the sessions of a platform administrator/)
  s.platform.exec('PRAGMA query_only = OFF')
  assert.equal(endPlatformSessions(s.platform, token, T + 20), true, 'the retry records it')
  assert.equal(tryPlatformContext(s.platform, token, T + 21), null)
})

test('restaurant logout that cannot write says so: nothing is confirmed and it is logged', (t) => {
  const s = setup()
  const token = createSessionToken(s.userId, s.tenantId, T)
  const db = tenantDb(s.platform, s.tenantId)!
  db.exec('PRAGMA query_only = ON')
  const log = t.mock.method(console, 'error', () => {})
  assert.equal(endTenantSessions(s.platform, token, T + 10), false)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not end the sessions of a user of restaurant alfa/)
  db.exec('PRAGMA query_only = OFF')
  assert.ok(tryTenantContext(s.platform, token, T + 11), 'the session is still open')
  assert.equal(endTenantSessions(s.platform, token, T + 20), true, 'the retry records it')
  assert.equal(tryTenantContext(s.platform, token, T + 21), null)
})

test('a sign-out that was not recorded keeps the cookie, so that pressing again can record it', () => {
  const dropped = [true, false].map((recorded) => {
    let calls = 0
    assert.deepEqual(signOutAnswer(recorded, () => calls++), { signedOut: recorded })
    return calls
  })
  assert.deepEqual(dropped, [1, 0])
})
