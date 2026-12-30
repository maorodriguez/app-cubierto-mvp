import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_CREDENTIALS, loginTenant } from '../src/server/auth.ts'
import { bootPlatform } from '../src/server/boot.ts'
import { ERR_UNAUTHENTICATED, tryTenantContext } from '../src/server/context.ts'
import { loadMigrations, migrate } from '../src/server/migrate.ts'
import type { Mail } from '../src/server/mailer.ts'
import { inspectResetToken, requestPasswordReset, resetPasswordWithToken } from '../src/server/password-reset.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import * as ops from '../src/server/platform-ops.ts'
import { hashPassword } from '../src/server/password.ts'
import { createSessionToken } from '../src/server/session.ts'
import { streamStillValid } from '../src/server/events.ts'
import { verifyPassword } from '../src/server/password.ts'
import { closeTenantDb, createTenant, deleteTenant, getTenant, listDeletedTenants, listTenants, openTenantDb, restoreTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser, deleteUser, listDeletedUsers, listUsers, restoreUser, setUserActive, setUserRole, resetPassword } from '../src/server/tenant-users.ts'
import { BookingStatus, BookingType, TenantStatus } from '../src/lib/stored-values.ts'
import { es, esFields, tenantDb } from './helpers.ts'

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
  const adminPlatformId = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const mk = (name: string, email: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    const db = tenantDb(platform, r.tenant.id)!
    return { id: r.tenant.id, db, path: r.tenant.dbPath, adminId: (db.prepare('SELECT id FROM users').get() as { id: number }).id }
  }
  const a = mk('Alfa', 'admin@alfa.co')
  const b = mk('Beta', 'admin@beta.co')
  const host = createUser(platform, a.id, a.db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(host.ok)
  const sent: Mail[] = []
  const deps = { mailer: { send: async (m: Mail) => void sent.push(m) }, appUrl: 'https://app.example.com', log: () => {} }
  return { dir, platform, cfg, token, adminPlatformId, a, b, hostId: host.ok ? host.user.id : 0, sent, deps }
}
type S = ReturnType<typeof setup>
const del = (s: S, t = s.a, name = 'Alfa') => deleteTenant(s.platform, t.id, s.adminPlatformId, { confirmName: name }, 5000)
const tokenOf = (m: Mail) => decodeURIComponent(m.text.match(/token=([^\s]+)/)![1])
const unknown = (s: S) => loginTenant(s.platform, { email: 'nadie@x.co', password: 'secreto123' })

// --- Restaurants ---

test('delete with the typed name: hidden from the list, listed as deleted with date and admin, file and rows remain', () => {
  const s = setup()
  const r = del(s)
  assert.ok(r.ok && r.tenant.deletedAt === 5000 && r.tenant.deletedBy === s.adminPlatformId)
  assert.deepEqual(listTenants(s.platform).map((t) => t.name), ['Beta'])
  const gone = listDeletedTenants(s.platform)
  assert.deepEqual(gone.map((t) => [t.name, t.deletedAt, t.activeUsers]), [['Alfa', 5000, null]])
  assert.ok(existsSync(s.a.path))
  assert.equal((openTenantDb(s.a.path).prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 2) // rows untouched
  assert.equal(tenantDb(s.platform, s.a.id), null) // not opened by id
  assert.equal(ops.tenantDetailOp(s.platform, s.token, s.a.id), null)
  assert.equal(ops.tenantsListOp(s.platform, s.token, s.cfg).deleted.length, 1)
})

test('wrong, empty, differently-cased or missing name is rejected with a field error and changes nothing', () => {
  const s = setup()
  for (const input of [{ confirmName: 'alfa' }, { confirmName: '' }, { confirmName: 'Beta' }, {}, null, { confirmName: 5 }]) {
    const r = deleteTenant(s.platform, s.a.id, s.adminPlatformId, input)
    assert.ok(!r.ok)
    assert.equal(r.ok ? '' : es(r.fields?.confirmName), 'Escribe el nombre exacto del restaurante para confirmar')
  }
  assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, null)
  assert.equal(del(s, s.a, '  Alfa  ').ok, true) // surrounding spaces are trimmed
})

