import { es, tenantDb } from './helpers.ts'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant } from '../src/server/tenants.ts'
import { ERR_EMAIL_TAKEN, ERR_LAST_ADMIN, ERR_NO_USER, createUser, listUsers, resetPassword, setUserActive, setUserRole } from '../src/server/tenant-users.ts'
import { verifyPassword } from '../src/server/password.ts'
import { LOGIN_PASSWORD_MAX } from '../src/server/login-throttle.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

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
    return { id: r.tenant.id, db: tenantDb(platform, r.tenant.id)! }
  }
  return { platform, a: mk('Alfa', 'admin@alfa.co'), b: mk('Beta', 'admin@beta.co') }
}
type S = ReturnType<typeof setup>
const add = (s: S, over: Record<string, unknown> = {}, t: S['a'] = s.a) => createUser(s.platform, t.id, t.db, { email: 'host@alfa.co', password: 'clave12345', role: 'host', ...over })

test('create a host and an administrator: they appear in the list and the password is stored with scrypt', () => {
  const s = setup()
  const h = add(s)
  assert.deepEqual(h.ok && [h.user.email, h.user.role, h.user.active], ['host@alfa.co', 'host', true])
  const a2 = add(s, { email: 'Otro@Alfa.co ', role: 'admin' })
  assert.deepEqual(a2.ok && [a2.user.email, a2.user.role], ['otro@alfa.co', 'admin']) // normalized email
  assert.deepEqual(listUsers(s.a.db).map((u) => [u.email, u.role]), [['admin@alfa.co', 'admin'], ['host@alfa.co', 'host'], ['otro@alfa.co', 'admin']])
  const hash = (s.a.db.prepare("SELECT password_hash FROM users WHERE email = 'host@alfa.co'").get() as { password_hash: string }).password_hash
  assert.ok(verifyPassword('clave12345', hash))
  assert.ok(!hash.includes('clave12345'))
})

test('repeated email: with different case, in another restaurant and leaving nothing', () => {
  const s = setup()
  add(s)
  const fields = (r: ReturnType<typeof add>) => (r.ok ? {} : (r.fields ?? {}))
  assert.equal(fields(add(s, { email: 'HOST@alfa.co' })).email, ERR_EMAIL_TAKEN) // same restaurant
  assert.equal(fields(add(s, { email: 'host@alfa.co' }, s.b)).email, ERR_EMAIL_TAKEN) // another restaurant
  assert.equal(fields(add(s, { email: 'admin@beta.co' })).email, ERR_EMAIL_TAKEN) // another restaurant's administrator
  assert.equal(listUsers(s.b.db).length, 1)
  assert.equal((s.platform.prepare('SELECT COUNT(*) AS n FROM user_emails').get() as { n: number }).n, 3)
})

test('validation: short password, invalid email and unknown role', () => {
  const s = setup()
  const f = (over: Record<string, unknown>) => {
    const r = add(s, over)
    assert.equal(r.ok, false)
    return r.ok ? {} : (r.fields ?? {})
  }
  assert.equal(es(f({ password: '1234567' }).password), 'Mínimo 8 caracteres')
  assert.equal(es(f({ password: 'x'.repeat(LOGIN_PASSWORD_MAX + 1) }).password), 'Máximo 500 caracteres') // longer than sign-in accepts
  assert.equal(es(f({ email: 'nada' }).email), 'Escribe un correo válido')
  assert.equal(es(f({ role: 'dueño' }).role), 'Elige host o administrador')
  assert.equal(listUsers(s.a.db).length, 1)
  assert.equal(add(s, { email: 'tope@alfa.co', password: 'x'.repeat(LOGIN_PASSWORD_MAX) }).ok, true)
})

test('a failure inserting into the restaurant releases the reserved email', () => {
  const s = setup()
  s.a.db.exec("INSERT INTO users (email, password_hash, role, active) VALUES ('huerfano@alfa.co', 'x', 'host', 1)") // exists in the database but not in the index
  const r = add(s, { email: 'huerfano@alfa.co' })
  assert.equal(!r.ok && r.fields?.email, ERR_EMAIL_TAKEN)
  assert.equal(s.platform.prepare("SELECT 1 FROM user_emails WHERE email = 'huerfano@alfa.co'").get(), undefined) // was not left reserved
  const closed = setup()
  closed.a.db.close()
  assert.throws(() => add(closed))
  assert.equal(closed.platform.prepare("SELECT 1 FROM user_emails WHERE email = 'host@alfa.co'").get(), undefined)
})

