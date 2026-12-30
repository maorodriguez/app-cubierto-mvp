import { test, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authorizedContext, authorizedRouteContext, BACKGROUND_OPERATIONS, ERR_FORBIDDEN, OPERATIONS } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED, endTenantSessions, meOrUnavailable, tryTenantContext } from '../src/server/context.ts'
import { streamAccess, streamStillValid } from '../src/server/events.ts'
import { exportResponse } from '../src/server/export-http.ts'
import { clientIp } from '../src/server/login-throttle.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken, readSessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from '../src/server/session.ts'
import { closeSession, listSessions, SESSION_KEEP_MS, startSession } from '../src/server/sessions.ts'
import { createTenant, deleteTenant, restoreTenant, setTenantStatus } from '../src/server/tenants.ts'
import { createUser, deleteUser, resetPassword, setUserActive } from '../src/server/tenant-users.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { es, tenantDb } from './helpers.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const T = Date.now()
const TTL = SESSION_TTL_SECONDS * 1000
const MIN = 60_000
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const restaurant = (name: string) => {
    const slug = name.toLowerCase()
    const r = createTenant(platform, { name, adminEmail: `admin@${slug}.example.com`, adminPassword: 'secreto123' }, cfg)
    assert.ok(r.ok)
    const db = tenantDb(platform, r.tenant.id)!
    const host = createUser(platform, r.tenant.id, db, { email: `host@${slug}.example.com`, password: 'secreto123', role: 'host' })
    assert.ok(host.ok)
    return { id: r.tenant.id, db, admin: { userId: 1, tenantId: r.tenant.id }, host: { userId: host.user.id, tenantId: r.tenant.id } }
  }
  const alfa = restaurant('Alfa')
  const signIn = (who: { userId: number; tenantId: number }, now = T, previous?: string, ip = '203.0.113.7') => {
    const token = startSession(platform, who, { userAgent: CHROME, ip }, previous, now)
    assert.ok(token)
    return token
  }
  return { platform, restaurant, alfa, signIn }
}

