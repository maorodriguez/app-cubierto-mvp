import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loginPlatform, loginTenant } from '../src/server/auth.ts'
import {
  ACCOUNT_MAX_FAILURES, IP_MAX_FAILURES, LOGIN_EMAIL_MAX, LOGIN_PASSWORD_MAX, WINDOW_MS,
  clientIp, createLoginThrottle, guardedLogin, platformThrottle, rejection, tenantThrottle,
} from '../src/server/login-throttle.ts'
import { hashPassword, verifyPassword } from '../src/server/password.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant, setTenantStatus } from '../src/server/tenants.ts'
import { resetPassword } from '../src/server/tenant-users.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const r = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(r.ok)
  platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', ?, 1)").run(hashPassword('rootroot'))
  let hashes = 0 // how many times scrypt ran
  const verify: typeof verifyPassword = (p, s) => (hashes++, verifyPassword(p, s))
  return {
    tenant: (email: string, password: string, ip: string, t: ReturnType<typeof createLoginThrottle>) => guardedLogin(t, { email, password }, ip, () => loginTenant(platform, { email, password }, verify), now),
    admin: (email: string, password: string, ip: string, t: ReturnType<typeof createLoginThrottle>) => guardedLogin(t, { email, password }, ip, () => loginPlatform(platform, { email, password }, verify), now),
    hashes: () => hashes,
  }
}
let now = 1_000_000
const fresh = () => ((now = 1_000_000), createLoginThrottle())

// The same scenarios against both endpoints (restaurant `tenant`, platform `admin`).
const endpoints = [
  { name: 'restaurant login', email: 'admin@alfa.co', good: 'secreto123', call: (s: ReturnType<typeof setup>) => s.tenant },
  { name: 'platform login', email: 'root@x.co', good: 'rootroot', call: (s: ReturnType<typeof setup>) => s.admin },
]

for (const e of endpoints) {
  test(`${e.name}: locks after ${ACCOUNT_MAX_FAILURES} failures with 429 + Retry-After, even for the right password, without hashing`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) {
      const g = go(e.email, 'mala', '1.1.1.1', t)
      assert.equal(g.blocked, false)
      now += 1000
    }
    const before = s.hashes()
    const g = go(e.email, e.good, '1.1.1.1', t)
    assert.equal(g.blocked && g.status, 429)
    assert.equal(g.blocked && g.retryAfter, WINDOW_MS / 1000 - ACCOUNT_MAX_FAILURES) // the oldest failure is 5 s old
    assert.equal(s.hashes(), before, 'a locked attempt must not run scrypt')
    const res = rejection(g as Extract<typeof g, { blocked: true }>)
    assert.equal(res.status, 429)
    assert.equal(res.headers.get('Retry-After'), String(g.blocked && g.retryAfter))
  })

  test(`${e.name}: the lock ends with the window`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) go(e.email, 'mala', '1.1.1.1', t)
    assert.equal(go(e.email, e.good, '1.1.1.1', t).blocked, true)
    now += WINDOW_MS
    const g = go(e.email, e.good, '1.1.1.1', t)
    assert.equal(g.blocked, false)
    assert.equal(!g.blocked && g.result.ok, true)
  })

  test(`${e.name}: a successful login resets the account counter`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES - 1; i++) go(e.email, 'mala', '1.1.1.1', t)
    assert.equal(go(e.email, e.good, '1.1.1.1', t).blocked, false)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES - 1; i++) assert.equal(go(e.email, 'mala', '1.1.1.1', t).blocked, false)
    assert.equal(go(e.email, 'mala', '1.1.1.1', t).blocked, false) // the 5th failure is allowed; only the next attempt is locked
    assert.equal(go(e.email, e.good, '1.1.1.1', t).blocked, true)
  })

  test(`${e.name}: the account key ignores case and spaces and locks neither other accounts nor other IPs`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) go(i % 2 ? `  ${e.email.toUpperCase()} ` : e.email, 'mala', '1.1.1.1', t)
    assert.equal(go(e.email, e.good, '1.1.1.1', t).blocked, true)
    assert.equal(go('otra@x.co', 'mala', '1.1.1.1', t).blocked, false)
    assert.equal(go(e.email, e.good, '2.2.2.2', t).blocked, false)
  })

  test(`${e.name}: the IP key locks every account from that IP and no other IP`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < IP_MAX_FAILURES; i++) go(`user${i}@x.co`, 'mala', '9.9.9.9', t) // one failure per account: no account lock
    const g = go(e.email, e.good, '9.9.9.9', t)
    assert.equal(g.blocked && g.status, 429)
    assert.equal(go(e.email, e.good, '8.8.8.8', t).blocked, false)
  })

  test(`${e.name}: a success clears the account but not the IP counter`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < IP_MAX_FAILURES - 1; i++) go(`user${i}@x.co`, 'mala', '9.9.9.9', t)
    assert.equal(go(e.email, e.good, '9.9.9.9', t).blocked, false) // success
    go('last@x.co', 'mala', '9.9.9.9', t) // the IP's 20th failure
    assert.equal(go(e.email, e.good, '9.9.9.9', t).blocked, true)
  })

  test(`${e.name}: over-long email or password gets 400 before any hashing; the limit itself is accepted`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (const [email, password] of [
      ['a'.repeat(LOGIN_EMAIL_MAX + 1), 'x'],
      [e.email, 'p'.repeat(LOGIN_PASSWORD_MAX + 1)],
    ]) {
      const g = go(email, password, '1.1.1.1', t)
      assert.equal(g.blocked && g.status, 400)
      assert.equal(rejection(g as Extract<typeof g, { blocked: true }>).status, 400)
    }
    assert.equal(s.hashes(), 0)
    assert.equal(go('a'.repeat(LOGIN_EMAIL_MAX), 'p'.repeat(LOGIN_PASSWORD_MAX), '1.1.1.1', t).blocked, false)
    assert.equal(s.hashes(), 1)
  })

  test(`${e.name}: over-long attempts do not count toward the lock`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES + 3; i++) go(e.email, 'p'.repeat(LOGIN_PASSWORD_MAX + 1), '1.1.1.1', t)
    assert.equal(go(e.email, e.good, '1.1.1.1', t).blocked, false)
  })
}

