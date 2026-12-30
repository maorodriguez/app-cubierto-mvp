import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPlatform, platformDbPath } from '../src/server/platform-db.ts'
import { loadMigrations, migrate, openDatabase } from '../src/server/migrate.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'

const db = () => openPlatform(':memory:')
const tenant = (d: ReturnType<typeof db>, over: Record<string, unknown> = {}) => {
  const v = { slug: 'ensayo', name: 'Ensayo', timezone: 'America/Bogota', status: TenantStatus.active, db_path: '/data/t/1.db', ...over }
  return d.prepare('INSERT INTO tenants (slug, name, timezone, status, db_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)').run(v.slug, v.name, v.timezone, v.status, v.db_path)
}

test('restaurant: active or suspended status and required name', () => {
  const d = db()
  tenant(d)
  tenant(d, { slug: 'otro', db_path: '/data/t/2.db', status: TenantStatus.suspended })
  assert.throws(() => tenant(d, { slug: 'x3x', db_path: '/a', status: 'borrado' }), /CHECK/)
  assert.throws(() => tenant(d, { slug: 'ok-1', db_path: '/b', name: '' }), /CHECK/)
  assert.throws(() => tenant(d, { slug: 'ok-2', db_path: '/c', name: 'a'.repeat(81) }), /CHECK/)
})

test('identifier: unique and well-formed', () => {
  const d = db()
  tenant(d)
  assert.throws(() => tenant(d, { db_path: '/otra.db' }), /UNIQUE/) // same slug
  assert.throws(() => tenant(d, { slug: 'otro', db_path: '/data/t/1.db' }), /UNIQUE/) // same database
  for (const bad of ['ab', 'a'.repeat(41), 'Ensayo', 'en sayo', 'en_sayo', 'ensayó']) assert.throws(() => tenant(d, { slug: bad, db_path: `/x/${bad}` }), /CHECK/, bad)
  tenant(d, { slug: 'a-1', db_path: '/ok1' })
  tenant(d, { slug: 'a'.repeat(40), db_path: '/ok2' })
})

test('email index: unique, lowercase and with an existing restaurant', () => {
  const d = db()
  d.exec('PRAGMA foreign_keys = ON')
  tenant(d)
  const add = (email: string, t = 1) => d.prepare('INSERT INTO user_emails (email, tenant_id) VALUES (?, ?)').run(email, t)
  add('ana@x.co')
  assert.throws(() => add('ana@x.co'), /UNIQUE|PRIMARY/)
  assert.throws(() => add('Ana2@x.co'), /CHECK/) // uppercase
  assert.throws(() => add(' ana3@x.co'), /CHECK/) // spaces
  assert.throws(() => add(''), /CHECK/)
  assert.throws(() => add('luis@x.co', 99), /FOREIGN/) // nonexistent restaurant
})

test('super-administrator: unique, lowercase email', () => {
  const d = db()
  const add = (email: string) => d.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 1)').run(email, 'h')
  add('root@x.co')
  assert.throws(() => add('root@x.co'), /UNIQUE/)
  assert.throws(() => add('Root2@x.co'), /CHECK/)
})

test('the shared runner migrates the platform and the restaurants and is idempotent', () => {
  const d = db()
  assert.equal((d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, loadMigrations('platform').length)
  migrate(d, loadMigrations('platform')) // second time: no changes
  const t = openDatabase(':memory:', loadMigrations('tenant'))
  assert.equal((t.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, loadMigrations('tenant').length)
  assert.ok(t.prepare("SELECT 1 FROM sqlite_master WHERE name = 'bookings'").get())
  assert.ok(!t.prepare("SELECT 1 FROM sqlite_master WHERE name = 'tenants'").get()) // platform tables do not go in the restaurant
})

test('a failing migration is rolled back and reports the error', () => {
  const t = openDatabase(':memory:', [])
  assert.throws(() => migrate(t, [{ path: '/m/001.sql', sql: 'CREATE TABLE a (x); CREATE TABLE a (y);' }]), /Migration \/m\/001\.sql failed/)
  assert.ok(!t.prepare("SELECT 1 FROM sqlite_master WHERE name = 'a'").get())
})

test('platform path: variable or next to the existing database', () => {
  assert.equal(platformDbPath({ PLATFORM_DB_PATH: '/x/p.db', DATABASE_PATH: '/data/app.db' } as NodeJS.ProcessEnv), '/x/p.db')
  assert.equal(platformDbPath({ DATABASE_PATH: '/data/app.db' } as NodeJS.ProcessEnv), '/data/platform.db')
  assert.equal(platformDbPath({} as NodeJS.ProcessEnv), 'data/platform.db')
})
