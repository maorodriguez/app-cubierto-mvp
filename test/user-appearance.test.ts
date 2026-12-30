import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authorizedContext } from '../src/server/access.ts'
import { platformContext, tenantContext } from '../src/server/context.ts'
import { setAdminAppearance, setUserAppearance } from '../src/server/appearance.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createPlatformToken, createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, setUserActive } from '../src/server/tenant-users.ts'
import { bootPlatform } from '../src/server/boot.ts'
import { appearanceCookies, DEFAULT_APPEARANCE, detectAppearance } from '../src/themes/cookies.ts'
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

test('users start with the classic theme following the device', () => {
  const s = setup()
  for (const token of [s.admin, s.host]) {
    const c = tenantContext(s.platform, token)
    assert.deepEqual([c.theme, c.mode], ['classic', 'system'])
  }
})

test('a user saves theme and mode, together or one at a time, and gets them back', () => {
  const s = setup()
  assert.equal(setUserAppearance(s.db, s.adminId, { theme: 'forest', mode: 'dark' }), true)
  let c = tenantContext(s.platform, s.admin)
  assert.deepEqual([c.theme, c.mode], ['forest', 'dark'])
  assert.equal(setUserAppearance(s.db, s.adminId, { mode: 'light' }), true)
  c = tenantContext(s.platform, s.admin)
  assert.deepEqual([c.theme, c.mode], ['forest', 'light'])
  assert.equal(setUserAppearance(s.db, s.adminId, { theme: 'sunset' }), true)
  c = tenantContext(s.platform, s.admin)
  assert.deepEqual([c.theme, c.mode], ['sunset', 'light'])
})

test('each user keeps their own look', () => {
  const s = setup()
  setUserAppearance(s.db, s.adminId, { theme: 'sunset', mode: 'dark' })
  assert.deepEqual([tenantContext(s.platform, s.host).theme, tenantContext(s.platform, s.host).mode], ['classic', 'system'])
})

test('invalid values are refused by the setter and by the database', () => {
  const s = setup()
  assert.equal(setUserAppearance(s.db, s.adminId, { theme: 'neon' as never }), false)
  assert.equal(setUserAppearance(s.db, s.adminId, { mode: 'auto' as never }), false)
  assert.equal(setUserAppearance(s.db, s.adminId, {}), false)
  assert.throws(() => s.db.prepare("UPDATE users SET theme = 'neon' WHERE id = ?").run(s.adminId))
  assert.throws(() => s.db.prepare("UPDATE users SET color_mode = 'auto' WHERE id = ?").run(s.adminId))
  const c = tenantContext(s.platform, s.admin)
  assert.deepEqual([c.theme, c.mode], ['classic', 'system'])
})

test('a nonexistent user cannot be updated', () => {
  const s = setup()
  assert.equal(setUserAppearance(s.db, 9999, { theme: 'ocean' }), false)
})

test('any role may use setAppearance, the host included; a deactivated user cannot', () => {
  const s = setup()
  assert.equal(authorizedContext(s.platform, s.host, 'setAppearance').role, 'host')
  assert.equal(authorizedContext(s.platform, s.admin, 'setAppearance').role, 'admin')
  setUserActive(s.db, s.hostId, false)
  assert.throws(() => authorizedContext(s.platform, s.host, 'setAppearance'), /No autenticado/)
})

test('a platform administrator has their own look', () => {
  const platform = openPlatform(':memory:')
  bootPlatform(platform, { PLATFORM_ADMIN_EMAIL: 'root@x.co', PLATFORM_ADMIN_PASSWORD: 'root-clave-1' } as never)
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const token = createPlatformToken(id)
  assert.deepEqual([platformContext(platform, token).theme, platformContext(platform, token).mode], ['classic', 'system'])
  assert.equal(setAdminAppearance(platform, id, { theme: 'ocean', mode: 'dark' }), true)
  assert.deepEqual([platformContext(platform, token).theme, platformContext(platform, token).mode], ['ocean', 'dark'])
  assert.throws(() => platform.prepare("UPDATE platform_admins SET theme = 'neon' WHERE id = ?").run(id))
  assert.equal(setAdminAppearance(platform, 999, { theme: 'ocean' }), false)
  assert.equal(setAdminAppearance(platform, id, { mode: 'x' as never }), false)
})

test('migration 012 applies on top of an existing database and keeps its data', () => {
  const db = new DatabaseSync(':memory:')
  for (const f of readdirSync('migrations').sort().filter((x) => x < '012')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash, locale) VALUES (1, 'a@x.co', 'x', 'en')")
  db.exec(readFileSync('migrations/012_user_appearance.sql', 'utf8'))
  assert.deepEqual({ ...(db.prepare('SELECT email, locale, theme, color_mode FROM users').get() as object) }, { email: 'a@x.co', locale: 'en', theme: 'classic', color_mode: 'system' })
})

test('a fresh database has the new columns', () => {
  const cols = (db: DatabaseSync, t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
  assert.ok(['theme', 'color_mode'].every((c) => cols(freshDb(), 'users').includes(c)))
  assert.ok(['theme', 'color_mode'].every((c) => cols(openPlatform(':memory:'), 'platform_admins').includes(c)))
})

test('cookies: valid values win, anything else falls back to the defaults', () => {
  assert.deepEqual(detectAppearance('a=1; theme=ocean; mode=dark'), { theme: 'ocean', mode: 'dark' })
  assert.deepEqual(detectAppearance('theme=neon; mode=auto'), DEFAULT_APPEARANCE)
  assert.deepEqual(detectAppearance('theme=forest'), { theme: 'forest', mode: 'system' })
  assert.deepEqual(detectAppearance(undefined), DEFAULT_APPEARANCE)
  assert.deepEqual(detectAppearance(appearanceCookies({ theme: 'sunset', mode: 'light' }).map((c) => c.split(';')[0]).join('; ')), { theme: 'sunset', mode: 'light' })
  assert.match(appearanceCookies(DEFAULT_APPEARANCE)[0], /^theme=classic; Path=\/; Max-Age=31536000; SameSite=Lax$/)
})