test('blocked attempts do not extend the lock', () => {
  const t = fresh()
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail('a@x.co', '1.1.1.1', now)
  now += WINDOW_MS - 1000
  for (let i = 0; i < 50; i++) t.fail('a@x.co', '1.1.1.1', now) // hammering while locked
  now += 1000
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1', now), 0) // the same account and IP: the lock is per pair
})

test('the two endpoints keep separate counters', () => {
  tenantThrottle.fail('same@x.co', '3.3.3.3', 5)
  assert.equal(platformThrottle.retryAfter('same@x.co', '3.3.3.3', 5), 0)
  assert.notEqual(tenantThrottle, platformThrottle)
})

test('clientIp: the proxy-appended last X-Forwarded-For entry only with TRUST_PROXY=1, whatever the peer', () => {
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '8.8.8.8', {}), '8.8.8.8') // a public peer cannot choose its key
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '10.0.0.1', {}), '10.0.0.1') // no heuristic on private peers: production must opt in
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '10.0.0.1', { TRUST_PROXY: '' }), '10.0.0.1')
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '10.0.0.1', { TRUST_PROXY: '0' }), '10.0.0.1')
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '8.8.8.8', { TRUST_PROXY: '1' }), '7.7.7.7')
  assert.equal(clientIp('6.6.6.6, 7.7.7.7', '10.0.0.1', { TRUST_PROXY: '1' }), '7.7.7.7')
  assert.equal(clientIp(undefined, undefined, { TRUST_PROXY: '1' }), 'unknown')
})

test('clientIp: an IPv6 client is keyed by its /64, IPv4-mapped addresses by their IPv4', () => {
  const key = clientIp(undefined, '2001:db8:1:2:aaaa:bbbb:cccc:dddd')
  assert.equal(key, '2001:db8:1:2::/64')
  assert.equal(clientIp(undefined, '2001:db8:1:2::1'), key) // another address, same prefix
  assert.equal(clientIp(undefined, '2001:DB8:1:2:ffff::'), key)
  assert.notEqual(clientIp(undefined, '2001:db8:1:3::1'), key)
  assert.equal(clientIp(undefined, '2001:db8::1'), '2001:db8:0:0::/64') // `::` expands
  assert.equal(clientIp(undefined, '::ffff:10.1.2.3'), '10.1.2.3')
  assert.equal(clientIp('1.1.1.1, 2001:db8:9:9::5', '10.0.0.1', { TRUST_PROXY: '1' }), '2001:db8:9:9::/64')
})

test('clientIp: a last X-Forwarded-For entry that is not an IP address is never the key', () => {
  assert.equal(clientIp('6.6.6.6, not-an-ip', '10.0.0.1', { TRUST_PROXY: '1' }), '10.0.0.1')
  assert.equal(clientIp('6.6.6.6, 7.7.7.7:4000', '10.0.0.1', { TRUST_PROXY: '1' }), '10.0.0.1')
  assert.equal(clientIp('x'.repeat(5000), '10.0.0.1', { TRUST_PROXY: '1' }), '10.0.0.1')
  assert.equal(clientIp('6.6.6.6, ', '10.0.0.1', { TRUST_PROXY: '1' }), '10.0.0.1')
})