test('repeated delete is a no-op that keeps the first date; unknown id fails; restore of a live one is a no-op', () => {
  const s = setup()
  assert.ok(del(s).ok)
  const again = deleteTenant(s.platform, s.a.id, s.adminPlatformId, { confirmName: 'whatever' }, 9999)
  assert.ok(again.ok && again.tenant.deletedAt === 5000)
  const missing = deleteTenant(s.platform, 999, 1, { confirmName: 'x' })
  assert.equal(missing.ok ? '' : es(missing.error), 'El restaurante no existe')
  const live = restoreTenant(s.platform, s.b.id, 7000)
  assert.ok(live.ok && live.tenant.updatedAt !== 7000 && live.tenant.deletedAt === null)
})

test('restore clears the mark and keeps the status (a suspended one comes back suspended)', () => {
  const s = setup()
  assert.ok(setTenantStatus(s.platform, s.a.id, TenantStatus.suspended, 3000).ok)
  assert.ok(del(s).ok)
  const r = restoreTenant(s.platform, s.a.id, 8000)
  assert.ok(r.ok && r.tenant.deletedAt === null && r.tenant.deletedBy === null && r.tenant.status === TenantStatus.suspended && r.tenant.suspendedAt === 3000)
  assert.deepEqual(listTenants(s.platform).map((t) => t.name), ['Alfa', 'Beta'])
  assert.equal(listDeletedTenants(s.platform).length, 0)
  assert.equal(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }).ok, false) // still suspended
  assert.ok(setTenantStatus(s.platform, s.a.id, TenantStatus.active).ok)
  assert.equal(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }).ok, true)
})

test('restore refuses when the database file is gone (the next startup would fail)', () => {
  const s = setup()
  assert.ok(del(s).ok)
  rmSync(s.a.path)
  const r = restoreTenant(s.platform, s.a.id)
  assert.ok(!r.ok)
  assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, 5000)
})

test('a deleted restaurant cannot be edited, suspended or get users through the platform', () => {
  const s = setup()
  assert.ok(del(s).ok)
  assert.equal(ops.tenantUpdateOp(s.platform, s.token, s.a.id, { name: 'Z', timezone: 'America/Bogota' }).ok, false)
  assert.equal(ops.tenantStatusOp(s.platform, s.token, s.a.id, TenantStatus.suspended).ok, false)
  assert.equal(ops.userCreateOp(s.platform, s.token, s.a.id, { email: 'n@alfa.co', password: 'clave12345', role: 'host' }).ok, false)
  assert.equal(getTenant(s.platform, s.a.id)?.name, 'Alfa')
})

test('sign in to a deleted restaurant answers exactly like invalid credentials, never "suspended"', () => {
  const s = setup()
  const before = loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' })
  assert.ok(before.ok)
  assert.ok(setTenantStatus(s.platform, s.a.id, TenantStatus.suspended).ok)
  assert.ok(del(s).ok)
  for (const password of ['secreto123', 'incorrecta']) {
    const r = loginTenant(s.platform, { email: 'admin@alfa.co', password })
    assert.deepEqual(r, { ok: false, error: ERR_CREDENTIALS })
    assert.deepEqual(r, unknown(s))
  }
  assert.equal(loginTenant(s.platform, { email: 'admin@beta.co', password: 'secreto123' }).ok, true)
})

test('sessions of a deleted restaurant are rejected, others are not; after restore a new session works', () => {
  const s = setup()
  const tok = createSessionToken(s.a.adminId, s.a.id, 1000)
  assert.ok(tryTenantContext(s.platform, tok, 1000))
  assert.ok(del(s).ok)
  assert.equal(tryTenantContext(s.platform, tok, 1000), null)
  assert.ok(tryTenantContext(s.platform, createSessionToken(s.b.adminId, s.b.id, 1000), 1000))
  assert.ok(restoreTenant(s.platform, s.a.id).ok)
  assert.equal(tryTenantContext(s.platform, tok, 1000), null) // sessions opened before the deletion stay dead after a restore
  assert.ok(tryTenantContext(s.platform, createSessionToken(s.a.adminId, s.a.id, 6000), 6000)) // a new sign-in works
})

