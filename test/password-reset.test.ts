import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { loginTenant } from '../src/server/auth.ts'
import { tryTenantContext } from '../src/server/context.ts'
import { createPlatformToken, createSessionToken } from '../src/server/session.ts'
import { userDeleteOp, userPasswordOp } from '../src/server/platform-ops.ts'
import { createMailer, mailConfig, type Mail } from '../src/server/mailer.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { inspectResetToken, passwordResetAnswer, requestPasswordReset, resetPasswordWithToken, RESET_TTL_MS } from '../src/server/password-reset.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser, setUserActive } from '../src/server/tenant-users.ts'
import { tenantThrottle } from '../src/server/login-throttle.ts'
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
  const h = createUser(platform, tenantId, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  const sent: Mail[] = []
  const deps = { mailer: { send: async (m: Mail) => void sent.push(m) }, appUrl: 'https://app.example.com', log: () => {} }
  const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@alfa.co'").get() as { id: number }).id
  return { platform, db, tenantId, adminId, hostId: h.ok ? h.user.id : 0, sent, deps }
}

const T0 = 10_000_000
const tokenOf = (m: Mail) => decodeURIComponent(m.text.match(/token=([^\s]+)/)![1])

test('a known email gets one message with a link built from APP_URL; the page text names the restaurant', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'Admin@Alfa.co ', T0, s.deps)
  assert.equal(s.sent.length, 1)
  assert.equal(s.sent[0].to, 'admin@alfa.co')
  assert.match(s.sent[0].text, /https:\/\/app\.example\.com\/reset-password\?token=/)
  assert.match(s.sent[0].text, /Alfa/)
})

test('unknown, suspended and deactivated emails send nothing', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'nadie@x.co', T0, s.deps)
  setUserActive(s.db, s.hostId, false)
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  setTenantStatus(s.platform, s.tenantId, TenantStatus.suspended)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  assert.equal(s.sent.length, 0)
  assert.equal((s.platform.prepare('SELECT COUNT(*) AS n FROM password_resets').get() as { n: number }).n, 0)
})

test('the fourth request in an hour sends nothing; after the hour it works again', async () => {
  const s = setup()
  for (let i = 0; i < 4; i++) await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + i, s.deps)
  assert.equal(s.sent.length, 3)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + RESET_TTL_MS + 10, s.deps)
  assert.equal(s.sent.length, 4)
})

test('the link expires after an hour', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  assert.ok(inspectResetToken(s.platform, token, T0 + RESET_TTL_MS - 1))
  assert.ok(!inspectResetToken(s.platform, token, T0 + RESET_TTL_MS))
  const res = resetPasswordWithToken(s.platform, { token, password: 'nueva-clave-1' }, T0 + RESET_TTL_MS)
  assert.equal(res.ok, false)
})

test('the link works once', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'nueva-clave-1' }, T0 + 1), { ok: true })
  assert.equal(resetPasswordWithToken(s.platform, { token, password: 'otra-clave-22' }, T0 + 2).ok, false)
  assert.ok(!inspectResetToken(s.platform, token, T0 + 2))
})

test('a newer request invalidates the older link', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + 1, s.deps)
  const [first, second] = s.sent.map(tokenOf)
  assert.ok(!inspectResetToken(s.platform, first, T0 + 2))
  assert.ok(inspectResetToken(s.platform, second, T0 + 2))
})

test('a short password is refused and the link stays valid', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  const res = resetPasswordWithToken(s.platform, { token, password: 'corta' }, T0 + 1)
  assert.equal(res.ok, false)
  assert.ok(inspectResetToken(s.platform, token, T0 + 2))
})

test('after the reset the old password fails and the new one signs in', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  assert.deepEqual(resetPasswordWithToken(s.platform, { token: tokenOf(s.sent[0]), password: 'nueva-clave-1' }, T0 + 1), { ok: true })
  assert.equal(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'secreto123' }).ok, false)
  assert.equal(loginTenant(s.platform, { email: 'admin@alfa.co', password: 'nueva-clave-1' }).ok, true)
})

