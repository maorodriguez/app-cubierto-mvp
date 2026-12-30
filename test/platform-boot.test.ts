import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_ADMIN, bootPlatform } from '../src/server/boot.ts'
import { LOGIN_PASSWORD_MAX } from '../src/server/login-throttle.ts'
import { loginPlatform, loginTenant } from '../src/server/auth.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { tryPlatformContext } from '../src/server/context.ts'
import { createPlatformToken } from '../src/server/session.ts'
import { hashPassword } from '../src/server/password.ts'
import { openTenantDb } from '../src/server/tenants.ts'
import { BookingStatus, BookingType, TenantStatus } from '../src/lib/stored-values.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(d)
  return d
}
// NODE_ENV defaults to 'test' (dev defaults allowed); production-like cases override it.
const env = (over: Record<string, string> = {}) => ({ NODE_ENV: 'test', ...over }) as unknown as NodeJS.ProcessEnv

// A single-restaurant database as version 9 left it (no role or status in users), with data.
function legacyDb(path: string, users: [string, string][]) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON')
  const files = readdirSync('migrations').sort()
  for (const f of files.slice(0, 9)) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec('PRAGMA user_version = 9')
  for (const [email, pass] of users) db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(email, hashPassword(pass))
  if (users.length > 0) {
    db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
    db.exec(`INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES ('${BookingType.reservation}', '5S', 2, '${BookingStatus.upcoming}', '2026-10-19', '20:00', 'telefono', 1, 1, 1)`)
  }
  db.close()
}
const count = (db: DatabaseSync, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n

test('fresh install: only the super-administrator, no restaurants', () => {
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const r = bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'app.db'), PLATFORM_ADMIN_EMAIL: ' Root@X.co ', PLATFORM_ADMIN_PASSWORD: 'rootroot1' }))
  assert.deepEqual([r.adminCreated, r.imported, r.migrated], [true, null, 0])
  assert.equal(count(platform, 'tenants'), 0)
  assert.equal(loginPlatform(platform, { email: 'root@x.co', password: 'rootroot1' }).ok, true)
  assert.ok(!existsSync(join(dir, 'app.db'))) // no restaurant database is created
})

test('import: the existing database becomes the first restaurant with its data and users as active administrators', () => {
  const dir = tmp()
  const path = join(dir, 'app.db')
  legacyDb(path, [['Admin@Ensayo.co', 'secreto123'], ['host@ensayo.co', 'clave12345']])
  const platform = openPlatform(':memory:')
  const r = bootPlatform(platform, env({ DATABASE_PATH: path, DEFAULT_TENANT_NAME: 'Ensayo', TIMEZONE: 'America/Mexico_City', PLATFORM_ADMIN_EMAIL: 'root@x.co', PLATFORM_ADMIN_PASSWORD: 'rootroot1' }))
  assert.deepEqual(r.imported && [r.imported.slug, r.imported.users], ['ensayo', 2])
  const t = platform.prepare('SELECT slug, name, timezone, status, db_path FROM tenants').get() as { slug: string; name: string; timezone: string; status: string; db_path: string }
  assert.deepEqual({ ...t }, { slug: 'ensayo', name: 'Ensayo', timezone: 'America/Mexico_City', status: TenantStatus.active, db_path: path }) // points to the same file
  const db = openTenantDb(path)
  assert.deepEqual([count(db, 'customers'), count(db, 'bookings')], [1, 1]) // data intact
  assert.deepEqual(db.prepare('SELECT role, active FROM users').all().map((u) => ({ ...u })), [{ role: 'admin', active: 1 }, { role: 'admin', active: 1 }])
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, readdirSync('migrations').length) // migrated to 010
  // users log in with the same credentials (the email is indexed normalized)
  const login = loginTenant(platform, { email: 'admin@ensayo.co', password: 'secreto123' })
  assert.deepEqual(login.ok && login.tenantId, r.imported?.tenantId)
  assert.equal(loginTenant(platform, { email: 'HOST@ensayo.co', password: 'clave12345' }).ok, true)
})