test('deleting closes the open connection (a new one is opened on restore)', () => {
  const s = setup()
  const g = globalThis as unknown as { __tenantDbs: Map<string, DatabaseSync> }
  assert.ok(g.__tenantDbs.has(s.a.path))
  assert.ok(del(s).ok)
  assert.ok(!g.__tenantDbs.has(s.a.path))
  assert.ok(restoreTenant(s.platform, s.a.id).ok)
  assert.ok(tenantDb(s.platform, s.a.id))
})

test('password recovery: nothing is sent for a deleted restaurant and an old link stops working', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', 1000, s.deps)
  assert.equal(s.sent.length, 1)
  const link = tokenOf(s.sent[0])
  assert.equal(inspectResetToken(s.platform, link, 2000), true)
  assert.ok(del(s).ok)
  assert.equal(inspectResetToken(s.platform, link, 2000), false)
  assert.equal(resetPasswordWithToken(s.platform, { token: link, password: 'nueva-clave-1' }, 2000).ok, false)
  await requestPasswordReset(s.platform, 'host@alfa.co', 3000, s.deps)
  assert.equal(s.sent.length, 1)
})

test('slug and emails of a deleted restaurant stay reserved, with a message that names the deleted restaurant', () => {
  const s = setup()
  assert.ok(del(s).ok)
  const dupSlug = createTenant(s.platform, { name: 'Otro', slug: 'alfa', adminEmail: 'nuevo@x.co', adminPassword: 'secreto123' }, s.cfg)
  assert.ok(!dupSlug.ok)
  assert.match(es(dupSlug.ok ? '' : dupSlug.fields?.slug), /eliminado/)
  const dupEmail = createTenant(s.platform, { name: 'Otro', adminEmail: 'host@alfa.co', adminPassword: 'secreto123' }, s.cfg)
  assert.ok(!dupEmail.ok)
  assert.match(es(dupEmail.ok ? '' : dupEmail.fields?.adminEmail), /restaurante eliminado/)
  const user = createUser(s.platform, s.b.id, s.b.db, { email: 'HOST@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(!user.ok)
  assert.match(es(user.ok ? '' : user.fields?.email), /restaurante eliminado/)
  assert.equal(listUsers(s.b.db).length, 1)
  // a live restaurant keeps the plain messages
  const live = createTenant(s.platform, { name: 'Otro', slug: 'beta', adminEmail: 'admin@beta.co', adminPassword: 'secreto123' }, s.cfg)
  assert.deepEqual(live.ok ? {} : esFields(live.fields), { slug: 'Ese identificador ya existe', adminEmail: 'Ese correo ya está en uso' })
})

test('bootPlatform does not open or migrate a deleted restaurant, keeps its emails indexed and starts the others', () => {
  const s = setup()
  assert.ok(del(s).ok)
  const g = globalThis as unknown as { __tenantDbs: Map<string, DatabaseSync> }
  g.__tenantDbs.clear()
  rmSync(s.a.path) // not even its presence is required while deleted
  const r = bootPlatform(s.platform, { DATABASE_PATH: join(s.dir, 'nope.db') } as unknown as NodeJS.ProcessEnv)
  assert.equal(r.migrated, 1)
  assert.equal(r.reconciled, 0)
  assert.ok(!g.__tenantDbs.has(s.a.path) && g.__tenantDbs.has(s.b.path))
  assert.ok(!existsSync(s.a.path)) // nothing recreated it
  assert.equal((s.platform.prepare("SELECT COUNT(*) AS n FROM user_emails WHERE tenant_id = ?").get(s.a.id) as { n: number }).n, 2)
})

// --- Users ---

test('delete a user: leaves the list, shows as deleted, cannot sign in, sessions and recovery stop; records stay attributed', async () => {
  const s = setup()
  const tok = createSessionToken(s.hostId, s.a.id, 1000)
  assert.ok(tryTenantContext(s.platform, tok, 1000))
  s.a.db.exec(`INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)`)
  s.a.db.prepare("INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES (?, '5S', 2, ?, '2026-10-19', '20:00', 'telefono', 1, ?, 1)").run(BookingType.reservation, BookingStatus.upcoming, s.hostId)
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  const link = tokenOf(s.sent[0])
  const r = ops.userDeleteOp(s.platform, s.token, s.a.id, s.hostId, 6000)
  assert.ok(r.ok)
  assert.deepEqual(listUsers(s.a.db).map((u) => u.email), ['admin@alfa.co'])
  assert.deepEqual(listDeletedUsers(s.a.db).map((u) => [u.email, u.deletedAt]), [['host@alfa.co', 6000]])
  assert.deepEqual(loginTenant(s.platform, { email: 'host@alfa.co', password: 'clave12345' }), { ok: false, error: ERR_CREDENTIALS })
  assert.deepEqual(loginTenant(s.platform, { email: 'host@alfa.co', password: 'clave12345' }), unknown(s))
  assert.equal(tryTenantContext(s.platform, tok, 7000), null)
  assert.equal(inspectResetToken(s.platform, link, 7000), false)
  await requestPasswordReset(s.platform, 'host@alfa.co', 8000, s.deps)
  assert.equal(s.sent.length, 1)
  const row = s.a.db.prepare('SELECT u.email FROM bookings b JOIN users u ON u.id = b.created_by').get() as { email: string }
  assert.equal(row.email, 'host@alfa.co')
  const detail = ops.tenantDetailOp(s.platform, s.token, s.a.id)
  assert.ok(detail && !('error' in detail))
  assert.equal(detail.deletedUsers.length, 1)
})

test('a deleted user in a suspended restaurant also answers invalid credentials', () => {
  const s = setup()
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  assert.ok(setTenantStatus(s.platform, s.a.id, TenantStatus.suspended).ok)
  assert.deepEqual(loginTenant(s.platform, { email: 'host@alfa.co', password: 'clave12345' }), { ok: false, error: ERR_CREDENTIALS })
})

test('the last active administrator cannot be deleted; a second one makes it possible; inactive or host users are free', () => {
  const s = setup()
  const r = deleteUser(s.a.db, s.a.adminId)
  assert.ok(!r.ok)
  assert.equal(es(r.ok ? '' : r.error), 'Debe quedar al menos un administrador activo')
  assert.equal(listUsers(s.a.db).length, 2)
  const second = createUser(s.platform, s.a.id, s.a.db, { email: 'dos@alfa.co', password: 'clave12345', role: 'admin' })
  assert.ok(second.ok)
  assert.ok(deleteUser(s.a.db, s.a.adminId).ok)
  assert.ok(!deleteUser(s.a.db, second.ok ? second.user.id : 0).ok) // now this one is the last
  // a deleted admin does not count as "another active admin"
  assert.ok(!setUserRole(s.a.db, second.ok ? second.user.id : 0, 'host').ok)
  assert.ok(!setUserActive(s.a.db, second.ok ? second.user.id : 0, false).ok)
})

test('repeated delete and restore of a live user are no-ops; unknown user fails; deleting ends sessions after restore too', () => {
  const s = setup()
  assert.ok(deleteUser(s.a.db, s.hostId, 100).ok)
  assert.ok(deleteUser(s.a.db, s.hostId, 200).ok)
  assert.equal(listDeletedUsers(s.a.db)[0].deletedAt, 100)
  assert.ok(restoreUser(s.a.db, s.a.adminId).ok)
  assert.ok(!deleteUser(s.a.db, 999).ok && !restoreUser(s.a.db, 999).ok)
  const old = createSessionToken(s.hostId, s.a.id, 50)
  assert.ok(restoreUser(s.a.db, s.hostId).ok)
  assert.equal(tryTenantContext(s.platform, old, 1000), null) // sessions older than the deletion stay dead
  assert.ok(tryTenantContext(s.platform, createSessionToken(s.hostId, s.a.id, 500), 1000))
})

test('role, active flag and password changes treat a deleted user as missing', () => {
  const s = setup()
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  for (const r of [setUserRole(s.a.db, s.hostId, 'admin'), setUserActive(s.a.db, s.hostId, false), resetPassword(s.a.db, s.hostId, 'otra-clave-1')]) {
    assert.ok(!r.ok)
    assert.equal(es(r.ok ? '' : r.error), 'El usuario no existe')
  }
})

test('restore returns the user with the role and active flag they had and they can sign in again', () => {
  const s = setup()
  assert.ok(setUserRole(s.a.db, s.hostId, 'admin').ok)
  assert.ok(setUserActive(s.a.db, s.hostId, false).ok)
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  const r = ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId)
  assert.ok(r.ok && 'user' in r && [r.user.role, r.user.active].join() === 'admin,false')
  assert.equal(loginTenant(s.platform, { email: 'host@alfa.co', password: 'clave12345' }).ok, false) // still deactivated
  assert.ok(setUserActive(s.a.db, s.hostId, true).ok)
  assert.equal(loginTenant(s.platform, { email: 'host@alfa.co', password: 'clave12345' }).ok, true)
})

test('the email of a deleted user stays reserved, with a message that says it can be restored', () => {
  const s = setup()
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  const r = createUser(s.platform, s.a.id, s.a.db, { email: 'Host@Alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(!r.ok)
  assert.match(es(r.ok ? '' : r.fields?.email), /usuario eliminado/)
  assert.equal(listUsers(s.a.db).length, 1)
  // from another restaurant it is the plain "in use" message (no cross-restaurant detail)
  const other = createUser(s.platform, s.b.id, s.b.db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.equal(other.ok ? '' : es(other.fields?.email), 'Ese correo ya está en uso')
})

test('without a platform session every new operation is rejected as unauthenticated and changes nothing', () => {
  const s = setup()
  const calls: Record<string, (t: string | undefined) => unknown> = {
    tenantDelete: (t) => ops.tenantDeleteOp(s.platform, t, s.a.id, { confirmName: 'Alfa' }),
    tenantRestore: (t) => ops.tenantRestoreOp(s.platform, t, s.a.id),
    userDelete: (t) => ops.userDeleteOp(s.platform, t, s.a.id, s.hostId),
    userRestore: (t) => ops.userRestoreOp(s.platform, t, s.a.id, s.hostId),
    list: (t) => ops.tenantsListOp(s.platform, t, s.cfg),
    detail: (t) => ops.tenantDetailOp(s.platform, t, s.a.id),
  }
  for (const token of [undefined, '', 'basura', createSessionToken(s.a.adminId, s.a.id)]) {
    for (const [name, call] of Object.entries(calls)) assert.throws(() => call(token), new RegExp(ERR_UNAUTHENTICATED), name)
  }
  assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, null)
  assert.equal(listUsers(s.a.db).length, 2)
})

// --- Migrations ---

test('migrations 022 and 005 over existing databases with data: rows keep working and deleted_at is NULL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const tenantMigs = loadMigrations('tenant')
  const platformMigs = loadMigrations('platform')
  assert.ok(tenantMigs.some((m) => m.path.endsWith('022_user_soft_delete.sql')) && platformMigs.some((m) => m.path.endsWith('005_tenant_soft_delete.sql')))
  const tdb = new DatabaseSync(join(dir, 't.db'))
  tdb.exec('PRAGMA foreign_keys = ON')
  migrate(tdb, tenantMigs.filter((m) => !m.path.endsWith('022_user_soft_delete.sql')))
  tdb.prepare("INSERT INTO users (email, password_hash) VALUES ('a@x.co', ?)").run(hashPassword('secreto123'))
  assert.throws(() => tdb.prepare('SELECT deleted_at FROM users').all())
  migrate(tdb, tenantMigs)
  assert.deepEqual(tdb.prepare('SELECT email, role, active, deleted_at FROM users').all().map((r) => ({ ...r })), [{ email: 'a@x.co', role: 'admin', active: 1, deleted_at: null }])

  const pdb = new DatabaseSync(join(dir, 'p.db'))
  pdb.exec('PRAGMA foreign_keys = ON')
  migrate(pdb, platformMigs.filter((m) => !m.path.endsWith('005_tenant_soft_delete.sql')))
  pdb.prepare("INSERT INTO tenants (slug, name, timezone, db_path, created_at, updated_at) VALUES ('alfa', 'Alfa', 'America/Bogota', '/x/alfa.db', 1, 1)").run()
  migrate(pdb, platformMigs)
  assert.deepEqual(pdb.prepare('SELECT slug, status, deleted_at, deleted_by FROM tenants').all().map((r) => ({ ...r })), [{ slug: 'alfa', status: TenantStatus.active, deleted_at: null, deleted_by: null }])
  assert.equal(listTenants(pdb).length, 1)
})

// --- Review fixes ---

test('recovery links pending at delete time stay dead after a restore (restaurant and user)', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', 1000, s.deps)
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  const [adminLink, hostLink] = s.sent.map(tokenOf)
  assert.ok(ops.userDeleteOp(s.platform, s.token, s.a.id, s.hostId, 2000).ok)
  assert.ok(ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId).ok)
  assert.equal(inspectResetToken(s.platform, hostLink, 3000), false)
  assert.equal(inspectResetToken(s.platform, adminLink, 3000), true)
  assert.ok(del(s).ok)
  assert.ok(restoreTenant(s.platform, s.a.id).ok)
  assert.equal(inspectResetToken(s.platform, adminLink, 3000), false)
})

