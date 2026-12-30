import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_UNAUTHENTICATED, platformContext, tenantContext, tryPlatformContext, tryTenantContext } from '../src/server/context.ts'
import { createPlatformToken, createSessionToken } from '../src/server/session.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser, listUsers, setUserActive } from '../src/server/tenant-users.ts'
import { hashPassword } from '../src/server/password.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const mk = (name: string, email: string, timezone?: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123', timezone }, cfg)
    assert.ok(r.ok)
    const db = tenantDb(platform, r.tenant.id)!
    return { id: r.tenant.id, db, userId: listUsers(db)[0].id }
  }
  return { platform, a: mk('Alfa', 'a@alfa.co'), b: mk('Beta', 'b@beta.co', 'America/Mexico_City') }
}
type S = ReturnType<typeof setup>
const token = (t: S['a']) => createSessionToken(t.userId, t.id)

test('the context brings the database, the user, the role, the restaurant and its time zone', () => {
  const s = setup()
  const ctx = tenantContext(s.platform, token(s.a))
  assert.equal(ctx.db, s.a.db)
  assert.deepEqual([ctx.userId, ctx.tenantId, ctx.tz, ctx.role, ctx.email, ctx.tenantName], [s.a.userId, s.a.id, 'America/Bogota', 'admin', 'a@alfa.co', 'Alfa'])
  const other = tenantContext(s.platform, token(s.b))
  assert.equal(other.db, s.b.db)
  assert.notEqual(other.db, ctx.db)
  assert.equal(other.tz, 'America/Mexico_City') // each restaurant, its own time zone
})

test('a token does not open another restaurant: the user must exist in the database of the token\'s restaurant', () => {
  const s = setup()
  const h = createUser(s.platform, s.b.id, s.b.db, { email: 'h@beta.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  // B's user with B's user id but signed for A: A does not have that id (or it is another user)
  const ctx = tryTenantContext(s.platform, createSessionToken(h.ok ? h.user.id : 0, s.a.id))
  assert.ok(ctx === null || ctx.email === 'a@alfa.co') // never B's user inside A
  assert.equal(tryTenantContext(s.platform, createSessionToken(h.ok ? h.user.id : 0, 999)), null) // nonexistent restaurant
})

test('no token, invalid token, platform token or nonexistent user are rejected', () => {
  const s = setup()
  for (const t of [undefined, '', 'basura', createPlatformToken(1), createSessionToken(999, s.a.id)]) {
    assert.equal(tryTenantContext(s.platform, t), null)
    assert.throws(() => tenantContext(s.platform, t), new RegExp(ERR_UNAUTHENTICATED))
  }
  assert.equal(tryTenantContext(s.platform, createSessionToken(s.a.userId, s.a.id, 0), Date.now()), null) // expired
})

test('suspended restaurant: rejected and valid again on reactivation', () => {
  const s = setup()
  assert.ok(tryTenantContext(s.platform, token(s.a)))
  setTenantStatus(s.platform, s.a.id, TenantStatus.suspended)
  assert.equal(tryTenantContext(s.platform, token(s.a)), null)
  assert.ok(tryTenantContext(s.platform, token(s.b))) // the other one is not affected
  setTenantStatus(s.platform, s.a.id, TenantStatus.active)
  assert.ok(tryTenantContext(s.platform, token(s.a)))
})

test('deactivated user: their open session is rejected and stays rejected after reactivation', () => {
  const s = setup()
  const h = createUser(s.platform, s.a.id, s.a.db, { email: 'h@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  const t = createSessionToken(h.ok ? h.user.id : 0, s.a.id, Date.now() - 1) // signed in before the deactivation, not in the same millisecond
  assert.ok(tryTenantContext(s.platform, t))
  setUserActive(s.a.db, h.ok ? h.user.id : 0, false)
  assert.equal(tryTenantContext(s.platform, t), null)
  setUserActive(s.a.db, h.ok ? h.user.id : 0, true)
  assert.equal(tryTenantContext(s.platform, t), null) // a new sign-in is needed (test/audit-hardening.test.ts)
})

test('platform context: only with an existing super-administrator', () => {
  const s = setup()
  s.platform.prepare("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'root@x.co', ?, 1)").run(hashPassword('rootroot'))
  assert.deepEqual(platformContext(s.platform, createPlatformToken(1)), { adminId: 1, email: 'root@x.co', locale: 'es', theme: 'classic', mode: 'system' })
  assert.equal(tryPlatformContext(s.platform, createPlatformToken(2)), null) // nonexistent
  assert.equal(tryPlatformContext(s.platform, token(s.a)), null) // restaurant session
  assert.throws(() => platformContext(s.platform, undefined), new RegExp(ERR_UNAUTHENTICATED))
  assert.equal(tryTenantContext(s.platform, createPlatformToken(1)), null) // and the other way around
})
