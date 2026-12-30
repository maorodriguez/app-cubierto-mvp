import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { ERR_EMAIL_TAKEN, ERR_NO_TENANT, ERR_SLUG_TAKEN, closeTenantDb, createTenant, getTenant, listTenants, openTenantDb, setTenantStatus, slugify, tenantsConfig, updateTenant } from '../src/server/tenants.ts'
import { verifyPassword } from '../src/server/password.ts'
import { BookingStatus, BookingType, TenantStatus } from '../src/lib/stored-values.ts'
import { es, esFields, tenantDb } from './helpers.ts'

const roots: string[] = []
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  return { platform: openPlatform(':memory:'), cfg: { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }, dir }
}
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

const input = (over: Record<string, unknown> = {}) => ({ name: 'Ensayo', adminEmail: 'Admin@Ensayo.co ', adminPassword: 'secreto123', ...over })
const created = (s: ReturnType<typeof setup>, over: Record<string, unknown> = {}) => {
  const res = createTenant(s.platform, input(over), s.cfg, 1000)
  assert.ok(res.ok, JSON.stringify(res))
  return res.tenant
}
const n = (db: ReturnType<typeof openTenantDb>, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

test('successful creation: active restaurant, migrated database with the initial floor plan and its administrator', () => {
  const s = setup()
  const t = created(s)
  assert.deepEqual([t.slug, t.name, t.timezone, t.status, t.suspendedAt], ['ensayo', 'Ensayo', 'America/Bogota', TenantStatus.active, null])
  assert.equal(t.dbPath, join(s.cfg.tenantsDir, 'ensayo.db'))
  assert.ok(existsSync(t.dbPath))
  const db = tenantDb(s.platform, t.id)!
  assert.deepEqual([n(db, 'zones'), n(db, 'tables'), n(db, 'bookings'), n(db, 'customers')], [3, 33, 0, 0]) // initial floor plan, no data
  const u = db.prepare('SELECT email, role, active, password_hash FROM users').get() as { email: string; role: string; active: number; password_hash: string }
  assert.deepEqual([u.email, u.role, u.active], ['admin@ensayo.co', 'admin', 1]) // normalized email
  assert.ok(verifyPassword('secreto123', u.password_hash))
  assert.equal((s.platform.prepare('SELECT tenant_id FROM user_emails WHERE email = ?').get('admin@ensayo.co') as { tenant_id: number }).tenant_id, t.id)
})

test('identifier: derived from the name, explicit, invalid and repeated', () => {
  const s = setup()
  assert.equal(slugify('Casa Ensayó & Co.'), 'casa-ensayo-co')
  assert.equal(created(s, { name: 'Casa Ensayó' }).slug, 'casa-ensayo')
  assert.equal(created(s, { name: 'Otro', slug: 'mi-sitio', adminEmail: 'b@x.co' }).slug, 'mi-sitio')
  const fields = (over: Record<string, unknown>) => {
    const r = createTenant(s.platform, input({ adminEmail: 'c@x.co', ...over }), s.cfg)
    assert.equal(r.ok, false)
    return r.ok ? {} : (r.fields ?? {})
  }
  assert.equal(fields({ name: 'Casa Ensayó' }).slug, ERR_SLUG_TAKEN) // derived and repeated
  assert.equal(fields({ slug: 'mi-sitio' }).slug, ERR_SLUG_TAKEN)
  for (const bad of ['ab', 'Mayus', 'con espacio', 'a'.repeat(41), 'ñandú']) assert.match(es(fields({ slug: bad }).slug), /3 a 40/, bad)
  assert.match(es(fields({ name: '!!' }).slug), /3 a 40/) // a name that yields no identifier
})

test('time zone: default, explicit and invalid', () => {
  const s = setup()
  assert.equal(created(s).timezone, 'America/Bogota')
  assert.equal(created(s, { name: 'Mex', adminEmail: 'm@x.co', timezone: 'America/Mexico_City' }).timezone, 'America/Mexico_City')
  const r = createTenant(s.platform, input({ name: 'Otro', adminEmail: 'o@x.co', timezone: 'Marte/Olimpo' }), s.cfg)
  assert.equal(es(!r.ok ? r.fields?.timezone : undefined), 'Elige una zona horaria válida (por ejemplo America/Bogota)')
})

test('name and administrator: required fields and short password', () => {
  const s = setup()
  const fields = (over: Record<string, unknown>) => {
    const r = createTenant(s.platform, input(over), s.cfg)
    assert.equal(r.ok, false)
    return r.ok ? {} : esFields(r.fields)
  }
  assert.equal(fields({ name: '  ' }).name, 'Escribe el nombre')
  assert.equal(fields({ name: 'a'.repeat(81) }).name, 'Máximo 80 caracteres')
  assert.equal(fields({ adminEmail: 'no-es-correo' }).adminEmail, 'Escribe un correo válido')
  assert.equal(fields({ adminPassword: '1234567' }).adminPassword, 'Mínimo 8 caracteres')
  assert.deepEqual(listTenants(s.platform), []) // nothing was created
})

test('administrator email already used: rejected without leaving a file or row', () => {
  const s = setup()
  created(s)
  const r = createTenant(s.platform, input({ name: 'Segundo', adminEmail: 'ADMIN@ensayo.co' }), s.cfg)
  assert.equal(!r.ok && r.fields?.adminEmail, ERR_EMAIL_TAKEN)
  assert.equal(listTenants(s.platform).length, 1)
  assert.ok(!existsSync(join(s.cfg.tenantsDir, 'segundo.db')))
})

test('a failure creating the database leaves the platform clean', () => {
  const s = setup()
  writeFileSync(join(s.dir, 'archivo'), 'x') // the databases folder hangs off a file: it cannot be created
  const cfg = { ...s.cfg, tenantsDir: join(s.dir, 'archivo', 'tenants') }
  assert.throws(() => createTenant(s.platform, input(), cfg))
  assert.deepEqual([s.platform.prepare('SELECT COUNT(*) AS n FROM tenants').get(), s.platform.prepare('SELECT COUNT(*) AS n FROM user_emails').get()].map((r) => (r as { n: number }).n), [0, 0])
  const ok = createTenant(s.platform, input(), s.cfg) // and the creation can be repeated
  assert.ok(ok.ok)
})

test('two restaurants have completely separate data', () => {
  const s = setup()
  const a = created(s, { name: 'Alfa', adminEmail: 'a@x.co' })
  const b = created(s, { name: 'Beta', adminEmail: 'b@x.co' })
  const da = tenantDb(s.platform, a.id)!
  const db = tenantDb(s.platform, b.id)!
  assert.notEqual(a.dbPath, b.dbPath)
  da.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  da.exec(`INSERT INTO bookings (id, type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES (7, '${BookingType.reservation}', '5S', 2, '${BookingStatus.upcoming}', '2026-10-19', '20:00', 'telefono', 1, 1, 1)`)
  da.exec("UPDATE tables SET max_pax = 9 WHERE id = '5S'")
  assert.deepEqual([n(da, 'customers'), n(da, 'bookings')], [1, 1])
  assert.deepEqual([n(db, 'customers'), n(db, 'bookings')], [0, 0])
  assert.equal((db.prepare("SELECT max_pax FROM tables WHERE id = '5S'").get() as { max_pax: number }).max_pax, 4) // its own configuration
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Luis', '3002', 'luis 3002', 0)") // same id, another database
  assert.equal((da.prepare('SELECT name FROM customers WHERE id = 1').get() as { name: string }).name, 'Ana')
  assert.equal((db.prepare('SELECT name FROM customers WHERE id = 1').get() as { name: string }).name, 'Luis')
  assert.equal(tenantDb(s.platform, 999), null)
})

test('edit: name and time zone, the identifier does not change', () => {
  const s = setup()
  const t = created(s)
  const r = updateTenant(s.platform, t.id, { name: 'Ensayo Centro', timezone: 'America/Mexico_City', slug: 'otro' }, 5000)
  assert.ok(r.ok)
  assert.deepEqual(r.ok && [r.tenant.slug, r.tenant.name, r.tenant.timezone, r.tenant.updatedAt], ['ensayo', 'Ensayo Centro', 'America/Mexico_City', 5000])
  const bad = updateTenant(s.platform, t.id, { name: '', timezone: 'Marte/Olimpo' })
  assert.equal(es(!bad.ok ? bad.fields?.name : undefined), 'Escribe el nombre')
  assert.equal(es(!bad.ok ? bad.fields?.timezone : undefined), 'Elige una zona horaria válida (por ejemplo America/Bogota)')
  assert.deepEqual(updateTenant(s.platform, 99, { name: 'x', timezone: 'America/Bogota' }), { ok: false, error: ERR_NO_TENANT })
  assert.equal(getTenant(s.platform, t.id)!.name, 'Ensayo Centro')
})

test('suspending and reactivating keep the data', () => {
  const s = setup()
  const t = created(s)
  const db = tenantDb(s.platform, t.id)!
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  const sus = setTenantStatus(s.platform, t.id, TenantStatus.suspended, 7000)
  assert.deepEqual(sus.ok && [sus.tenant.status, sus.tenant.suspendedAt], [TenantStatus.suspended, 7000])
  assert.equal(n(tenantDb(s.platform, t.id)!, 'customers'), 1)
  const re = setTenantStatus(s.platform, t.id, TenantStatus.active, 8000)
  assert.deepEqual(re.ok && [re.tenant.status, re.tenant.suspendedAt], [TenantStatus.active, null])
  assert.equal(n(tenantDb(s.platform, t.id)!, 'customers'), 1)
  assert.deepEqual(setTenantStatus(s.platform, 99, TenantStatus.suspended), { ok: false, error: ERR_NO_TENANT })
  assert.equal(setTenantStatus(s.platform, t.id, 'borrado' as never).ok, false)
})

test('list: sorted by name with their active users', () => {
  const s = setup()
  const b = created(s, { name: 'beta', adminEmail: 'b@x.co' })
  created(s, { name: 'Alfa', adminEmail: 'a@x.co' })
  tenantDb(s.platform, b.id)!.exec("INSERT INTO users (email, password_hash, role, active) VALUES ('h@x.co', 'x', 'host', 1), ('i@x.co', 'x', 'host', 0)")
  assert.deepEqual(listTenants(s.platform).map((t) => [t.name, t.activeUsers]), [['Alfa', 1], ['beta', 2]]) // the deactivated one does not count
  s.platform.prepare("UPDATE tenants SET db_path = '/no/existe/x.db' WHERE name = 'Alfa'").run()
  assert.equal(listTenants(s.platform)[0].activeUsers, null) // a database that does not open does not break the list
})

test('the open database is reused and can be closed', () => {
  const s = setup()
  const t = created(s)
  assert.equal(openTenantDb(t.dbPath), openTenantDb(t.dbPath))
  closeTenantDb(t.dbPath)
  assert.notEqual(openTenantDb(t.dbPath), undefined)
})

test('configuration: folder next to the existing database or TENANTS_DIR', () => {
  assert.equal(tenantsConfig({ DATABASE_PATH: '/data/app.db' } as NodeJS.ProcessEnv).tenantsDir, '/data/tenants')
  assert.equal(tenantsConfig({ TENANTS_DIR: '/x/t', DATABASE_PATH: '/data/app.db' } as NodeJS.ProcessEnv).tenantsDir, '/x/t')
  assert.equal(tenantsConfig({ TIMEZONE: 'America/Mexico_City' } as NodeJS.ProcessEnv).defaultTimezone, 'America/Mexico_City')
})

test('all creation errors come out at once', () => {
  const s = setup()
  created(s)
  const r = createTenant(s.platform, { name: 'Ensayo', slug: 'Mal Id', timezone: 'Marte/Olimpo', adminEmail: 'admin@ensayo.co', adminPassword: 'corta' }, s.cfg)
  assert.equal(r.ok, false)
  const f = r.ok ? {} : (r.fields ?? {})
  assert.deepEqual(Object.keys(f).sort(), ['adminEmail', 'adminPassword', 'slug', 'timezone'])
  const empty = createTenant(s.platform, {}, s.cfg)
  assert.deepEqual(Object.keys(empty.ok ? {} : (empty.fields ?? {})).sort(), ['adminEmail', 'adminPassword', 'name'])
})