test('resetPasswordWithToken refuses a link of a deleted user and of a deleted restaurant', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  await requestPasswordReset(s.platform, 'admin@alfa.co', 1000, s.deps)
  const [hostLink, adminLink] = s.sent.map(tokenOf)
  assert.ok(deleteUser(s.a.db, s.hostId).ok) // directly: the link is refused by its own check, not only by being used up
  assert.equal(resetPasswordWithToken(s.platform, { token: hostLink, password: 'nueva-clave-1' }, 2000).ok, false)
  assert.ok(del(s).ok)
  assert.equal(resetPasswordWithToken(s.platform, { token: adminLink, password: 'nueva-clave-1' }, 2000).ok, false)
  assert.equal(loginTenant(s.platform, { email: 'host@alfa.co', password: 'nueva-clave-1' }).ok, false)
})

test('operations on a deleted user and inside a deleted restaurant', () => {
  const s = setup()
  assert.ok(ops.userDeleteOp(s.platform, s.token, s.a.id, s.hostId).ok)
  const pw = ops.userPasswordOp(s.platform, s.token, s.a.id, s.hostId, 'otra-clave-1')
  assert.ok(!pw.ok)
  assert.equal(ops.userRoleOp(s.platform, s.token, s.a.id, s.hostId, 'admin').ok, false)
  assert.equal(ops.userActiveOp(s.platform, s.token, s.a.id, s.hostId, false).ok, false)
  assert.ok(ops.userDeleteOp(s.platform, s.token, s.a.id, s.hostId).ok) // idempotent
  assert.ok(ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId).ok)
  assert.ok(ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId).ok)
  assert.ok(del(s).ok)
  for (const r of [ops.userDeleteOp(s.platform, s.token, s.a.id, s.hostId), ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId), ops.userPasswordOp(s.platform, s.token, s.a.id, s.hostId, 'otra-clave-1')]) {
    assert.ok(!r.ok)
    assert.equal(r.ok ? '' : es(r.error), 'El restaurante no existe')
  }
  assert.equal(listUsers(openTenantDb(s.a.path)).length, 2) // untouched
})

