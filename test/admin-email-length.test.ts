import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant, listTenants } from '../src/server/tenants.ts'
import { LOGIN_EMAIL_MAX } from '../src/server/login-throttle.ts'
import { esFields } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  return { platform: openPlatform(':memory:'), cfg: { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' } }
}
const email = (length: number) => 'a'.repeat(length - '@ensayo.co'.length) + '@ensayo.co'
const input = (adminEmail: string) => ({ name: 'Ensayo', adminEmail, adminPassword: 'secreto123' })

test('administrator email longer than sign-in accepts: refused and nothing is created', () => {
  const s = setup()
  const r = createTenant(s.platform, input(email(LOGIN_EMAIL_MAX + 1)), s.cfg)
  assert.equal(r.ok, false, 'an email that can never sign in was accepted')
  assert.equal(!r.ok && esFields(r.fields).adminEmail, 'Máximo 254 caracteres')
  assert.deepEqual(listTenants(s.platform), [])
  assert.equal(s.platform.prepare('SELECT COUNT(*) AS n FROM user_emails').get()!.n, 0)
  assert.ok(!existsSync(join(s.cfg.tenantsDir, 'ensayo.db')))
})

test('administrator email of 254 characters: accepted', () => {
  const s = setup()
  const r = createTenant(s.platform, input(email(LOGIN_EMAIL_MAX)), s.cfg)
  assert.ok(r.ok, JSON.stringify(r))
})
