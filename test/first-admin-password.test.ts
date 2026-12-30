import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { closeTenantDb, createTenant, listTenants, openTenantDb } from '../src/server/tenants.ts'
import { LOGIN_PASSWORD_MAX } from '../src/server/login-throttle.ts'
import { verifyPassword } from '../src/server/password.ts'
import { esFields } from './helpers.ts'

const roots: string[] = []
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  return { platform: openPlatform(':memory:'), cfg: { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' } }
}
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

const input = (adminPassword: string) => ({ name: 'Ensayo', adminEmail: 'admin@ensayo.co', adminPassword })

test('first administrator password longer than sign-in accepts: refused and nothing is created', () => {
  const s = setup()
  const r = createTenant(s.platform, input('x'.repeat(LOGIN_PASSWORD_MAX + 1)), s.cfg)
  assert.equal(r.ok, false, 'a password that can never sign in was accepted')
  assert.equal(!r.ok && esFields(r.fields).adminPassword, 'Máximo 500 caracteres') // same answer as the other password fields
  assert.deepEqual(listTenants(s.platform), [])
  assert.ok(!existsSync(join(s.cfg.tenantsDir, 'ensayo.db')))
})

test('first administrator password of 8 and of 500 characters: accepted', () => {
  for (const length of [8, LOGIN_PASSWORD_MAX]) {
    const s = setup()
    const password = 'x'.repeat(length)
    const r = createTenant(s.platform, input(password), s.cfg)
    assert.ok(r.ok, JSON.stringify(r))
    const { password_hash } = openTenantDb(r.tenant.dbPath).prepare('SELECT password_hash FROM users').get() as { password_hash: string }
    closeTenantDb(r.tenant.dbPath)
    assert.ok(verifyPassword(password, password_hash), `${length} characters`)
  }
})