test('the restaurant name is compared after NFC normalization (decomposed accent still matches)', () => {
  const s = setup()
  const accented = createTenant(s.platform, { name: 'Casa Ensayó', adminEmail: 'x@ensayo.co', adminPassword: 'secreto123' }, s.cfg)
  assert.ok(accented.ok)
  const nfd = 'Casa Ensayo\u0301'
  assert.notEqual(nfd, 'Casa Ensayó')
  assert.ok(deleteTenant(s.platform, accented.ok ? accented.tenant.id : 0, s.adminPlatformId, { confirmName: nfd }).ok)
})

test('streamStillValid: only while the session resolves to the connection the stream was opened on', () => {
  const s = setup()
  const tok = createSessionToken(s.a.adminId, s.a.id, 1000)
  const opened = tryTenantContext(s.platform, tok, 1000)!
  assert.equal(streamStillValid(opened.db, tryTenantContext(s.platform, tok, 1000)), true)
  assert.ok(del(s).ok)
  assert.equal(streamStillValid(opened.db, tryTenantContext(s.platform, tok, 1000)), false) // deleted
  assert.ok(restoreTenant(s.platform, s.a.id).ok)
  const fresh = createSessionToken(s.a.adminId, s.a.id, 9000)
  assert.equal(streamStillValid(opened.db, tryTenantContext(s.platform, fresh, 9000)), false) // restored: new connection, old stream ends
  assert.equal(streamStillValid(tryTenantContext(s.platform, fresh, 9000)!.db, tryTenantContext(s.platform, fresh, 9000)), true)
  assert.equal(streamStillValid(opened.db, null), false)
})