test('restarting repeats nothing', () => {
  const dir = tmp()
  const path = join(dir, 'app.db')
  legacyDb(path, [['a@x.co', 'secreto123']])
  const platform = openPlatform(':memory:')
  const e = env({ DATABASE_PATH: path, PLATFORM_ADMIN_EMAIL: 'root@x.co', PLATFORM_ADMIN_PASSWORD: 'rootroot1' })
  bootPlatform(platform, e)
  const again = bootPlatform(platform, e)
  assert.deepEqual([again.adminCreated, again.imported, again.migrated], [false, null, 1])
  assert.deepEqual([count(platform, 'tenants'), count(platform, 'platform_admins'), count(platform, 'user_emails')], [1, 1, 1])
})

test('a platform with restaurants does not import the existing database again', () => {
  const dir = tmp()
  const path = join(dir, 'app.db')
  const platform = openPlatform(':memory:')
  platform.prepare("INSERT INTO tenants (slug, name, timezone, db_path, created_at, updated_at) VALUES ('otro', 'Otro', 'America/Bogota', ?, 1, 1)").run(join(dir, 'tenants', 'otro.db'))
  openTenantDb(join(dir, 'tenants', 'otro.db'), { create: true })
  legacyDb(path, [['a@x.co', 'secreto123']])
  const r = bootPlatform(platform, env({ DATABASE_PATH: path }))
  assert.equal(r.imported, null)
  assert.equal(count(platform, 'tenants'), 1)
})

test('migrates all restaurant databases and fails if one is missing', () => {
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const add = (slug: string) => platform.prepare("INSERT INTO tenants (slug, name, timezone, db_path, created_at, updated_at) VALUES (?, ?, 'America/Bogota', ?, 1, 1)").run(slug, slug, join(dir, `${slug}.db`))
  legacyDb(join(dir, 'uno.db'), [['u@x.co', 'secreto123']])
  add('uno')
  const r = bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'ninguna.db') }))
  assert.equal(r.migrated, 1)
  assert.equal((openTenantDb(join(dir, 'uno.db')).prepare('PRAGMA user_version').get() as { user_version: number }).user_version, readdirSync('migrations').length)
  add('falta')
  assert.throws(() => bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'ninguna.db') })), /Missing database of restaurant "falta"/)
  assert.ok(!existsSync(join(dir, 'falta.db'))) // an empty database is not silently created
})

test('reconciles the index: removes emails whose user no longer exists', () => {
  const dir = tmp()
  const path = join(dir, 'app.db')
  legacyDb(path, [['a@x.co', 'secreto123']])
  const platform = openPlatform(':memory:')
  const e = env({ DATABASE_PATH: path })
  bootPlatform(platform, e)
  const id = (platform.prepare('SELECT id FROM tenants').get() as { id: number }).id
  platform.prepare("INSERT INTO user_emails (email, tenant_id) VALUES ('fantasma@x.co', ?)").run(id)
  const r = bootPlatform(platform, e)
  assert.equal(r.reconciled, 1)
  assert.deepEqual(platform.prepare('SELECT email FROM user_emails').all().map((x) => (x as { email: string }).email), ['a@x.co'])
})