// Reproduces "sometimes nobody can sign in": without TRUST_PROXY=1 every client behind the hosting proxy has the proxy's socket address as IP key. Production now refuses to start without an explicit 0 or 1 (env.test.ts), so this runs with TRUST_PROXY=1.
test('behind one proxy (TRUST_PROXY=1), 20 failures from one client do not lock a correct sign-in from another client', () => {
  const env = { NODE_ENV: 'production', TRUST_PROXY: '1' }
  const proxySocket = '10.0.0.1' // every request reaches the app from the proxy
  const ipOf = (xForwardedFor: string) => clientIp(xForwardedFor, proxySocket, env)
  const throttle = createLoginThrottle()
  for (let i = 0; i < IP_MAX_FAILURES; i++) throttle.fail(`typo${i}@x.co`, ipOf('203.0.113.7'), 1) // one client mistyping, or a bot
  const g = guardedLogin(throttle, { email: 'chef@alfa.co', password: 'right-password' }, ipOf('198.51.100.9'), () => ({ ok: true }), 2)
  assert.equal(g.blocked, false, 'a different client with the right credentials must not get 429')
})

test('a suspended restaurant (right credentials) is not counted as a failed attempt; a wrong password still is', () => {
  const t = fresh()
  const platform = openPlatform(':memory:')
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const c = createTenant(platform, { name: 'Beta', adminEmail: 'admin@beta.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(c.ok)
  setTenantStatus(platform, c.tenant.id, TenantStatus.suspended)
  const go = (password: string) => guardedLogin(t, { email: 'admin@beta.co', password }, '1.1.1.1', () => loginTenant(platform, { email: 'admin@beta.co', password }), now)
  for (let i = 0; i < ACCOUNT_MAX_FAILURES * 2; i++) {
    const g = go('secreto123')
    assert.ok(!g.blocked && !g.result.ok && g.result.error.key === 'error.auth.suspended')
  }
  assert.equal(t.retryAfter('admin@beta.co', '1.1.1.1', now), 0)
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) go('mala')
  assert.ok(t.retryAfter('admin@beta.co', '1.1.1.1', now) > 0)
})

test('a successful password reset clears the account counter (and only that account)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const c = createTenant(platform, { name: 'Gamma', adminEmail: 'admin@gamma.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' })
  assert.ok(c.ok)
  const db = tenantDb(platform, c.tenant.id)!
  const id = (db.prepare("SELECT id FROM users WHERE email = 'admin@gamma.co'").get() as { id: number }).id
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) tenantThrottle.fail('Admin@Gamma.co', '9.9.9.9', now)
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) tenantThrottle.fail('admin@gamma.co', '8.8.8.8', now)
  tenantThrottle.fail('other@gamma.co', '9.9.9.9', now)
  assert.ok(tenantThrottle.retryAfter('admin@gamma.co', '8.8.8.8', now) > 0)
  assert.equal(resetPassword(db, id, 'x', now).ok, false) // a refused password changes nothing
  assert.ok(tenantThrottle.retryAfter('admin@gamma.co', '8.8.8.8', now) > 0)
  assert.equal(resetPassword(db, id, 'nueva-clave-1', now).ok, true)
  assert.equal(tenantThrottle.retryAfter('admin@gamma.co', '8.8.8.8', now), 0) // the reset unlocks every IP
  assert.equal(tenantThrottle.retryAfter('admin@gamma.co', '9.9.9.9', now), 0)
  assert.equal(tenantThrottle.retryAfter('other@gamma.co', '9.9.9.9', now), 0) // never had 5 failures
})

// A third party who knows an email cannot lock its owner out: the account lock is per client IP.
for (const e of endpoints) {
  test(`${e.name}: an IP that fails 5 times does not stop the owner signing in from another IP, and stays locked itself`, () => {
    const s = setup()
    const t = fresh()
    const go = e.call(s)
    for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) go(e.email, 'mala', '6.6.6.6', t)
    const owner = go(e.email, e.good, '1.1.1.1', t)
    assert.equal(!owner.blocked && owner.result.ok, true)
    // the owner signing in does not give the attacker new guesses, not even with the right password
    const before = s.hashes()
    const again = go(e.email, e.good, '6.6.6.6', t)
    assert.equal(again.blocked && again.status, 429)
    assert.equal(s.hashes(), before)
  })
}

test('unlocking an account does not unlock an email that merely starts or ends like it', () => {
  const t = createLoginThrottle()
  const others = ['a@x.com', 'aa@x.co']
  for (const email of ['a@x.co', ...others]) for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail(email, '1.1.1.1')
  t.unlock(' A@x.co ')
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1'), 0)
  for (const email of others) assert.ok(t.retryAfter(email, '1.1.1.1') > 0, email)
})
