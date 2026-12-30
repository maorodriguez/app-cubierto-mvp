import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loginRejection } from '../src/components/auth-form.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { customerFormSchema } from '../src/lib/customers.ts'
import { fieldErrors, reservationSchema } from '../src/lib/reservations.ts'
import { MAX_TAGS } from '../src/lib/tags.ts'
import { loginTenant } from '../src/server/auth.ts'
import { tryTenantContext } from '../src/server/context.ts'
import { createCustomer, updateCustomer } from '../src/server/customers.ts'
import { createRequestThrottle, rejection, RECOVERY_IP_MAX, WINDOW_MS } from '../src/server/login-throttle.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser, setUserActive } from '../src/server/tenant-users.ts'
import { freshDb, tenantDb } from './helpers.ts'
import './api-harness.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const T0 = 1_000_000

test('recovery throttle: each request counts per IP, the next one over the limit waits out the window', () => {
  const ask = createRequestThrottle()
  for (let i = 0; i < RECOVERY_IP_MAX; i++) assert.equal(ask('1.1.1.1', T0), 0)
  assert.equal(ask('1.1.1.1', T0), WINDOW_MS / 1000)
  assert.equal(ask('2.2.2.2', T0), 0) // another client is not affected
  assert.equal(ask('1.1.1.1', T0 + WINDOW_MS - 1), 1) // refused requests do not extend the lock
  assert.equal(ask('1.1.1.1', T0 + WINDOW_MS), 0)
})

// Server functions need a live request, so the wiring is checked on the source (as test/login-throttle-edges.test.ts does).
test('the public recovery function checks the IP limit before it reaches the hash', () => {
  const src = readFileSync('src/server/api.ts', 'utf8')
  const handler = src.slice(src.indexOf('export const requestPasswordReset'), src.indexOf('export const getResetLinkStatus'))
  assert.match(handler, /recoveryThrottle\(clientIp\(getRequestHeader\('x-forwarded-for'\), getRequestIP\(\)\)\)\s*if \(retryAfter\) throw rejection\([\s\S]*passwordResetAnswer\(/)
})

// One restaurant with its first admin and a host.
function restaurant() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const t = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(t.ok)
  const tenantId = t.ok ? t.tenant.id : 0
  const db = tenantDb(platform, tenantId)!
  const h = createUser(platform, tenantId, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  const hostId = h.ok ? h.user.id : 0

  return { platform, tenantId, db, hostId }
}

test('a deactivated and reactivated user does not get the old session back, and can sign in again', () => {
  const { platform, tenantId, db, hostId } = restaurant()
  const old = createSessionToken(hostId, tenantId, T0)
  assert.ok(tryTenantContext(platform, old, T0 + 1))
  assert.ok(setUserActive(db, hostId, false, T0 + 10).ok)
  assert.ok(setUserActive(db, hostId, true).ok)
  assert.equal(tryTenantContext(platform, old, T0 + 20), null)
  assert.ok(tryTenantContext(platform, createSessionToken(hostId, tenantId, T0 + 10), T0 + 20)) // a sign-in from then on works
})

test('after reactivation the user signs in with the same password and that session works', () => {
  const { platform, tenantId, db, hostId } = restaurant()
  const signIn = () => loginTenant(platform, { email: 'host@alfa.co', password: 'clave12345' })
  setUserActive(db, hostId, false)
  assert.equal(signIn().ok, false)
  setUserActive(db, hostId, true)
  assert.deepEqual(signIn(), { ok: true, userId: hostId, tenantId })
  assert.ok(tryTenantContext(platform, createSessionToken(hostId, tenantId)))
})

test('a refused deactivation, or activating an active user, signs nobody out', () => {
  const { platform, tenantId, db, hostId } = restaurant()
  const adminId = (db.prepare("SELECT id FROM users WHERE role = 'admin'").get() as { id: number }).id
  const admin = createSessionToken(adminId, tenantId, T0)
  const host = createSessionToken(hostId, tenantId, T0)
  assert.equal(setUserActive(db, adminId, false, T0 + 10).ok, false) // the last active admin
  assert.ok(setUserActive(db, hostId, true, T0 + 10).ok)
  assert.ok(tryTenantContext(platform, admin, T0 + 20))
  assert.ok(tryTenantContext(platform, host, T0 + 20))
})

test('a refused recovery request reaches the page as a 429 with the wait, worded in both languages', () => {
  const ask = createRequestThrottle()
  for (let i = 0; i < RECOVERY_IP_MAX; i++) ask('1.1.1.1', T0)
  const res = rejection({ blocked: true, status: 429, retryAfter: ask('1.1.1.1', T0 + 1000) })
  assert.equal(res.status, 429)
  assert.equal(res.headers.get('Retry-After'), String(WINDOW_MS / 1000 - 1))
  const shown = msg('error.recovery.throttled', loginRejection(res)!.params)
  assert.equal(tr('es', shown), 'Demasiadas solicitudes. Intenta de nuevo en 15 min.')
  assert.equal(tr('en', shown), 'Too many requests. Try again in 15 min.')
})

test('forgot-password shows the refusal and does not claim a link was sent', () => {
  const src = readFileSync('src/routes/forgot-password.tsx', 'utf8')
  assert.match(src, /setError\(refused\?\.key === 'error\.auth\.throttled' \? tr\(msg\('error\.recovery\.throttled', refused\.params\)\) : t\('settings\.failed'\)\)\s*setBusy\(false\)\s*return\s*\}[\s\S]*setSent\(true\)/)
  assert.match(src, /role="alert"[^>]*>\s*\{error\}/)
})

const customer = { name: 'Ana', countryCode: '+57', phone: '3001234567' }
const email = (length: number) => `${'a'.repeat(length - 5)}@x.co`

test('customer name, email and tagIds have maximum lengths, in both forms', () => {
  assert.ok(customerFormSchema.safeParse({ ...customer, name: 'n'.repeat(100), email: email(254), tagIds: Array(MAX_TAGS).fill(1) }).success)
  const long = customerFormSchema.safeParse({ ...customer, name: 'n'.repeat(101), email: email(255), tagIds: Array(MAX_TAGS + 1).fill(1) })
  assert.ok(!long.success)
  assert.deepEqual(Object.keys(fieldErrors(long.error)).sort(), ['email', 'name', 'tagIds'])
  const booking = reservationSchema.safeParse({ customer: { ...customer, name: 'n'.repeat(1_000_000) }, date: '2026-01-01', time: '12:00', pax: 2, tableId: '1', origin: 'x' })
  assert.ok(!booking.success && fieldErrors(booking.error)['customer.name'])
  assert.match(readFileSync('src/server/api.ts', 'utf8'), /tagIds: z\.array\(z\.number\(\)\.int\(\)\)\.max\(MAX_TAGS\)/)
})

test('saving a customer with an over-long name or email is refused and writes nothing', () => {
  const db = freshDb()
  const huge = { ...customer, name: 'n'.repeat(1_000_000), email: email(255) }
  const created = createCustomer(db, huge, 1)
  assert.ok(!created.ok)
  assert.deepEqual(Object.keys(created.fields ?? {}).sort(), ['email', 'name'])
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n, 0)

  const ok = createCustomer(db, { ...customer, name: `  ${'n'.repeat(100)}  `, email: ` ${email(254)} ` }, 1) // the limit applies to the trimmed text
  assert.ok(ok.ok)
  assert.equal(updateCustomer(db, ok.customer.id, huge, 1).ok, false)
  assert.equal((db.prepare('SELECT name FROM customers WHERE id = ?').get(ok.customer.id) as { name: string }).name, 'n'.repeat(100))
})

