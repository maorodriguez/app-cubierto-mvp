import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authorizedContext } from '../src/server/access.ts'
import { platformContext, tenantContext } from '../src/server/context.ts'
import { setAdminLocale, setUserLocale } from '../src/server/locale.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createPlatformToken, createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, setUserActive } from '../src/server/tenant-users.ts'
import { bootPlatform } from '../src/server/boot.ts'
import { freshDb, tenantDb } from './helpers.ts'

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
  const tenantId = t.ok ? t.tenant.id : 0
  const db = tenantDb(platform, tenantId)!
  const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@alfa.co'").get() as { id: number }).id
  const h = createUser(platform, tenantId, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  const hostId = h.ok ? h.user.id : 0
  return { platform, db, tenantId, adminId, hostId, admin: createSessionToken(adminId, tenantId), host: createSessionToken(hostId, tenantId) }
}

test('users start in Spanish', () => {
  const s = setup()
  assert.equal(tenantContext(s.platform, s.admin).locale, 'es')
  assert.equal(tenantContext(s.platform, s.host).locale, 'es')
})

test('a user saves their language and it comes back in the next context', () => {
  const s = setup()
  assert.equal(setUserLocale(s.db, s.adminId, 'en'), true)
  assert.equal(tenantContext(s.platform, s.admin).locale, 'en')
  assert.equal(setUserLocale(s.db, s.adminId, 'es'), true)
  assert.equal(tenantContext(s.platform, s.admin).locale, 'es')
})

test('each user keeps their own language', () => {
  const s = setup()
  setUserLocale(s.db, s.adminId, 'en')
  assert.equal(tenantContext(s.platform, s.admin).locale, 'en')
  assert.equal(tenantContext(s.platform, s.host).locale, 'es')
})

test('the database refuses any other value and the setter ignores it', () => {
  const s = setup()
  assert.throws(() => s.db.prepare("UPDATE users SET locale = 'fr' WHERE id = ?").run(s.adminId))
  assert.equal(setUserLocale(s.db, s.adminId, 'fr' as never), false)
  assert.equal(tenantContext(s.platform, s.admin).locale, 'es')
})

test('a nonexistent user cannot be updated', () => {
  const s = setup()
  assert.equal(setUserLocale(s.db, 9999, 'en'), false)
})

test('any role may use setLocale, the host included', () => {
  const s = setup()
  assert.equal(authorizedContext(s.platform, s.host, 'setLocale').role, 'host')
  assert.equal(authorizedContext(s.platform, s.admin, 'setLocale').role, 'admin')
})

test('a deactivated user cannot use setLocale (unauthenticated)', () => {
  const s = setup()
  setUserActive(s.db, s.hostId, false)
  assert.throws(() => authorizedContext(s.platform, s.host, 'setLocale'), /No autenticado/)
})

test('a platform administrator has their own language', () => {
  const platform = openPlatform(':memory:')
  bootPlatform(platform, { PLATFORM_ADMIN_EMAIL: 'root@x.co', PLATFORM_ADMIN_PASSWORD: 'root-clave-1' } as never)
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const token = createPlatformToken(id)
  assert.equal(platformContext(platform, token).locale, 'es')
  assert.equal(setAdminLocale(platform, id, 'en'), true)
  assert.equal(platformContext(platform, token).locale, 'en')
  assert.throws(() => platform.prepare("UPDATE platform_admins SET locale = 'fr' WHERE id = ?").run(id))
  assert.equal(setAdminLocale(platform, 999, 'en'), false)
})

test('migration 011 applies on top of an existing database and keeps its data', () => {
  const db = new DatabaseSync(':memory:')
  const files = readdirSync('migrations').sort()
  for (const f of files.filter((x) => x < '011')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO notifications (type, title, body, actor, created_at) VALUES ('reserva.creada', 'T', 'B', 'A', 1)")
  db.exec("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('horario', 'cambio', 1, 1)")
  db.exec(readFileSync('migrations/011_user_locale.sql', 'utf8'))
  assert.deepEqual({ ...(db.prepare('SELECT locale FROM users').get() as object) }, { locale: 'es' })
  const n = db.prepare('SELECT title, body, key, params FROM notifications').get() as Record<string, unknown>
  assert.deepEqual({ ...n }, { title: 'T', body: 'B', key: null, params: null })
  const l = db.prepare('SELECT action, key, params FROM config_log').get() as Record<string, unknown>
  assert.deepEqual({ ...l }, { action: 'cambio', key: null, params: null })
})

test('a fresh database has the new columns', () => {
  const db = freshDb()
  const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
  assert.ok(cols('users').includes('locale'))
  assert.ok(cols('notifications').includes('key') && cols('notifications').includes('params'))
  assert.ok(cols('config_log').includes('key') && cols('config_log').includes('params'))
})