test('the dummy-hash path runs exactly once for a deleted restaurant, a deleted user and an unknown email', () => {
  const s = setup()
  const calls = (email: string, password = 'secreto123') => {
    let n = 0
    const r = loginTenant(s.platform, { email, password }, (p, h) => (n++, verifyPassword(p, h)))
    return { n, r }
  }
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  assert.ok(deleteTenant(s.platform, s.b.id, s.adminPlatformId, { confirmName: 'Beta' }).ok)
  const base = calls('nadie@x.co')
  assert.equal(base.n, 1)
  for (const email of ['host@alfa.co', 'admin@beta.co']) {
    const c = calls(email, email.startsWith('host') ? 'clave12345' : 'secreto123')
    assert.equal(c.n, 1, email)
    assert.deepEqual(c.r, base.r)
  }
})

// --- Hardening ---

const replaceDb = (path: string, make: (p: string) => void) => {
  closeTenantDb(path)
  for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true })
  make(path)
}

test('restore refuses a database that cannot be opened (corrupt, or from a newer build) and the restaurant stays deleted; startup survives', () => {
  for (const make of [
    (p: string) => writeFileSync(p, 'this is not a sqlite database, it is plain text padding '.repeat(40)),
    (p: string) => {
      const d = new DatabaseSync(p)
      d.exec('CREATE TABLE x (a); PRAGMA user_version = 9999')
      d.close()
    },
  ]) {
    const s = setup()
    assert.ok(del(s).ok)
    replaceDb(s.a.path, make)
    const r = ops.tenantRestoreOp(s.platform, s.token, s.a.id)
    assert.ok(!r.ok)
    assert.match(es(r.ok ? '' : r.error), /No se pudo abrir la base de datos.*sigue eliminado/)
    assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, 5000)
    const boot = bootPlatform(s.platform, { DATABASE_PATH: join(s.dir, 'nope.db') } as unknown as NodeJS.ProcessEnv)
    assert.equal(boot.migrated, 1) // only Beta; the broken file is not touched by startup
    assert.deepEqual(listTenants(s.platform).map((t) => t.name), ['Beta'])
  }
})