const sid = (token: string, now = T) => readSessionToken(token, now)!.sessionId!
const rows = (db: ReturnType<typeof setup>['alfa']['db']) => db.prepare('SELECT * FROM sessions ORDER BY opened_at, id').all().map((r) => ({ ...r })) as Record<string, any>[]
const row = (db: ReturnType<typeof setup>['alfa']['db'], token: string) => rows(db).find((r) => r.id === sid(token, r.opened_at))!
const fail = (db: ReturnType<typeof setup>['alfa']['db'], verb: 'INSERT' | 'UPDATE' | 'DELETE') => db.exec(`CREATE TRIGGER fail_${verb} BEFORE ${verb} ON sessions BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {})

test('sign-in stores one row whose id is the cookie sid and whose times are the cookie iat', () => {
  const s = setup()
  const token = s.signIn(s.alfa.admin)
  s.signIn(s.alfa.admin, T + 1)
  assert.equal(rows(s.alfa.db).length, 2)
  const read = readSessionToken(token, T)!
  assert.deepEqual(row(s.alfa.db, token), { id: read.sessionId, user_id: 1, os: 'Windows', browser: 'Chrome', ip: '203.0.113.7', opened_at: read.issuedAt, last_used_at: read.issuedAt, closed_at: null })
})

test('sign-in fails when the row cannot be stored: no token, logged, nothing replaced is closed', (t) => {
  const s = setup()
  const previous = s.signIn(s.alfa.admin)
  const log = quiet(t)
  fail(s.alfa.db, 'INSERT')
  assert.equal(startSession(s.platform, s.alfa.admin, { userAgent: CHROME, ip: 'unknown' }, previous, T + 1), null)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not store the session/)
  assert.ok(tryTenantContext(s.platform, previous, T + 2))
})

test('the address at sign-in follows TRUST_PROXY, IPv6 is kept as its /64 and no address is null', () => {
  const s = setup()
  const stored = (forwarded: string | undefined, socket: string | undefined, trust: string) => row(s.alfa.db, s.signIn(s.alfa.admin, T, undefined, clientIp(forwarded, socket, { TRUST_PROXY: trust }))).ip
  assert.equal(stored('198.51.100.1, 198.51.100.2', '10.0.0.1', '1'), '198.51.100.2')
  assert.equal(stored('198.51.100.2', '10.0.0.1', '0'), '10.0.0.1')
  assert.equal(stored(undefined, undefined, '0'), null)
  assert.equal(stored(undefined, '2001:db8:1:2:3:4:5:6', '0'), '2001:db8:1:2::/64')
})

test('signing in over a live session closes that one and no other, for the same user, another user and another restaurant', (t) => {
  const s = setup()
  const beta = s.restaurant('Beta')
  const tablet = s.signIn(s.alfa.admin)
  const elsewhere = s.signIn(s.alfa.admin)
  const again = s.signIn(s.alfa.admin, T + 1, tablet)
  assert.equal(tryTenantContext(s.platform, tablet, T + 2), null)
  assert.ok(tryTenantContext(s.platform, elsewhere, T + 2))
  const host = s.signIn(s.alfa.host, T + 2, again)
  assert.equal(tryTenantContext(s.platform, again, T + 3), null)
  const other = s.signIn(beta.admin, T + 3, host)
  assert.equal(row(s.alfa.db, host).closed_at, T + 3)
  assert.ok(tryTenantContext(s.platform, other, T + 4))

  const log = quiet(t)
  fail(beta.db, 'UPDATE')
  assert.ok(startSession(s.platform, beta.admin, { userAgent: CHROME, ip: '10.0.0.1' }, other, T + 5), 'the sign-in still works')
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not close the replaced session/)
})

test('a closed session is refused on its next request by every entry point, and the other session keeps working', () => {
  const s = setup()
  const tablet = s.signIn(s.alfa.admin)
  const desk = s.signIn(s.alfa.admin)
  const live = tryTenantContext(s.platform, tablet, T)!
  assert.ok(streamStillValid(live.db, tryTenantContext(s.platform, tablet, T)))
  assert.deepEqual(closeSession(s.platform, tryTenantContext(s.platform, desk, T)!, sid(tablet), T + 1), { ok: true })
  assert.equal(tryTenantContext(s.platform, tablet, T + 2), null)
  assert.equal(meOrUnavailable(s.platform, tablet, T + 2), null) // the page guard
  assert.throws(() => authorizedContext(s.platform, tablet, 'getPlan', T + 2), { message: ERR_UNAUTHENTICATED })
  assert.throws(() => authorizedRouteContext(s.platform, tablet, 'exportCustomers', T + 2), { message: ERR_UNAUTHENTICATED })
  const download = exportResponse(s.platform, new Request('http://x/api/export/customers', { headers: { cookie: `${SESSION_COOKIE}=${tablet}` } }), 'exportCustomers')
  assert.equal(download.status, 401)
  assert.ok(streamAccess(s.platform, tablet) instanceof Response)
  assert.equal(streamStillValid(live.db, tryTenantContext(s.platform, tablet, T + 2)), false)
  assert.ok(tryTenantContext(s.platform, desk, T + 2))
})

test('a sid with no row, of another user or of the wrong type is no session', () => {
  const s = setup()
  const id = sid(s.signIn(s.alfa.admin))
  assert.equal(tryTenantContext(s.platform, createSessionToken(1, s.alfa.id, T, 'no-such-row'), T), null)
  assert.equal(tryTenantContext(s.platform, createSessionToken(s.alfa.host.userId, s.alfa.id, T, id), T), null)
  for (const bad of [5, '', null]) assert.equal(readSessionToken(createSessionToken(1, s.alfa.id, T, bad as unknown as string), T), null, JSON.stringify(bad))
})

test('a cookie from before the upgrade (no sid) works for its 12 hours, is not listed and is still ended by "Salir" and a password change', () => {
  const s = setup()
  const old = createSessionToken(1, s.alfa.id, T)
  const ctx = tryTenantContext(s.platform, old, T + TTL - 1)!
  assert.equal(ctx.sessionId, null)
  assert.equal(tryTenantContext(s.platform, old, T + TTL), null)
  assert.deepEqual(listSessions(s.platform, ctx, T + 1).items, [])
  endTenantSessions(s.platform, old, T + 10)
  assert.equal(tryTenantContext(s.platform, old, T + 11), null)

  const second = createSessionToken(1, s.alfa.id, T + 20)
  assert.ok(tryTenantContext(s.platform, second, T + 21))
  resetPassword(s.alfa.db, 1, 'otra-clave-123', T + 30)
  assert.equal(tryTenantContext(s.platform, second, T + 31), null)
})

test('"Salir" ends every session of the user and only theirs', () => {
  const s = setup()
  const phone = s.signIn(s.alfa.host)
  const tablet = s.signIn(s.alfa.host)
  const boss = s.signIn(s.alfa.admin)
  endTenantSessions(s.platform, phone, T + 10)
  assert.equal(tryTenantContext(s.platform, tablet, T + 11), null)
  assert.deepEqual(listSessions(s.platform, tryTenantContext(s.platform, boss, T + 11)!, T + 11).items.map((i) => i.id), [sid(boss)])
})

test('"Salir" from a closed device, or one without a row, ends nobody\'s sessions', () => {
  const s = setup()
  const closed = s.signIn(s.alfa.host)
  const rowless = createSessionToken(s.alfa.host.userId, s.alfa.id, T, 'gone')
  const other = s.signIn(s.alfa.host)
  closeSession(s.platform, tryTenantContext(s.platform, s.signIn(s.alfa.admin), T)!, sid(closed), T + 1)
  endTenantSessions(s.platform, closed, T + 10)
  endTenantSessions(s.platform, rowless, T + 10)
  assert.ok(tryTenantContext(s.platform, other, T + 11))
  assert.equal((s.alfa.db.prepare('SELECT sessions_valid_after AS v FROM users WHERE id = ?').get(s.alfa.host.userId) as { v: number }).v, 0)
})

test('"Salir" with a failing row lookup ends nobody\'s sessions, logs it and does not confirm', (t) => {
  const s = setup()
  const token = s.signIn(s.alfa.host)
  s.alfa.db.exec('DROP TABLE sessions')
  const log = quiet(t)
  assert.equal(endTenantSessions(s.platform, token, T + 10), false)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not end the sessions/)
  assert.equal((s.alfa.db.prepare('SELECT sessions_valid_after AS v FROM users WHERE id = ?').get(s.alfa.host.userId) as { v: number }).v, 0)
})

test('last use moves only for requests of the person, and at most every 5 minutes', (t) => {
  const s = setup()
  const token = s.signIn(s.alfa.admin)
  const at = () => row(s.alfa.db, token).last_used_at - T
  authorizedContext(s.platform, token, 'getPlan', T + 5 * MIN - 1)
  assert.equal(at(), 0)
  authorizedContext(s.platform, token, 'getPlan', T + 5 * MIN)
  assert.equal(at(), 5 * MIN)

  const later = T + 65 * MIN
  assert.deepEqual([...BACKGROUND_OPERATIONS], ['listNotifications', 'getUnseenCount', 'markNotificationsSeen'])
  for (const op of BACKGROUND_OPERATIONS) authorizedContext(s.platform, token, op, later)
  meOrUnavailable(s.platform, token, later) // getMe
  tryTenantContext(s.platform, token, later) // the live channel's check
  const host = s.signIn(s.alfa.host)
  assert.throws(() => authorizedContext(s.platform, host, 'getMetrics', later), { message: ERR_FORBIDDEN })
  assert.equal(row(s.alfa.db, host).last_used_at, T)
  assert.equal(at(), 5 * MIN)

  authorizedContext(s.platform, token, 'deleteNotification', later)
  assert.equal(at(), 65 * MIN)
  authorizedRouteContext(s.platform, token, 'exportCustomers', later + 5 * MIN)
  assert.equal(at(), 70 * MIN)

  const log = quiet(t)
  fail(s.alfa.db, 'UPDATE')
  assert.ok(authorizedContext(s.platform, token, 'getPlan', later + 20 * MIN))
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not record the last use/)
})

test('the list and the request check agree in every situation of the spec', () => {
  const situations: [string, boolean, (s: ReturnType<typeof setup>, token: string) => number | void][] = [
    ['open', true, () => {}],
    ['closed from the list', false, (s, token) => void closeSession(s.platform, tryTenantContext(s.platform, s.signIn(s.alfa.admin), T)!, sid(token), T)],
    ['replaced in the same browser', false, (s, token) => void s.signIn(s.alfa.admin, T, token)],
    ['one millisecond short of 12 hours', true, () => TTL - 1],
    ['12 hours old', false, () => TTL],
    ['"Salir"', false, (s, token) => void endTenantSessions(s.platform, token, T + 1)],
    ['password change', false, (s) => void resetPassword(s.alfa.db, s.alfa.host.userId, 'otra-clave-123', T + 1)],
    ['opened at the very instant of the revocation', true, (s) => void resetPassword(s.alfa.db, s.alfa.host.userId, 'otra-clave-123', T)],
    ['user deactivated', false, (s) => void setUserActive(s.alfa.db, s.alfa.host.userId, false, T + 1)],
    ['user deleted', false, (s) => void deleteUser(s.alfa.db, s.alfa.host.userId, T + 1)],
    ['restaurant deleted and restored', false, (s) => {
      s.platform.exec("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'platform@example.com', 'x', 0)")
      assert.ok(deleteTenant(s.platform, s.alfa.id, 1, { confirmName: 'Alfa' }, T + 1).ok)
      assert.ok(restoreTenant(s.platform, s.alfa.id, T + 2).ok)
      s.alfa.db = tenantDb(s.platform, s.alfa.id)!
      return 3
    }],
    ['restaurant suspended and reactivated', true, (s, token) => {
      setTenantStatus(s.platform, s.alfa.id, TenantStatus.suspended, T + 1)
      assert.equal(tryTenantContext(s.platform, token, T + 2), null)
      setTenantStatus(s.platform, s.alfa.id, TenantStatus.active, T + 3)
      return 4
    }],
  ]
  for (const [name, works, apply] of situations) {
    const s = setup()
    const beta = s.restaurant('Beta')
    s.signIn(beta.admin)
    const token = s.signIn(s.alfa.host)
    const now = T + (apply(s, token) || 2)
    assert.equal(tryTenantContext(s.platform, token, now) !== null, works, name)
    const listed = listSessions(s.platform, tryTenantContext(s.platform, s.signIn(s.alfa.admin, now), now)!, now).items
    assert.equal(listed.some((i) => i.id === sid(token)), works, `${name}: listed`)
    assert.ok(listed.every((i) => i.email.endsWith('@alfa.example.com')), `${name}: another restaurant's session`)
  }
})