test('sessions of the user opened before the reset end; another user keeps theirs', async () => {
  const s = setup()
  const before = createSessionToken(s.adminId, s.tenantId, T0)
  const other = createSessionToken(s.hostId, s.tenantId, T0)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + 10, s.deps)
  resetPasswordWithToken(s.platform, { token: tokenOf(s.sent[0]), password: 'nueva-clave-1' }, T0 + 20)
  assert.equal(tryTenantContext(s.platform, before, T0 + 30), null)
  assert.ok(tryTenantContext(s.platform, other, T0 + 30))
})

test('the email is written in the recipient language', async () => {
  const s = setup()
  s.db.prepare("UPDATE users SET locale = 'en' WHERE id = ?").run(s.hostId)
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  assert.match(s.sent[0].subject, /Reset/)
  assert.match(s.sent[1].subject, /Recupera/)
})

test('only the hash of the token is stored', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  const row = s.platform.prepare('SELECT token_hash FROM password_resets').get() as { token_hash: string }
  assert.equal(row.token_hash, createHash('sha256').update(token).digest('hex'))
  assert.notEqual(row.token_hash, token)
})

test('a mailer failure is logged, not thrown', async () => {
  const s = setup()
  const lines: string[] = []
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, { ...s.deps, mailer: { send: async () => Promise.reject(new Error('boom')) }, log: (l) => lines.push(l) })
  assert.equal(lines.length, 1)
})

test('mixed-case and padded emails count against the same limit', async () => {
  const s = setup()
  for (const e of ['admin@alfa.co', ' ADMIN@alfa.co', 'Admin@Alfa.co ', 'admin@ALFA.co']) await requestPasswordReset(s.platform, e, T0, s.deps)
  assert.equal(s.sent.length, 3)
})

test('a link stops working if the user is deactivated after asking', async () => {
  const s = setup()
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  setUserActive(s.db, s.hostId, false)
  assert.ok(!inspectResetToken(s.platform, tokenOf(s.sent[0]), T0 + 1))
})

test('the public answer is the same for a known and an unknown email', async () => {
  const s = setup()
  const known = passwordResetAnswer(s.platform, 'admin@alfa.co', T0, s.deps)
  const unknown = passwordResetAnswer(s.platform, 'nadie@x.co', T0, s.deps)
  assert.deepEqual(known, { ok: true })
  assert.deepEqual(unknown, known)
})

test('the link is valid until exactly expires_at, and the rate window moves at exactly an hour', async () => {
  const s = setup()
  for (let i = 0; i < 3; i++) await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + RESET_TTL_MS - 1, s.deps)
  assert.equal(s.sent.length, 3)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0 + RESET_TTL_MS, s.deps)
  assert.equal(s.sent.length, 4)
  const token = tokenOf(s.sent[3])
  assert.ok(inspectResetToken(s.platform, token, T0 + 2 * RESET_TTL_MS - 1))
  assert.ok(!inspectResetToken(s.platform, token, T0 + 2 * RESET_TTL_MS))
})

test('a password change by the platform uses up the pending link; a refused one keeps it', async () => {
  const s = setup()
  const adminId = Number(s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run().lastInsertRowid)
  const tokenCookie = createPlatformToken(adminId)
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  assert.equal(userPasswordOp(s.platform, tokenCookie, s.tenantId, s.hostId, 'corta', T0 + 1).ok, false)
  assert.ok(inspectResetToken(s.platform, token, T0 + 2))
  assert.equal(userPasswordOp(s.platform, tokenCookie, s.tenantId, s.hostId, 'clave-del-admin-1', T0 + 3).ok, true)
  assert.ok(!inspectResetToken(s.platform, token, T0 + 4))
  assert.equal(resetPasswordWithToken(s.platform, { token, password: 'la-del-correo-1' }, T0 + 5).ok, false)
})