test('super-administrator variables: required in production and defaulted in development', () => {
  const dir = tmp()
  const prod = (over: Record<string, string> = {}) => env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), ...over })
  assert.throws(() => bootPlatform(openPlatform(':memory:'), prod()), /PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD/)
  assert.throws(() => bootPlatform(openPlatform(':memory:'), prod({ PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'corta' })), /at least 8/)
  assert.equal(bootPlatform(openPlatform(':memory:'), prod({ PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' })).adminCreated, true)
  const tooLong = 'x'.repeat(LOGIN_PASSWORD_MAX + 1) // would be refused by sign-in
  assert.throws(() => bootPlatform(openPlatform(':memory:'), prod({ PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: tooLong })), /at most 500/)
  assert.throws(() => bootPlatform(openPlatform(':memory:'), env({ DATABASE_PATH: join(dir, 'z.db'), PLATFORM_ADMIN_PASSWORD: tooLong })), /at most 500/)
  const edge = openPlatform(':memory:')
  bootPlatform(edge, prod({ PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'x'.repeat(LOGIN_PASSWORD_MAX) }))
  assert.equal(loginPlatform(edge, { email: 'r@x.co', password: 'x'.repeat(LOGIN_PASSWORD_MAX) }).ok, true)
  const dev = openPlatform(':memory:')
  bootPlatform(dev, env({ DATABASE_PATH: join(dir, 'y.db') }))
  assert.equal(loginPlatform(dev, DEV_ADMIN).ok, true) // default in development
})

test('production-like boot (production, unset or unknown NODE_ENV) creates no default super-admin', () => {
  const dir = tmp()
  for (const NODE_ENV of ['production', 'staging', '']) {
    const platform = openPlatform(':memory:')
    const e = { DATABASE_PATH: join(dir, 'x.db'), ...(NODE_ENV ? { NODE_ENV } : {}) } as unknown as NodeJS.ProcessEnv
    assert.throws(() => bootPlatform(platform, e), /PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD/)
    assert.equal(count(platform, 'platform_admins'), 0)
    bootPlatform(platform, { ...e, PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' })
    assert.equal(count(platform, 'platform_admins'), 1)
    assert.equal(loginPlatform(platform, DEV_ADMIN).ok, false)
  }
})

test('an imported database without users does not break startup', () => {
  const dir = tmp()
  const path = join(dir, 'app.db')
  legacyDb(path, [])
  const platform = openPlatform(':memory:')
  const r = bootPlatform(platform, env({ DATABASE_PATH: path }))
  assert.deepEqual(r.imported && r.imported.users, 0)
  assert.equal(count(platform, 'user_emails'), 0)
})

test('production-like boot with an existing super-admin needs no admin variables and creates none', () => {
  const dir = tmp()
  const platform = openPlatform(':memory:')
  bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' }))
  const r = bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db') }))
  assert.equal(r.adminCreated, false)
  assert.equal(count(platform, 'platform_admins'), 1)
})

test('production-like boot refuses a leftover default super-admin when no admin variables are set, saying how to recover', () => {
  const dir = tmp()
  const platform = openPlatform(':memory:')
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') })) // a dev start created DEV_ADMIN
  assert.equal(loginPlatform(platform, DEV_ADMIN).ok, true)
  for (const NODE_ENV of ['production', 'staging', '']) {
    const e = { DATABASE_PATH: join(dir, 'x.db'), ...(NODE_ENV ? { NODE_ENV } : {}) } as unknown as NodeJS.ProcessEnv
    assert.throws(() => bootPlatform(platform, e), /platform@example\.com.*public default password.*set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD/)
  }
  assert.equal(loginPlatform(platform, DEV_ADMIN).ok, true) // a refused boot changes nothing
  const prod = { NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' }
  // renamed or re-passworded, the row no longer counts as the default
  platform.prepare('UPDATE platform_admins SET password_hash = ? WHERE email = ?').run(hashPassword('otra-clave-1'), DEV_ADMIN.email)
  assert.equal(bootPlatform(platform, env(prod)).adminCreated, false)
  // dev and test keep booting with it
  const dev = openPlatform(':memory:')
  bootPlatform(dev, env({ DATABASE_PATH: join(dir, 'x.db') }))
  assert.doesNotThrow(() => bootPlatform(dev, env({ DATABASE_PATH: join(dir, 'x.db') })))
})

test('production-like boot rotates a leftover default super-admin to PLATFORM_ADMIN_*', () => {
  const dir = tmp()
  const prod = { NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: ' Root@X.co ', PLATFORM_ADMIN_PASSWORD: 'larga-clave' }
  const platform = openPlatform(':memory:')
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') })) // DEV_ADMIN row
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const r = bootPlatform(platform, env(prod))
  assert.equal(r.adminCreated, false)
  assert.equal(count(platform, 'platform_admins'), 1)
  assert.equal((platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id, id) // same row, so references to it stay valid
  assert.equal(loginPlatform(platform, DEV_ADMIN).ok, false)
  assert.equal(loginPlatform(platform, { email: 'root@x.co', password: 'larga-clave' }).ok, true)
  assert.doesNotThrow(() => bootPlatform(platform, env({ ...prod, PLATFORM_ADMIN_EMAIL: '', PLATFORM_ADMIN_PASSWORD: '' }))) // and the next start needs nothing
})

test('production-like boot neutralizes every leftover default admin, whatever its email', () => {
  const dir = tmp()
  const platform = openPlatform(':memory:')
  for (const email of ['platform@example.com', 'second@x.co']) platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 0)').run(email, hashPassword(DEV_ADMIN.password))
  platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 0)').run('safe@x.co', hashPassword('clave-segura-1'))
  const base = { NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db') }
  assert.throws(() => bootPlatform(platform, env(base)), /second@x\.co/) // not only platform@example.com
  bootPlatform(platform, env({ ...base, PLATFORM_ADMIN_EMAIL: 'safe@x.co', PLATFORM_ADMIN_PASSWORD: 'otra-clave-2' })) // the configured email already belongs to a safe admin
  for (const email of ['platform@example.com', 'second@x.co']) assert.equal(loginPlatform(platform, { email, password: DEV_ADMIN.password }).ok, false)
  assert.equal(loginPlatform(platform, { email: 'safe@x.co', password: 'clave-segura-1' }).ok, true) // its own password is untouched
  assert.equal(count(platform, 'platform_admins'), 3)
})

test('production-like boot rejects the public default password given through PLATFORM_ADMIN_PASSWORD', () => {
  const dir = tmp()
  const e = env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: DEV_ADMIN.password })
  const fresh = openPlatform(':memory:')
  assert.throws(() => bootPlatform(fresh, e), /PLATFORM_ADMIN_PASSWORD is the public default password/)
  assert.equal(count(fresh, 'platform_admins'), 0)
  const leftover = openPlatform(':memory:')
  bootPlatform(leftover, env({ DATABASE_PATH: join(dir, 'x.db') }))
  assert.throws(() => bootPlatform(leftover, e), /PLATFORM_ADMIN_PASSWORD is the public default password/)
  assert.equal(loginPlatform(leftover, DEV_ADMIN).ok, true)
})

test('rotating a leftover default super-admin ends the platform sessions opened with the old password', () => {
  process.env.SESSION_SECRET ??= 'a'.repeat(32)
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const t0 = Date.now()
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') }), t0) // DEV_ADMIN row
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const old = createPlatformToken(id, t0 + 1000) // signed in with platform1234
  assert.equal(tryPlatformContext(platform, old, t0 + 2000)?.adminId, id)
  bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' }), t0 + 3000)
  assert.equal(tryPlatformContext(platform, old, t0 + 4000), null) // same row id, same secret, but opened before the rotation
  assert.equal(tryPlatformContext(platform, createPlatformToken(id, t0 + 4000), t0 + 5000)?.adminId, id) // a new sign-in works
})

test('rotation also ends the sessions of the other neutralized default admins, and leaves a safe admin signed in', () => {
  process.env.SESSION_SECRET ??= 'a'.repeat(32)
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const t0 = Date.now()
  const add = (email: string, pass: string) => Number(platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 0)').run(email, hashPassword(pass)).lastInsertRowid)
  const [a, b, safe] = [add('platform@example.com', DEV_ADMIN.password), add('second@x.co', DEV_ADMIN.password), add('safe@x.co', 'clave-segura-1')]
  const tokens = [a, b, safe].map((id) => createPlatformToken(id, t0 + 1000))
  bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'safe@x.co', PLATFORM_ADMIN_PASSWORD: 'otra-clave-2' }), t0 + 3000)
  assert.equal(tryPlatformContext(platform, tokens[0], t0 + 4000), null)
  assert.equal(tryPlatformContext(platform, tokens[1], t0 + 4000), null)
  assert.equal(tryPlatformContext(platform, tokens[2], t0 + 4000)?.adminId, safe) // its password was never the default
})

