import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken, readPlatformToken } from '../src/server/session.ts'
import { hashPassword } from '../src/server/password.ts'
import * as ops from '../src/server/platform-ops.ts'
import { listUsers } from '../src/server/tenant-users.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { es, tenantDb } from './helpers.ts'

const esErr = <T extends { ok: boolean }>(r: T) => (r.ok ? r : { ...r, error: es((r as unknown as { error: never }).error) })

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', ?, 1)").run(hashPassword('rootroot'))
  const login = ops.platformLoginOp(platform, { email: 'root@x.co', password: 'rootroot' })
  assert.ok(login.ok)
  const token = login.ok ? login.token : ''
  const created = ops.tenantCreateOp(platform, token, { name: 'Alfa', adminEmail: 'a@alfa.co', adminPassword: 'secreto123' }, cfg)
  assert.ok(created.ok)
  const tenantId = created.ok ? created.tenant.id : 0
  const adminId = listUsers(tenantDb(platform, tenantId)!)[0].id
  return { platform, cfg, token, tenantId, adminId, restaurantToken: createSessionToken(adminId, tenantId) }
}
type S = ReturnType<typeof setup>

// Each operation with its minimal argument, to test that without a platform session all of them are rejected.
const calls = (s: S, token: string | undefined): Record<string, () => unknown> => ({
  list: () => ops.tenantsListOp(s.platform, token, s.cfg),
  create: () => ops.tenantCreateOp(s.platform, token, { name: 'Beta', adminEmail: 'b@beta.co', adminPassword: 'secreto123' }, s.cfg),
  update: () => ops.tenantUpdateOp(s.platform, token, s.tenantId, { name: 'Nuevo', timezone: 'America/Bogota' }),
  status: () => ops.tenantStatusOp(s.platform, token, s.tenantId, TenantStatus.suspended),
  detail: () => ops.tenantDetailOp(s.platform, token, s.tenantId),
  userCreate: () => ops.userCreateOp(s.platform, token, s.tenantId, { email: 'h@alfa.co', password: 'clave12345', role: 'host' }),
  userRole: () => ops.userRoleOp(s.platform, token, s.tenantId, s.adminId, 'host'),
  userActive: () => ops.userActiveOp(s.platform, token, s.tenantId, s.adminId, false),
  userPassword: () => ops.userPasswordOp(s.platform, token, s.tenantId, s.adminId, 'otra-clave-1'),
})

test('without a session, with garbage or with a restaurant session, every operation is rejected as unauthenticated and changes nothing', () => {
  const s = setup()
  for (const token of [undefined, '', 'basura', s.restaurantToken]) {
    for (const [name, call] of Object.entries(calls(s, token))) assert.throws(call, new RegExp(ERR_UNAUTHENTICATED), `${name} con ${token?.slice(0, 6)}`)
  }
  assert.equal((s.platform.prepare('SELECT COUNT(*) AS n FROM tenants').get() as { n: number }).n, 1)
  assert.equal((s.platform.prepare("SELECT name, status FROM tenants").get() as { name: string }).name, 'Alfa')
  assert.deepEqual(listUsers(tenantDb(s.platform, s.tenantId)!).map((u) => [u.email, u.role, u.active]), [['a@alfa.co', 'admin', true]])
})

test('with the platform session all operations work', () => {
  const s = setup()
  const c = calls(s, s.token)
  const list = c.list() as ReturnType<typeof ops.tenantsListOp>
  assert.deepEqual([list.tenants.length, list.defaultTimezone], [1, 'America/Bogota'])
  assert.equal((c.create() as { ok: boolean }).ok, true)
  assert.equal((c.update() as { ok: boolean }).ok, true)
  assert.equal((c.userCreate() as { ok: boolean }).ok, true)
  assert.equal((c.userRole() as { ok: boolean }).ok, false) // the only active administrator does not drop in role (the host does not count)
  assert.equal((c.userActive() as { ok: boolean }).ok, false)
  assert.equal((c.userPassword() as { ok: boolean }).ok, true)
  assert.equal((c.detail() as { users: unknown[] }).users.length, 2)
  assert.equal((c.status() as { ok: boolean }).ok, true)
})

test('nonexistent restaurant: error responses without throwing', () => {
  const s = setup()
  assert.equal(ops.tenantDetailOp(s.platform, s.token, 999), null)
  assert.deepEqual(ops.userCreateOp(s.platform, s.token, 999, {}), { ok: false, error: ops.ERR_NO_TENANT })
  assert.deepEqual(ops.userActiveOp(s.platform, s.token, 999, 1, false), { ok: false, error: ops.ERR_NO_TENANT })
})

test('logging into the platform returns a platform token; wrong credentials do not', () => {
  const s = setup()
  const ok = ops.platformLoginOp(s.platform, { email: ' ROOT@x.co', password: 'rootroot' })
  assert.ok(ok.ok && readPlatformToken(ok.token) !== null)
  assert.deepEqual(esErr(ops.platformLoginOp(s.platform, { email: 'root@x.co', password: 'mala' })), { ok: false, error: 'Credenciales inválidas' })
  assert.deepEqual(esErr(ops.platformLoginOp(s.platform, { email: 'a@alfa.co', password: 'secreto123' })), { ok: false, error: 'Credenciales inválidas' }) // a restaurant user
})

test('no platform response includes passwords or hashes', () => {
  const s = setup()
  const dump = JSON.stringify([ops.tenantsListOp(s.platform, s.token, s.cfg), ops.tenantDetailOp(s.platform, s.token, s.tenantId), ops.userCreateOp(s.platform, s.token, s.tenantId, { email: 'x@alfa.co', password: 'clave12345', role: 'host' })])
  assert.ok(!/password|hash|secreto123|clave12345/i.test(dump))
})
