import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { tryTenantContext } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken, readSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, resetPassword, setUserActive } from '../src/server/tenant-users.ts'
import { tenantDb } from './helpers.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const t = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(t.ok)
  const tenantId = t.ok ? t.tenant.id : 0
  const db = tenantDb(platform, tenantId)!
  const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@alfa.co'").get() as { id: number }).id
  const h = createUser(platform, tenantId, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  return { platform, db, tenantId, adminId, hostId: h.ok ? h.user.id : 0 }
}

const T0 = 1_000_000

test('tokens carry their issue time', () => {
  assert.equal(readSessionToken(createSessionToken(1, 1, T0), T0 + 1)?.issuedAt, T0)
})

test('a token without iat (issued before this change) derives it from its expiry and still works', () => {
  const s = setup()
  const exp = Date.now() + 60_000
  const body = Buffer.from(JSON.stringify({ typ: 't', uid: s.adminId, tid: s.tenantId, exp })).toString('base64url')
  const mac = createHmac('sha256', 'a'.repeat(32)).update(body).digest('base64url')
  const token = `${body}.${mac}`
  assert.ok(readSessionToken(token)!.issuedAt < Date.now())
  assert.ok(tryTenantContext(s.platform, token))
})

test('changing the password ends the sessions opened before it, not the ones opened after', () => {
  const s = setup()
  const before = createSessionToken(s.adminId, s.tenantId, T0)
  assert.ok(tryTenantContext(s.platform, before, T0 + 10))
  assert.deepEqual(resetPassword(s.db, s.adminId, 'nueva-clave-1', T0 + 100), { ok: true })
  assert.equal(tryTenantContext(s.platform, before, T0 + 200), null)
  const after = createSessionToken(s.adminId, s.tenantId, T0 + 300)
  assert.ok(tryTenantContext(s.platform, after, T0 + 400))
})

test('other users are not affected', () => {
  const s = setup()
  const host = createSessionToken(s.hostId, s.tenantId, T0)
  resetPassword(s.db, s.adminId, 'nueva-clave-1', T0 + 100)
  assert.ok(tryTenantContext(s.platform, host, T0 + 200))
})

test('a refused password change does not end any session', () => {
  const s = setup()
  const token = createSessionToken(s.adminId, s.tenantId, T0)
  assert.equal(resetPassword(s.db, s.adminId, 'corta', T0 + 100).ok, false)
  assert.ok(tryTenantContext(s.platform, token, T0 + 200))
})

test('a deactivated user is still rejected whatever the validity', () => {
  const s = setup()
  setUserActive(s.db, s.hostId, false)
  assert.equal(tryTenantContext(s.platform, createSessionToken(s.hostId, s.tenantId, T0), T0 + 1), null)
})

test('migration 013 applies on top of an existing database and keeps every session valid', () => {
  const db = new DatabaseSync(':memory:')
  for (const f of readdirSync('migrations').sort().filter((x) => x < '013')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec(readFileSync('migrations/013_session_validity.sql', 'utf8'))
  assert.deepEqual({ ...(db.prepare('SELECT email, sessions_valid_after FROM users').get() as object) }, { email: 'a@x.co', sessions_valid_after: 0 })
})