test('only a production-like rotation stamps the validity: dev/test boot and a production boot with nothing to rotate keep every session', () => {
  process.env.SESSION_SECRET ??= 'a'.repeat(32)
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const t0 = Date.now()
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') }), t0)
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  const tok = createPlatformToken(id, t0 + 1000)
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') }), t0 + 3000) // another dev start
  assert.equal(tryPlatformContext(platform, tok, t0 + 4000)?.adminId, id)
  platform.prepare('UPDATE platform_admins SET password_hash = ?').run(hashPassword('clave-segura-1')) // password already changed by hand
  bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db') }), t0 + 5000) // nothing to rotate
  assert.equal(tryPlatformContext(platform, tok, t0 + 6000)?.adminId, id)
})

test('migration 006 applies on top of an existing platform database and keeps every admin session valid', () => {
  const platform = new DatabaseSync(':memory:')
  for (const f of readdirSync('platform-migrations').sort().filter((x) => x < '006')) platform.exec(readFileSync(`platform-migrations/${f}`, 'utf8'))
  platform.exec("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'a@x.co', 'x', 0)")
  platform.exec(readFileSync('platform-migrations/006_admin_session_validity.sql', 'utf8'))
  assert.equal((platform.prepare('SELECT sessions_valid_after AS v FROM platform_admins').get() as { v: number }).v, 0)
  process.env.SESSION_SECRET ??= 'a'.repeat(32)
  assert.equal(tryPlatformContext(platform, createPlatformToken(1, Date.now() - 3600_000))?.adminId, 1)
})