test('the list gives the latest use first, the server time, the restaurant zone and which one is the caller', () => {
  const s = setup()
  const mine = s.signIn(s.alfa.admin, T)
  const host = s.signIn(s.alfa.host, T + 1)
  const list = listSessions(s.platform, tryTenantContext(s.platform, mine, T + 2)!, T + 2)
  assert.equal(list.now, T + 2)
  assert.equal(list.timezone, 'America/Bogota')
  assert.deepEqual(list.items, [
    { id: sid(host), email: 'host@alfa.example.com', os: 'Windows', browser: 'Chrome', ip: '203.0.113.7', lastUsedAt: T + 1, openedAt: T + 1, current: false },
    { id: sid(mine), email: 'admin@alfa.example.com', os: 'Windows', browser: 'Chrome', ip: '203.0.113.7', lastUsedAt: T, openedAt: T, current: true },
  ])
})

test('rows are deleted 30 days after their session ended, only in this restaurant, and a failed delete still lists', (t) => {
  const s = setup()
  const beta = s.restaurant('Beta')
  const now = T + SESSION_KEEP_MS + TTL
  const insert = (db: typeof beta.db, id: string, openedAt: number, closedAt: number | null) =>
    db.prepare('INSERT INTO sessions (id, user_id, opened_at, last_used_at, closed_at) VALUES (?, 1, ?, ?, ?)').run(id, openedAt, openedAt, closedAt)
  insert(s.alfa.db, 'closed-30d', now - SESSION_KEEP_MS - 1000, now - SESSION_KEEP_MS)
  insert(s.alfa.db, 'closed-short', now - SESSION_KEEP_MS - 1000, now - SESSION_KEEP_MS + 1)
  insert(s.alfa.db, 'expired-30d', now - SESSION_KEEP_MS - TTL, null)
  insert(s.alfa.db, 'expired-short', now - SESSION_KEEP_MS - TTL + 1, null)
  insert(beta.db, 'closed-30d', 1, 1)
  const ctx = tryTenantContext(s.platform, createSessionToken(1, s.alfa.id, now), now)!
  listSessions(s.platform, ctx, now)
  assert.deepEqual(rows(s.alfa.db).map((r) => r.id).sort(), ['closed-short', 'expired-short'])
  assert.equal(rows(beta.db).length, 1)

  const log = quiet(t)
  fail(s.alfa.db, 'DELETE')
  const open = s.signIn(s.alfa.admin, now)
  assert.deepEqual(listSessions(s.platform, ctx, now + 1).items.map((i) => i.id), [sid(open, now)])
  listSessions(s.platform, ctx, now + 2 * SESSION_KEEP_MS)
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /could not delete old sessions/)
})

