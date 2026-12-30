import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ACCOUNT_MAX_FAILURES, IP_MAX_FAILURES, WINDOW_MS, createLoginThrottle, guardedLogin, tenantThrottle } from '../src/server/login-throttle.ts'
import { loginRejection } from '../src/components/auth-form.ts'

const T0 = 1_000_000

test('IP lock: Retry-After counts down from the IP window, and the lock ends with it', () => {
  const t = createLoginThrottle()
  for (let i = 0; i < IP_MAX_FAILURES; i++) t.fail(`u${i}@x.co`, '9.9.9.9', T0)
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0 + 10_000), WINDOW_MS / 1000 - 10)
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0 + WINDOW_MS - 1), 1) // still locked one ms before the window ends
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0 + WINDOW_MS), 0)
})

test('failures older than the window do not count toward the lock', () => {
  const t = createLoginThrottle()
  for (let i = 0; i < ACCOUNT_MAX_FAILURES - 1; i++) t.fail('a@x.co', '1.1.1.1', T0)
  t.fail('a@x.co', '1.1.1.1', T0 + WINDOW_MS) // the old four have expired: one failure in the window
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1', T0 + WINDOW_MS), 0)
})

test('the lock is a sliding window: it ends when the oldest counted failure leaves it', () => {
  const t = createLoginThrottle()
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail('a@x.co', '1.1.1.1', T0 + i * 60_000)
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1', T0 + 4 * 60_000), WINDOW_MS / 1000 - 4 * 60)
})

test('memory is bounded: past the key cap the oldest failing account is forgotten', () => {
  const t = createLoginThrottle()
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail('first@x.co', 'ip-first', T0)
  assert.ok(t.retryAfter('first@x.co', 'ip-first', T0) > 0)
  for (let i = 0; i < 10_050; i++) t.fail(`u${i}@x.co`, `ip${i}`, T0)
  assert.equal(t.retryAfter('first@x.co', 'ip-first', T0), 0)
  assert.equal(t.retryAfter('u10049@x.co', 'ip10049', T0), 0) // the newest is still tracked, not locked (one failure)
})

// Server functions need a live request, so the wiring is checked on the source, as test/access.test.ts does for api.ts.
for (const [file, throttle, op] of [
  ['src/server/api.ts', 'tenantThrottle', 'loginTenant'],
  ['src/server/platform-api.ts', 'platformThrottle', 'platformLoginOp'],
] as const) {
  test(`${file}: the sign-in handler runs the password check only inside guardedLogin and throws its rejection`, () => {
    const src = readFileSync(file, 'utf8')
    const guard = src.match(new RegExp(`guardedLogin\\(${throttle}, data, clientIp\\([^\\n]*\\(\\) => [\\w.]*${op}\\(platformDb\\(\\), data\\)\\)\\n\\s*if \\(g\\.blocked\\) throw rejection\\(g\\)`))
    assert.ok(guard, 'guardedLogin(throttle, data, ip, () => op(...)) followed by throw rejection(g)')
    assert.equal(src.split(`${op}(`).length - 1, 1, `${op} is called once, inside the guard`)
  })
}

test('loginRejection maps a thrown 429 to a localized lock message with minutes rounded up (min 1)', () => {
  const r = (status: number, retryAfter?: string) => new Response('x', { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} })
  assert.deepEqual(loginRejection(r(429, '61')), { key: 'error.auth.throttled', params: { minutes: 2 } })
  assert.deepEqual(loginRejection(r(429, '900')), { key: 'error.auth.throttled', params: { minutes: 15 } })
  assert.deepEqual(loginRejection(r(429, '1')), { key: 'error.auth.throttled', params: { minutes: 1 } })
  assert.deepEqual(loginRejection(r(429)), { key: 'error.auth.throttled', params: { minutes: 1 } }) // header missing
})

test('loginRejection maps 400 to the too-long message and leaves every other error alone', () => {
  assert.deepEqual(loginRejection(new Response('x', { status: 400 })), { key: 'error.auth.tooLong' })
  assert.equal(loginRejection(new Response('x', { status: 500 })), null)
  assert.equal(loginRejection(new Error('network')), null)
  assert.equal(loginRejection(undefined), null)
})

for (const page of ['login', 'platform.login']) {
  test(`${page} page shows the refusal, and its failure text for anything else`, () => {
    const src = readFileSync(`src/routes/${page}.tsx`, 'utf8')
    assert.match(src, /catch \(err\) \{\s*setError\(tr\(loginRejection\(err\) \?\? msg\('settings\.failed'\)\)\)/)
  })
}

test('a failure made right when the window ends is counted (the expired lock does not swallow it)', () => {
  const t = createLoginThrottle()
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail('a@x.co', '1.1.1.1', T0)
  for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) t.fail('a@x.co', '1.1.1.1', T0 + WINDOW_MS)
  assert.ok(t.retryAfter('a@x.co', '1.1.1.1', T0 + WINDOW_MS) > 0)
})

test('the recovery validators share the sign-in limits instead of repeating 254/500', () => {
  const src = readFileSync('src/server/api.ts', 'utf8')
  assert.match(src, /email: z\.string\(\)\.min\(1\)\.max\(LOGIN_EMAIL_MAX\)/)
  assert.match(src, /password: z\.string\(\)\.max\(LOGIN_PASSWORD_MAX\)/)
  assert.doesNotMatch(src, /\.max\((254|500)\)/)
})

// The numbers of docs/auth.md, written out so a changed default is a deliberate change of the documented policy.
test('default policy: 5 failures per account, 20 per IP, 15 minutes', () => {
  assert.deepEqual([ACCOUNT_MAX_FAILURES, IP_MAX_FAILURES, WINDOW_MS], [5, 20, 15 * 60 * 1000])
  const t = createLoginThrottle()
  for (let i = 0; i < 4; i++) t.fail('a@x.co', '1.1.1.1', T0)
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1', T0), 0) // the fourth failure does not lock
  t.fail('a@x.co', '1.1.1.1', T0)
  assert.equal(t.retryAfter('a@x.co', '1.1.1.1', T0), 900) // the fifth does, for 15 minutes
  for (let i = 0; i < 19; i++) t.fail(`u${i}@x.co`, '9.9.9.9', T0)
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0), 0) // 19 from one IP: still open
  t.fail('u19@x.co', '9.9.9.9', T0)
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0), 900)
  assert.equal(t.retryAfter('fresh@x.co', '9.9.9.9', T0 + 15 * 60 * 1000), 0)
})

test('input caps: 254 characters of email and 500 of password are accepted, one more is refused with 400', () => {
  const ok = { ok: false as const }
  const run = (email: string, password: string) => guardedLogin(tenantThrottle, { email, password }, 'cap-test-ip', () => ok)
  assert.equal(run('a'.repeat(254), 'p').blocked, false)
  assert.deepEqual(run('a'.repeat(255), 'p'), { blocked: true, status: 400 })
  assert.equal(run('a@x.co', 'p'.repeat(500)).blocked, false)
  assert.deepEqual(run('a@x.co', 'p'.repeat(501)), { blocked: true, status: 400 })
})