test('production-like boot refuses a PLATFORM_ADMIN_PASSWORD over the sign-in cap, also when it would rotate a leftover default admin', () => {
  const dir = tmp()
  const prod = { NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'a'.repeat(LOGIN_PASSWORD_MAX + 1) }
  const platform = openPlatform(':memory:')
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') })) // DEV_ADMIN row
  assert.throws(() => bootPlatform(platform, env(prod)), /at most 500 characters/)
  assert.equal(loginPlatform(platform, DEV_ADMIN).ok, true) // nothing was rotated to a password that could never sign in
  assert.doesNotThrow(() => bootPlatform(openPlatform(':memory:'), env({ ...prod, PLATFORM_ADMIN_PASSWORD: 'a'.repeat(LOGIN_PASSWORD_MAX) })))
})

test('a platform session opened at the very instant of the rotation stays valid, one opened a millisecond earlier does not', () => {
  process.env.SESSION_SECRET ??= 'a'.repeat(32)
  const dir = tmp()
  const platform = openPlatform(':memory:')
  const t0 = Date.now()
  bootPlatform(platform, env({ DATABASE_PATH: join(dir, 'x.db') }), t0)
  const id = (platform.prepare('SELECT id FROM platform_admins').get() as { id: number }).id
  bootPlatform(platform, env({ NODE_ENV: 'production', DATABASE_PATH: join(dir, 'x.db'), PLATFORM_ADMIN_EMAIL: 'r@x.co', PLATFORM_ADMIN_PASSWORD: 'larga-clave' }), t0 + 3000)
  assert.equal(tryPlatformContext(platform, createPlatformToken(id, t0 + 2999), t0 + 4000), null)
  assert.equal(tryPlatformContext(platform, createPlatformToken(id, t0 + 3000), t0 + 4000)?.adminId, id)
})