test('change the role', () => {
  const s = setup()
  const h = add(s)
  assert.ok(h.ok)
  const up = setUserRole(s.a.db, h.ok ? h.user.id : 0, 'admin')
  assert.deepEqual(up.ok && up.user.role, 'admin')
  assert.equal(setUserRole(s.a.db, h.ok ? h.user.id : 0, 'dueño').ok, false)
  assert.deepEqual(setUserRole(s.a.db, 999, 'host'), { ok: false, error: ERR_NO_USER })
})

test('deactivate and reactivate: not deleted and still attributed', () => {
  const s = setup()
  const h = add(s)
  const id = h.ok ? h.user.id : 0
  s.a.db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  s.a.db.prepare(`INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, created_by, created_at) VALUES ('${BookingType.reservation}', '5S', 2, '${BookingStatus.upcoming}', '2026-10-19', '20:00', 'telefono', 1, ?, 1)`).run(id)
  const off = setUserActive(s.a.db, id, false)
  assert.deepEqual(off.ok && off.user.active, false)
  assert.equal((s.a.db.prepare('SELECT created_by FROM bookings').get() as { created_by: number }).created_by, id)
  assert.equal(listUsers(s.a.db).length, 2) // still in the list
  const on = setUserActive(s.a.db, id, true)
  assert.deepEqual(on.ok && on.user.active, true)
  assert.deepEqual(setUserActive(s.a.db, 999, false), { ok: false, error: ERR_NO_USER })
})

test('the last active administrator cannot be deactivated or demoted', () => {
  const s = setup()
  const admin = listUsers(s.a.db)[0]
  assert.deepEqual(setUserActive(s.a.db, admin.id, false), { ok: false, error: ERR_LAST_ADMIN })
  assert.deepEqual(setUserRole(s.a.db, admin.id, 'host'), { ok: false, error: ERR_LAST_ADMIN })
  assert.equal(listUsers(s.a.db)[0].active, true)
  // with another active administrator it is possible
  const second = add(s, { email: 'dos@alfa.co', role: 'admin' })
  assert.ok(second.ok)
  assert.equal(setUserRole(s.a.db, admin.id, 'host').ok, true)
  assert.deepEqual(setUserActive(s.a.db, second.ok ? second.user.id : 0, false), { ok: false, error: ERR_LAST_ADMIN }) // now the second is the last
  // a host can always be deactivated
  assert.equal(setUserActive(s.a.db, admin.id, false).ok, true)
  // an already deactivated administrator does not count as the last
  assert.equal(setUserRole(s.a.db, admin.id, 'admin').ok, true)
})

test('reset the password: the new one works and the old one does not', () => {
  const s = setup()
  const h = add(s)
  const id = h.ok ? h.user.id : 0
  assert.deepEqual(resetPassword(s.a.db, id, 'nueva-clave-1'), { ok: true })
  const hash = (s.a.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(id) as { password_hash: string }).password_hash
  assert.ok(verifyPassword('nueva-clave-1', hash))
  assert.ok(!verifyPassword('clave12345', hash))
  const short = resetPassword(s.a.db, id, 'corta')
  assert.equal(es(!short.ok ? short.fields?.password : undefined), 'Mínimo 8 caracteres')
  const long = resetPassword(s.a.db, id, 'x'.repeat(LOGIN_PASSWORD_MAX + 1))
  assert.equal(es(!long.ok ? long.fields?.password : undefined), 'Máximo 500 caracteres')
  assert.deepEqual(resetPassword(s.a.db, 999, 'nueva-clave-1'), { ok: false, error: ERR_NO_USER })
})

test('no response includes passwords or their hashes', () => {
  const s = setup()
  const h = add(s)
  const dump = JSON.stringify([h, listUsers(s.a.db), setUserRole(s.a.db, h.ok ? h.user.id : 0, 'admin'), setUserActive(s.a.db, h.ok ? h.user.id : 0, true)])
  assert.ok(!/password|hash|clave12345/i.test(dump))
})
