import { test, after, mock, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERR_UNAVAILABLE, TenantUnavailableError, endTenantSessions, tenantContext } from '../src/server/context.ts'
import { loginTenant } from '../src/server/auth.ts'
import { ERR_INVALID_LINK, inspectResetToken, passwordResetAnswer, requestPasswordReset, resetPasswordWithToken } from '../src/server/password-reset.ts'
import { exportResponse } from '../src/server/export-http.ts'
import { SESSION_COOKIE, createSessionToken } from '../src/server/session.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { closeTenantDb, createTenant, listTenants, openTenantDb } from '../src/server/tenants.ts'
import { listUsers } from '../src/server/tenant-users.ts'
import { platformLoginOp, tenantDetailOp, userCreateOp } from '../src/server/platform-ops.ts'
import { hashPassword } from '../src/server/password.ts'
import { all, expand, i18n, load, text } from './load-component.ts'
import { tr } from '../src/i18n/core.ts'
import { tenantDb } from './helpers.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

// One restaurant with fake data whose database file is then gone (moved, deleted, bad mount) and not open in this process; `keep` leaves it in place.
function setup({ keep = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const tenantsDir = join(dir, 'tenants')
  const r = createTenant(platform, { name: 'Alfa', adminEmail: 'a@alfa.co', adminPassword: 'secreto123' }, { tenantsDir, defaultTimezone: 'America/Bogota' })
  assert.ok(r.ok)
  const token = createSessionToken(listUsers(openTenantDb(r.tenant.dbPath))[0].id, r.tenant.id)
  if (keep) return { platform, tenant: r.tenant, tenantsDir, token }
  closeTenantDb(r.tenant.dbPath)
  rmSync(tenantsDir, { recursive: true }) // the folder too: an unmounted volume takes it along
  return { platform, tenant: r.tenant, tenantsDir, token }
}

function platformToken(platform: ReturnType<typeof openPlatform>) {
  platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, 1)').run('root@x.co', hashPassword('rootroot1'))
  const admin = platformLoginOp(platform, { email: 'root@x.co', password: 'rootroot1' })
  assert.ok(admin.ok)
  return admin.token
}

test('missing database: a signed-in staff request answers "unavailable", logs it and creates nothing', () => {
  const s = setup()
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.throws(() => tenantContext(s.platform, s.token), TenantUnavailableError)
    const res = exportResponse(s.platform, new Request('http://x/api/export/customers', { headers: { cookie: `${SESSION_COOKIE}=${s.token}` } }), 'exportCustomers')
    assert.equal(res.status, 503)
    assert.ok(errors.mock.calls.some((c) => String(c.arguments[0]).includes(s.tenant.slug)))
    assert.ok(!existsSync(s.tenantsDir))
  } finally {
    errors.mock.restore()
  }
})

test('missing database: no other request creates it (sign-in, sign-out, password recovery, platform panel)', async () => {
  const requests: [string, (s: ReturnType<typeof setup>) => unknown][] = [
    ['sign-in', (s) => loginTenant(s.platform, { email: 'a@alfa.co', password: 'secreto123' })],
    ['sign-out', (s) => endTenantSessions(s.platform, s.token)],
    ['password recovery', (s) => requestPasswordReset(s.platform, 'a@alfa.co', Date.now(), { mailer: { send: async () => {} }, appUrl: 'http://x', log: () => {} })],
    ['platform list', (s) => listTenants(s.platform)],
    ['platform restaurant detail and users', (s) => tenantDb(s.platform, s.tenant.id)],
  ]
  const errors = mock.method(console, 'error', () => {})
  const created: string[] = []
  try {
    for (const [name, request] of requests) {
      const s = setup()
      try {
        await request(s)
      } catch {
        // refusing is fine here: what matters is that nothing was created
      }
      if (existsSync(s.tenantsDir)) created.push(name)
      closeTenantDb(s.tenant.dbPath)
    }
  } finally {
    errors.mock.restore()
  }
  assert.deepEqual(created, [])
})

test('missing database: a file removed while open is not served any more, and is opened afresh once it is back', () => {
  const s = setup({ keep: true })
  const before = tenantContext(s.platform, s.token).db
  renameSync(s.tenantsDir, `${s.tenantsDir}-away`)
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.throws(() => tenantContext(s.platform, s.token), TenantUnavailableError)
    assert.throws(() => before.prepare('SELECT 1'), /not open/) // the stale connection is closed: nothing more is written to the old file
    assert.ok(!existsSync(s.tenantsDir))
  } finally {
    errors.mock.restore()
  }
  renameSync(`${s.tenantsDir}-away`, s.tenantsDir)
  assert.equal(listUsers(tenantContext(s.platform, s.token).db).length, 1)
  closeTenantDb(s.tenant.dbPath)
})

test('missing database: a platform user action answers "unavailable", logs it and creates nothing', () => {
  const s = setup()
  const admin = platformToken(s.platform)
  const errors = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(userCreateOp(s.platform, admin, s.tenant.id, {}), { ok: false, error: ERR_UNAVAILABLE })
    assert.ok(errors.mock.calls.some((c) => String(c.arguments[0]).includes('restaurant alfa')))
    assert.ok(!existsSync(s.tenantsDir))
  } finally {
    errors.mock.restore()
  }
})

const logged = (t: TestContext) => {
  const errors = t.mock.method(console, 'error', () => {})
  return () => {
    const lines = errors.mock.calls.map((c) => String(c.arguments[0]))
    errors.mock.resetCalls()
    return lines
  }
}

