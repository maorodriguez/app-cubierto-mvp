import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant, listTenants } from '../src/server/tenants.ts'
import { createUser, listUsers, passwordField, resetPassword } from '../src/server/tenant-users.ts'
import { LOGIN_PASSWORD_MAX } from '../src/server/login-throttle.ts'
import { verifyPassword } from '../src/server/password.ts'
import { es, esFields, tenantDb } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  return { platform: openPlatform(':memory:'), cfg: { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' } }
}
function withRestaurant() {
  const s = setup()
  const r = createTenant(s.platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, s.cfg)
  assert.ok(r.ok)
  return { ...s, id: r.tenant.id, db: tenantDb(s.platform, r.tenant.id)! }
}

// Sign-in measures `password.length` (UTF-16 units): each of these fits in 500 code points but not in 500 units.
const TOO_LONG = { '251 emoji': '😀'.repeat(251), '499 letters and one emoji': 'x'.repeat(499) + '😀' }
const ANSWER = 'Máximo 500 caracteres' // the same answer as 501 letters

for (const [name, password] of Object.entries(TOO_LONG)) {
  test(`passwordField: ${name} is over the maximum`, () => {
    const r = passwordField.safeParse(password)
    assert.equal(r.success, false, `${password.length} units accepted, sign-in refuses it`)
  })

  test(`restaurant create: ${name} is refused and nothing is created`, () => {
    const s = setup()
    const r = createTenant(s.platform, { name: 'Ensayo', adminEmail: 'admin@ensayo.co', adminPassword: password }, s.cfg)
    assert.equal(r.ok, false, 'a password that can never sign in was accepted')
    assert.equal(!r.ok && esFields(r.fields).adminPassword, ANSWER)
    assert.deepEqual(listTenants(s.platform), [])
    assert.ok(!existsSync(join(s.cfg.tenantsDir, 'ensayo.db')))
  })

  test(`user create: ${name} is refused and no user is added`, () => {
    const s = withRestaurant()
    const r = createUser(s.platform, s.id, s.db, { email: 'host@alfa.co', password, role: 'host' })
    assert.equal(r.ok, false, 'a password that can never sign in was accepted')
    assert.equal(!r.ok && esFields(r.fields).password, ANSWER)
    assert.equal(listUsers(s.db).length, 1)
  })

  test(`password reset: ${name} is refused and the password stays`, () => {
    const s = withRestaurant()
    const r = resetPassword(s.db, 1, password)
    assert.equal(r.ok, false, 'a password that can never sign in was accepted')
    assert.equal(!r.ok && es(r.fields?.password), ANSWER)
    const { password_hash } = s.db.prepare('SELECT password_hash FROM users WHERE id = 1').get() as { password_hash: string }
    assert.ok(verifyPassword('secreto123', password_hash))
  })
}

test('500 units are accepted, as letters or as 250 emoji', () => {
  for (const password of ['x'.repeat(LOGIN_PASSWORD_MAX), '😀'.repeat(250)]) assert.equal(passwordField.safeParse(password).success, true)
})