test('deleting a user uses up their pending link; a refused delete keeps it', async () => {
  const s = setup()
  const adminCookie = createPlatformToken(Number(s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run().lastInsertRowid))
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  const usedAt = () => s.platform.prepare('SELECT used_at FROM password_resets ORDER BY id').all().map((r) => r.used_at)
  assert.equal(userDeleteOp(s.platform, adminCookie, s.tenantId, s.adminId, T0 + 1).ok, false) // the last administrator
  assert.deepEqual(usedAt(), [null, null])
  assert.equal(userDeleteOp(s.platform, adminCookie, s.tenantId, s.hostId, T0 + 2).ok, true)
  assert.deepEqual(usedAt(), [T0 + 2, null])
})

test('a platform password change leaves the links of a same-numbered user in another restaurant alone', async () => {
  const s = setup()
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const b = createTenant(s.platform, { name: 'Beta', adminEmail: 'admin@beta.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(b.ok)
  const betaId = (tenantDb(s.platform, b.ok ? b.tenant.id : 0)!.prepare("SELECT id FROM users WHERE email = 'admin@beta.co'").get() as { id: number }).id
  assert.equal(betaId, s.adminId) // same user number in both restaurants
  const adminCookie = createPlatformToken(Number(s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run().lastInsertRowid))
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, s.deps)
  await requestPasswordReset(s.platform, 'admin@beta.co', T0, s.deps)
  assert.equal(userPasswordOp(s.platform, adminCookie, s.tenantId, s.adminId, 'clave-nueva-123', T0 + 1).ok, true)
  assert.ok(!inspectResetToken(s.platform, tokenOf(s.sent[0]), T0 + 2))
  assert.ok(inspectResetToken(s.platform, tokenOf(s.sent[1]), T0 + 2))
})

test('with the console mailer in development, the server log carries a usable reset link on its own line', async (t) => {
  const s = setup()
  const config = mailConfig({ NODE_ENV: 'development' } as unknown as NodeJS.ProcessEnv)
  const log = t.mock.method(console, 'log', () => {})
  await requestPasswordReset(s.platform, 'admin@alfa.co', T0, { mailer: createMailer(config), appUrl: config.appUrl })
  const lines = log.mock.calls.map((c) => String(c.arguments[0])).join('\n').split('\n')
  log.mock.restore()
  assert.equal(lines[0], '[mail] to admin@alfa.co: Recupera tu contraseña')
  const link = lines.find((l) => l.startsWith('http'))!
  assert.match(link, /^http:\/\/localhost:3000\/reset-password\?token=[\w-]{43}$/)
  assert.ok(inspectResetToken(s.platform, new URL(link).searchParams.get('token')!, T0 + 1))
})

test('both resets still clear the sign-in lock: by the recovery link and from the platform panel', async () => {
  const s = setup()
  const lock = () => {
    for (let i = 0; i < 5; i++) tenantThrottle.fail('host@alfa.co', '203.0.113.1')
    assert.ok(tenantThrottle.retryAfter('host@alfa.co', '203.0.113.1') > 0)
  }
  const locked = () => tenantThrottle.retryAfter('host@alfa.co', '203.0.113.1') > 0

  lock()
  await requestPasswordReset(s.platform, 'host@alfa.co', T0, s.deps)
  const token = tokenOf(s.sent[0])
  assert.equal(resetPasswordWithToken(s.platform, { token, password: 'corta' }, T0 + 1).ok, false)
  assert.equal(locked(), true)
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'nueva-clave-1' }, T0 + 2), { ok: true })
  assert.equal(locked(), false)

  lock()
  const admin = createPlatformToken(1)
  s.platform.prepare("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'root@x.co', 'x', 1)").run()
  assert.ok(userPasswordOp(s.platform, admin, s.tenantId, s.hostId, 'otra-clave-22').ok)
  assert.equal(locked(), false)
})