test('a deactivated or deleted user is neither listed nor closable, even with no revocation time', () => {
  for (const change of ['active = 0', 'deleted_at = 1']) {
    const s = setup()
    const host = s.signIn(s.alfa.host)
    const ctx = tryTenantContext(s.platform, s.signIn(s.alfa.admin), T)!
    s.alfa.db.prepare(`UPDATE users SET ${change} WHERE id = ?`).run(s.alfa.host.userId)
    assert.deepEqual(listSessions(s.platform, ctx, T + 1).items.map((i) => i.email), ['admin@alfa.example.com'], change)
    assert.equal(closeSession(s.platform, ctx, sid(host), T + 1).ok, false, change)
  }
})

test('the list is ordered by last use, not by when the session was opened', () => {
  const s = setup()
  const older = s.signIn(s.alfa.admin, T)
  const newer = s.signIn(s.alfa.host, T + 1)
  authorizedContext(s.platform, older, 'getPlan', T + 10 * MIN)
  const list = listSessions(s.platform, tryTenantContext(s.platform, older, T + 10 * MIN)!, T + 10 * MIN)
  assert.deepEqual(list.items.map((i) => i.id), [sid(older), sid(newer)])
})

test('close refuses the caller\'s own, unknown, foreign, closed, revoked and expired ids, and changes nothing', () => {
  const s = setup()
  const beta = s.restaurant('Beta')
  const mine = s.signIn(s.alfa.admin)
  const ctx = tryTenantContext(s.platform, mine, T)!
  const host = s.signIn(s.alfa.host)
  const foreign = s.signIn(beta.admin)
  const gone = 'Esa sesión ya estaba cerrada'
  const refused = (id: string, message: string, now = T + 5) => {
    const before = [rows(s.alfa.db), rows(beta.db)]
    const r = closeSession(s.platform, ctx, id, now)
    assert.equal(r.ok, false, id)
    assert.equal(es(!r.ok ? r.error : null), message)
    assert.deepEqual([rows(s.alfa.db), rows(beta.db)], before)
  }
  refused(sid(mine), 'Para cerrar esta sesión usa Salir')
  refused('no-such-id', gone)
  refused(sid(foreign), gone)
  refused(sid(host), gone, T + TTL)
  assert.deepEqual(closeSession(s.platform, ctx, sid(host), T + 1), { ok: true })
  refused(sid(host), gone)
  assert.equal(row(s.alfa.db, host).closed_at, T + 1)
  const revoked = s.signIn(s.alfa.host, T + 1)
  resetPassword(s.alfa.db, s.alfa.host.userId, 'otra-clave-123', T + 2)
  refused(sid(revoked, T + 1), gone)

  const old = tryTenantContext(s.platform, createSessionToken(1, s.alfa.id, T), T)!
  assert.deepEqual(closeSession(s.platform, old, sid(mine), T + 1), { ok: true }, 'an administrator without an id can close any session')
})