test('restore and user restore use up recovery links pending in the platform database, whatever the delete wrote', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', 1000, s.deps)
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  const [adminLink, hostLink] = s.sent.map(tokenOf)
  assert.ok(deleteUser(s.a.db, s.hostId).ok) // direct: no UPDATE of password_resets at delete time
  assert.ok(ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId).ok)
  assert.equal(inspectResetToken(s.platform, hostLink, 2000), false)
  assert.equal(inspectResetToken(s.platform, adminLink, 2000), true)
  s.platform.prepare('UPDATE tenants SET deleted_at = 5000 WHERE id = ?').run(s.a.id) // as if a crash left the links unmarked
  assert.ok(restoreTenant(s.platform, s.a.id).ok)
  assert.equal(inspectResetToken(s.platform, adminLink, 2000), false)
})

test('deleteTenant writes the tenant row and the recovery links in one transaction (a failure leaves neither)', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', 1000, s.deps)
  s.platform.exec('CREATE TRIGGER boom BEFORE UPDATE ON password_resets BEGIN SELECT RAISE(ABORT, \'boom\'); END')
  assert.throws(() => del(s), /boom/)
  assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, null)
  assert.equal(s.platform.isTransaction, false)
  assert.equal(inspectResetToken(s.platform, tokenOf(s.sent[0]), 2000), true)
})

