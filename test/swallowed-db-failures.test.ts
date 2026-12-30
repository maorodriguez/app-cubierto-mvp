import { test, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportResponse } from '../src/server/export-http.ts'
import type { Mail } from '../src/server/mailer.ts'
import { ERR_INVALID_LINK, inspectResetToken, passwordResetAnswer, resetPasswordWithToken } from '../src/server/password-reset.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { isServerFailure } from '../src/server/server-failure.ts'
import { SESSION_COOKIE, createSessionToken } from '../src/server/session.ts'
import { createTenant, listTenants, openTenantDb } from '../src/server/tenants.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const mk = (name: string, email: string) => {
    const r = createTenant(platform, { name, adminEmail: email, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    return r.tenant
  }
  return { platform, alfa: mk('Alfa', 'admin@alfa.co'), beta: mk('Beta', 'admin@beta.co') }
}

// The restaurant's database opens, but reading its users fails.
const breakUsers = (dbPath: string) => openTenantDb(dbPath).exec('ALTER TABLE users RENAME TO users_gone')

// What reaches the log, and whether it counts with the server's budget (`server-failure.ts`).
const serverLog = (t: TestContext) => {
  const lines: { text: string; server: boolean }[] = []
  t.mock.method(console, 'error', (...args: unknown[]) => void lines.push({ text: args.map(String).join(' '), server: isServerFailure(undefined) }))
  return lines
}

const assertOneServerLine = (lines: { text: string; server: boolean }[], pattern: RegExp) => {
  assert.equal(lines.length, 1, `expected one log line, got ${JSON.stringify(lines)}`)
  assert.match(lines[0].text, pattern)
  assert.ok(lines[0].server, 'the line counts with the server budget')
}

test('export: a database failure while authenticating is logged and answers the export failure, not "No autenticado"', async (t) => {
  const s = setup()
  const userId = (openTenantDb(s.alfa.dbPath).prepare('SELECT id FROM users').get() as { id: number }).id
  const request = new Request('http://x/api/export/customers', { headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(userId, s.alfa.id)}` } })
  breakUsers(s.alfa.dbPath)
  const lines = serverLog(t)
  const res = exportResponse(s.platform, request, 'exportCustomers')
  assert.deepEqual([res.status, await res.text()], [500, 'No se pudo generar el archivo. Inténtalo más tarde'])
  assertOneServerLine(lines, /no such table: .*users/)
})

test('recovery: a database failure is logged and the answer stays the same as for a known or unknown email', (t) => {
  const s = setup()
  const sent: Mail[] = []
  const deps = { mailer: { send: async (m: Mail) => void sent.push(m) }, appUrl: 'https://app.example.com' }
  breakUsers(s.beta.dbPath)
  const lines = serverLog(t)
  const known = passwordResetAnswer(s.platform, 'admin@alfa.co', 10_000_000, deps)
  const unknown = passwordResetAnswer(s.platform, 'nadie@example.com', 10_000_000, deps)
  assert.equal(lines.length, 0)
  const failing = passwordResetAnswer(s.platform, 'admin@beta.co', 10_000_000, deps)
  assert.deepEqual([known, unknown, failing], [{ ok: true }, { ok: true }, { ok: true }])
  assert.equal(sent.length, 1) // only the known email of the healthy restaurant
  assertOneServerLine(lines, /no such table: .*users/)
  assert.ok(!lines[0].text.includes('admin@beta.co'), 'no request data in a server line')
})

test('recovery link: a database failure is logged and the link is still answered as invalid', (t) => {
  const s = setup()
  const token = 'fake-recovery-token'
  passwordResetAnswer(s.platform, 'admin@alfa.co', 10_000_000, { mailer: { send: async () => {} }, appUrl: 'https://app.example.com', newToken: () => token })
  assert.equal(inspectResetToken(s.platform, token, 10_000_001), true)
  breakUsers(s.alfa.dbPath)
  const lines = serverLog(t)
  assert.equal(inspectResetToken(s.platform, token, 10_000_001), false)
  assertOneServerLine(lines, /recovery link .*alfa.*no such table: .*users/)
  assert.ok(!lines[0].text.includes(token), 'no request data in a server line')
  lines.length = 0
  assert.deepEqual(resetPasswordWithToken(s.platform, { token, password: 'secreto456' }, 10_000_001), { ok: false, error: ERR_INVALID_LINK })
  assertOneServerLine(lines, /recovery link .*alfa/)
})

test('platform list: a restaurant whose users cannot be counted is logged and the others are still counted', (t) => {
  const s = setup()
  breakUsers(s.beta.dbPath)
  const lines = serverLog(t)
  assert.deepEqual(listTenants(s.platform).map((r) => [r.slug, r.activeUsers]), [['alfa', 1], ['beta', null]])
  assertOneServerLine(lines, /beta.*no such table: .*users/)
})
