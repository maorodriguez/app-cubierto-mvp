import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_FORBIDDEN, OPERATIONS, authorizedContext, type OperationName } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { can } from '../src/lib/permissions.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, setUserActive, setUserRole } from '../src/server/tenant-users.ts'
import { saveSchedule } from '../src/server/availability.ts'
import { listConfigLog } from '../src/server/tracking.ts'
import { tenantDb } from './helpers.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const t = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, cfg)
  assert.ok(t.ok)
  const db = tenantDb(platform, t.ok ? t.tenant.id : 0)!
  const tenantId = t.ok ? t.tenant.id : 0
  const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@alfa.co'").get() as { id: number }).id
  const h = createUser(platform, tenantId, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  const hostId = h.ok ? h.user.id : 0
  return { platform, db, tenantId, adminToken: createSessionToken(adminId, tenantId), hostToken: createSessionToken(hostId, tenantId), hostId, adminId }
}
const ops = Object.keys(OPERATIONS) as OperationName[]

test('for each operation: the administrator passes and the host only on the floor ones', () => {
  const s = setup()
  for (const op of ops) {
    assert.equal(authorizedContext(s.platform, s.adminToken, op).role, 'admin', op)
    if (can('host', OPERATIONS[op])) assert.equal(authorizedContext(s.platform, s.hostToken, op).role, 'host', op)
    else assert.throws(() => authorizedContext(s.platform, s.hostToken, op), new RegExp(ERR_FORBIDDEN), op)
  }
})

test('the host only passes the floor operations and the rest are rejected by group', () => {
  const s = setup()
  const denied = ops.filter((op) => OPERATIONS[op] !== 'floor' && OPERATIONS[op] !== 'self')
  const allowed = ops.filter((op) => OPERATIONS[op] === 'floor' || OPERATIONS[op] === 'self')
  assert.ok(denied.length > 15 && allowed.length >= 18)
  for (const group of ['customers', 'metrics', 'settings'] as const) {
    const names = ops.filter((o) => OPERATIONS[o] === group)
    assert.ok(names.length > 0)
    for (const op of names) assert.throws(() => authorizedContext(s.platform, s.hostToken, op), new RegExp(ERR_FORBIDDEN))
  }
  for (const op of allowed) assert.doesNotThrow(() => authorizedContext(s.platform, s.hostToken, op))
})

test('without a session it answers "No autenticado" before "No autorizado"', () => {
  const s = setup()
  for (const token of [undefined, '', 'basura']) for (const op of ops) assert.throws(() => authorizedContext(s.platform, token, op), new RegExp(ERR_UNAUTHENTICATED))
  assert.throws(() => authorizedContext(s.platform, createSessionToken(999, s.tenantId), 'getMetrics'), new RegExp(ERR_UNAUTHENTICATED)) // nonexistent user
})

test('deactivated user: rejected as unauthenticated, with any role', () => {
  const s = setup()
  const second = createUser(s.platform, s.tenantId, s.db, { email: 'otro@alfa.co', password: 'clave12345', role: 'admin' })
  assert.ok(second.ok)
  setUserActive(s.db, s.hostId, false)
  assert.throws(() => authorizedContext(s.platform, s.hostToken, 'getPlan'), new RegExp(ERR_UNAUTHENTICATED)) // not even the floor
  assert.throws(() => authorizedContext(s.platform, s.hostToken, 'getMetrics'), new RegExp(ERR_UNAUTHENTICATED)) // and not "No autorizado"
  setUserActive(s.db, s.adminId, false)
  assert.throws(() => authorizedContext(s.platform, s.adminToken, 'getMetrics'), new RegExp(ERR_UNAUTHENTICATED))
})

test('the role change applies on the next request with the same cookie', () => {
  const s = setup()
  const second = createUser(s.platform, s.tenantId, s.db, { email: 'otro@alfa.co', password: 'clave12345', role: 'admin' })
  assert.ok(second.ok) // this way the first administrator can drop to host
  assert.equal(authorizedContext(s.platform, s.adminToken, 'getMetrics').role, 'admin')
  assert.ok(setUserRole(s.db, s.adminId, 'host').ok)
  assert.throws(() => authorizedContext(s.platform, s.adminToken, 'getMetrics'), new RegExp(ERR_FORBIDDEN)) // from administrator to host
  assert.equal(authorizedContext(s.platform, s.adminToken, 'getPlan').role, 'host') // the floor remains
  assert.throws(() => authorizedContext(s.platform, s.hostToken, 'getConfig'), new RegExp(ERR_FORBIDDEN))
  assert.ok(setUserRole(s.db, s.hostId, 'admin').ok)
  assert.equal(authorizedContext(s.platform, s.hostToken, 'getConfig').role, 'admin') // from host to administrator
})

test('a rejected operation changes no data and records no tracking', () => {
  const s = setup()
  const before = [listConfigLog(s.db).length, (s.db.prepare('SELECT COUNT(*) AS n FROM schedules').get() as { n: number }).n]
  // the host tries to save a schedule: the check happens before calling saveSchedule
  assert.throws(() => {
    const ctx = authorizedContext(s.platform, s.hostToken, 'saveSchedule')
    saveSchedule(ctx.db, { kind: 'atencion', days: [] }, ctx.userId)
  }, new RegExp(ERR_FORBIDDEN))
  assert.deepEqual([listConfigLog(s.db).length, (s.db.prepare('SELECT COUNT(*) AS n FROM schedules').get() as { n: number }).n], before)
})

test('a restaurant\'s administrator does not cross into another with their cookie', () => {
  const s = setup()
  const dir = roots[roots.length - 1]
  const b = createTenant(s.platform, { name: 'Beta', adminEmail: 'admin@beta.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(b.ok)
  const ctx = authorizedContext(s.platform, s.adminToken, 'getPlan')
  assert.equal(ctx.tenantId, s.tenantId)
  assert.notEqual(ctx.db, tenantDb(s.platform, b.ok ? b.tenant.id : 0))
})