test('missing database: the platform restaurant page answers "unavailable", logs it and creates nothing', (t) => {
  const s = setup()
  const admin = platformToken(s.platform)
  const lines = logged(t)
  assert.deepEqual(tenantDetailOp(s.platform, admin, s.tenant.id), { ok: false, error: ERR_UNAVAILABLE })
  assert.match(lines().join(), /^\[db\] could not open the database of restaurant alfa: Missing database file/)
  assert.equal(tenantDetailOp(s.platform, admin, 999), null)
  assert.ok(!existsSync(s.tenantsDir))
})

test('missing database: sign-in, sign-out and password recovery answer and log it', async (t) => {
  const s = setup()
  const lines = logged(t)
  const now = Date.now()
  assert.deepEqual(loginTenant(s.platform, { email: 'a@alfa.co', password: 'secreto123' }), { ok: false, error: ERR_UNAVAILABLE })
  assert.match(lines().join(), /^\[db\] could not open the database of restaurant alfa/)

  assert.equal(endTenantSessions(s.platform, s.token), true) // this device signs out anyway
  assert.match(lines().join(), /^\[auth\] could not end the sessions of a user of restaurant alfa/)

  const sent: unknown[] = []
  const deps = { mailer: { send: async (m: unknown) => void sent.push(m) }, appUrl: 'http://x', log: (line: string) => console.error(line) }
  assert.deepEqual(passwordResetAnswer(s.platform, 'a@alfa.co', now, deps), { ok: true })
  await requestPasswordReset(s.platform, 'a@alfa.co', now, deps)
  const asked = lines()
  assert.equal(asked.length, 2)
  asked.forEach((l) => assert.match(l, /^\[auth\] could not look up a recovery request in restaurant alfa/))
  assert.equal(sent.length, 0)
  assert.ok(!existsSync(s.tenantsDir))
})

test('missing database: a valid recovery link answers "unavailable", not "invalid link", and works once the file is back', async (t) => {
  const s = setup({ keep: true })
  const now = Date.now()
  const token = 'fake-recovery-token'
  await requestPasswordReset(s.platform, 'a@alfa.co', now, { mailer: { send: async () => {} }, appUrl: 'http://x', newToken: () => token })
  renameSync(s.tenantsDir, `${s.tenantsDir}-away`)
  const lines = logged(t)
  assert.equal(inspectResetToken(s.platform, token, now), true)
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'secreto456' }, now), { ok: false, error: ERR_UNAVAILABLE })
  const checked = lines()
  assert.equal(checked.length, 2)
  checked.forEach((l) => assert.match(l, /^\[auth\] could not check a recovery link of restaurant alfa/))
  assert.ok(!existsSync(s.tenantsDir))
  renameSync(`${s.tenantsDir}-away`, s.tenantsDir)
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'secreto456' }, now), { ok: true })
  closeTenantDb(s.tenant.dbPath)
})

test('missing database: a file that goes between the check and the open is not created', (t) => {
  const s = setup()
  fs.mkdirSync(s.tenantsDir)
  // The check still sees the file that the open no longer finds.
  t.mock.method(fs, 'existsSync', () => true)
  syncBuiltinESMExports()
  try {
    assert.throws(() => openTenantDb(s.tenant.dbPath), /unable to open database/)
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
  assert.deepEqual(fs.readdirSync(s.tenantsDir), [])
})

test('missing database: the restaurant page renders the "unavailable" message and the way back, not the users', async (t) => {
  const s = setup()
  const admin = platformToken(s.platform)
  logged(t)
  const detail = tenantDetailOp(s.platform, admin, s.tenant.id)
  const { Route } = await load<any>('src/routes/_platform.platform.restaurants.$id.tsx', ['Route'], {
    createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => detail }),
    useT: i18n('es'),
    UsersPanel: 'users-panel',
  })
  const page = expand(Route.component())
  assert.equal(text(all(page, (e) => e.props.role === 'alert')), tr('es', ERR_UNAVAILABLE))
  assert.deepEqual(all(page, (e) => e.props.to !== undefined).map((e) => e.props.to), ['/platform'])
  assert.equal(all(page, (e) => e.type === 'users-panel').length, 0)
})

test('missing database: opening it does not create its folder either', (t) => {
  const s = setup()
  t.mock.method(fs, 'existsSync', () => true) // past the check, straight to the open
  syncBuiltinESMExports()
  try {
    assert.throws(() => openTenantDb(s.tenant.dbPath), /unable to open database/)
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
  assert.ok(!existsSync(s.tenantsDir))
})

test('a recovery link whose query fails on an open database reads as an invalid link and logs why', async (t) => {
  const s = setup({ keep: true })
  const now = Date.now()
  const token = 'fake-recovery-token'
  await requestPasswordReset(s.platform, 'a@alfa.co', now, { mailer: { send: async () => {} }, appUrl: 'http://x', newToken: () => token })
  openTenantDb(s.tenant.dbPath).exec('ALTER TABLE users RENAME TO users_away')
  const lines = logged(t)
  assert.equal(inspectResetToken(s.platform, token, now), false)
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'secreto456' }, now), { ok: false, error: ERR_INVALID_LINK })
  const checked = lines()
  assert.equal(checked.length, 2)
  checked.forEach((l) => assert.match(l, /^\[auth\] could not check a recovery link of restaurant alfa: no such table/))
  closeTenantDb(s.tenant.dbPath)
})