test('over the limit the public recovery function answers 429 with the wait, not another status', async () => {
  const api = (await import('../src/server/api.ts')) as unknown as Record<'requestPasswordReset', (o: { data: unknown }) => Promise<unknown>>
  const g = globalThis as unknown as { __platform?: unknown; __ip?: string }
  g.__platform = openPlatform(':memory:')
  g.__ip = '203.0.113.50'
  // An address nobody has: nothing is sent.
  const ask = () => api.requestPasswordReset({ data: { email: 'nobody@example.com' } })
  for (let i = 0; i < RECOVERY_IP_MAX; i++) assert.deepEqual(await ask(), { ok: true })
  await assert.rejects(ask(), (res: Response) => res.status === 429 && Number(res.headers.get('Retry-After')) > 0)
})

test('deactivating one user leaves the others signed in', () => {
  const { platform, tenantId, db, hostId } = restaurant()
  const adminId = (db.prepare("SELECT id FROM users WHERE role = 'admin'").get() as { id: number }).id
  const other = createUser(platform, tenantId, db, { email: 'otra@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(other.ok)
  const [gone, ...stay] = [hostId, adminId, other.user.id].map((id) => createSessionToken(id, tenantId, T0))
  assert.ok(setUserActive(db, hostId, false, T0 + 10).ok)
  assert.equal(tryTenantContext(platform, gone, T0 + 20), null)
  for (const token of stay) assert.ok(tryTenantContext(platform, token, T0 + 20))
})