test('list and close belong to the settings permission: a host and no session are refused', () => {
  const s = setup()
  const host = s.signIn(s.alfa.host)
  for (const op of ['listSessions', 'closeSession'] as const) {
    assert.equal(OPERATIONS[op], 'settings')
    assert.throws(() => authorizedContext(s.platform, host, op, T), { message: ERR_FORBIDDEN })
    assert.throws(() => authorizedContext(s.platform, undefined, op, T), { message: ERR_UNAUTHENTICATED })
  }
})

// Server functions need a live request, so the wiring is checked on the source, as test/access.test.ts does.
test('login takes its cookie from startSession, fails as unavailable without it, and closeSession is a POST', () => {
  const api = readFileSync('src/server/api.ts', 'utf8')
  assert.doesNotMatch(api, /createSessionToken/)
  assert.match(api, /const token = sessions\.startSession\(platformDb\(\), res, [^\n]*getCookie\(SESSION_COOKIE\)\)\n\s*if \(!token\) return \{ ok: false as const, error: ERR_UNAVAILABLE \}\n\s*setCookie\(SESSION_COOKIE, token,/)
  assert.match(api, /closeSession = createServerFn\(\{ method: 'POST' \}\)/)
  assert.doesNotMatch(readFileSync('src/server/platform-api.ts', 'utf8'), /startSession/)
})