test('listTenants counts only users that are not deleted', () => {
  const s = setup()
  assert.equal(listTenants(s.platform).find((t) => t.id === s.a.id)?.activeUsers, 2)
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  assert.equal(listTenants(s.platform).find((t) => t.id === s.a.id)?.activeUsers, 1)
})

test('findLink itself refuses a deleted user or restaurant, even when the links were not used up at delete time', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  await requestPasswordReset(s.platform, 'admin@beta.co', 1000, s.deps)
  const [hostLink, betaLink] = s.sent.map(tokenOf)
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  assert.equal(inspectResetToken(s.platform, hostLink, 2000), false)
  assert.equal(resetPasswordWithToken(s.platform, { token: hostLink, password: 'nueva-clave-1' }, 2000).ok, false)
  assert.ok(deleteTenant(s.platform, s.b.id, s.adminPlatformId, { confirmName: 'Beta' }, 3000).ok)
  s.platform.prepare('UPDATE password_resets SET used_at = NULL').run() // undo the links' marking: only findLink's own checks remain
  assert.equal(inspectResetToken(s.platform, betaLink, 2000), false)
  assert.equal(resetPasswordWithToken(s.platform, { token: betaLink, password: 'nueva-clave-1' }, 2000).ok, false)
})

test('tryTenantContext rejects a deleted user by deleted_at alone (sessions_valid_after untouched)', () => {
  const s = setup()
  const tok = createSessionToken(s.hostId, s.a.id, 5000)
  assert.ok(tryTenantContext(s.platform, tok, 5000))
  s.a.db.prepare('UPDATE users SET deleted_at = 1 WHERE id = ?').run(s.hostId)
  assert.equal(tryTenantContext(s.platform, tok, 5000), null)
})

test('restoring a live user changes nothing, including a valid recovery link; a deleted one does use them up', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'host@alfa.co', 1000, s.deps)
  const link = tokenOf(s.sent[0])
  const live = ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId, 2000)
  assert.ok(live.ok && live.restored === false)
  assert.equal(inspectResetToken(s.platform, link, 3000), true)
  assert.ok(deleteUser(s.a.db, s.hostId).ok)
  const back = ops.userRestoreOp(s.platform, s.token, s.a.id, s.hostId, 4000)
  assert.ok(back.ok && back.restored === true)
  assert.equal(inspectResetToken(s.platform, link, 5000), false)
})

test('a failing restore write closes the connection it opened: the restaurant stays deleted and not cached', () => {
  const s = setup()
  assert.ok(del(s).ok)
  const g = globalThis as unknown as { __tenantDbs: Map<string, DatabaseSync> }
  assert.ok(!g.__tenantDbs.has(s.a.path))
  s.platform.exec("CREATE TRIGGER boom BEFORE UPDATE ON tenants BEGIN SELECT RAISE(ABORT, 'boom'); END")
  assert.throws(() => restoreTenant(s.platform, s.a.id), /boom/)
  assert.equal(getTenant(s.platform, s.a.id)?.deletedAt, 5000)
  assert.equal(s.platform.isTransaction, false)
  assert.ok(!g.__tenantDbs.has(s.a.path))
  assert.equal(tenantDb(s.platform, s.a.id), null)
})
