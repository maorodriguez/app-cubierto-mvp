import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_CREDENTIALS, ERR_SUSPENDED, loginPlatform, loginTenant } from '../src/server/auth.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser, listUsers, setUserActive } from '../src/server/tenant-users.ts'
import { hashPassword } from '../src/server/password.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const mk = (name: string, email: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    return { id: r.tenant.id, db: tenantDb(platform, r.tenant.id)! }
  }
  const a = mk('Alfa', 'admin@alfa.co')
  const b = mk('Beta', 'admin@beta.co')
  platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', ?, 1)").run(hashPassword('rootroot'))
  return { platform, a, b }
}

test('the user of each restaurant logs into their own restaurant', () => {
  const s = setup()
  const a = loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' })
  const b = loginTenant(s.platform, { email: 'admin@beta.co', password: 'secreto123' })
  assert.deepEqual(a.ok && [a.tenantId, a.userId], [s.a.id, listUsers(s.a.db)[0].id])
  assert.deepEqual(b.ok && b.tenantId, s.b.id)
})

test('unknown email and wrong password respond the same', () => {
  const s = setup()
  assert.deepEqual(loginTenant(s.platform, { email: 'nadie@x.co', password: 'secreto123' }), { ok: false, error: ERR_CREDENTIALS })
  assert.deepEqual(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'otra-clave' }), { ok: false, error: ERR_CREDENTIALS })
  assert.deepEqual(loginTenant(s.platform, { email: '', password: '' }), { ok: false, error: ERR_CREDENTIALS })
})

test('an email with uppercase and spaces is recognized', () => {
  const s = setup()
  assert.equal(loginTenant(s.platform, { email: '  Admin@ALFA.co ', password: 'secreto123' }).ok, true)
})

test('deactivated user: cannot log in, with the same message; once reactivated they can', () => {
  const s = setup()
  const h = createUser(s.platform, s.a.id, s.a.db, { email: 'h@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  setUserActive(s.a.db, h.ok ? h.user.id : 0, false)
  assert.deepEqual(loginTenant(s.platform, { email: 'h@alfa.co', password: 'clave12345' }), { ok: false, error: ERR_CREDENTIALS })
  setUserActive(s.a.db, h.ok ? h.user.id : 0, true)
  assert.equal(loginTenant(s.platform, { email: 'h@alfa.co', password: 'clave12345' }).ok, true)
})

test('suspended restaurant: "Restaurante suspendido" only with correct credentials', () => {
  const s = setup()
  setTenantStatus(s.platform, s.a.id, TenantStatus.suspended)
  assert.deepEqual(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }), { ok: false, error: ERR_SUSPENDED })
  assert.deepEqual(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'mala-clave' }), { ok: false, error: ERR_CREDENTIALS }) // reveals nothing
  assert.equal(loginTenant(s.platform, { email: 'admin@beta.co', password: 'secreto123' }).ok, true) // the other one can still log in
  setTenantStatus(s.platform, s.a.id, TenantStatus.active)
  assert.equal(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }).ok, true)
})

test('an email in the index without a user in its database cannot log in', () => {
  const s = setup()
  s.platform.prepare("INSERT INTO user_emails (email, tenant_id) VALUES ('fantasma@alfa.co', ?)").run(s.a.id)
  assert.deepEqual(loginTenant(s.platform, { email: 'fantasma@alfa.co', password: 'secreto123' }), { ok: false, error: ERR_CREDENTIALS })
})

test('platform: the super-admin can log in and restaurant users cannot', () => {
  const s = setup()
  assert.equal(loginPlatform(s.platform, { email: 'Root@x.co', password: 'rootroot' }).ok, true)
  assert.deepEqual(loginPlatform(s.platform, { email: 'root@x.co', password: 'otra' }), { ok: false, error: ERR_CREDENTIALS })
  assert.deepEqual(loginPlatform(s.platform, { email: 'nadie@x.co', password: 'rootroot' }), { ok: false, error: ERR_CREDENTIALS })
  assert.deepEqual(loginPlatform(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }), { ok: false, error: ERR_CREDENTIALS }) // restaurant user
  assert.deepEqual(loginTenant(s.platform, { email: 'root@x.co', password: 'rootroot' }), { ok: false, error: ERR_CREDENTIALS }) // and the other way around
})
