import { platform, restaurant, switchPage, corrupt, booking, setStatus, link, stored, logged, NOW, TZ, DAY } from './survey-harness.ts'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, rmSync } from 'node:fs'
import { loadMigrations, migrate } from '../src/server/migrate.ts'
import { closeTenantDb, deleteTenant, openTenantDb, setTenantStatus } from '../src/server/tenants.ts'
import { TenantUnavailableError } from '../src/server/context.ts'
import { createSessionToken } from '../src/server/session.ts'
import { publicThrottle, surveyThrottle, tenantThrottle } from '../src/server/login-throttle.ts'
import { answerSurvey, createSurveyLink, getSurveyLink, publicSurvey, ERR_ANSWERED, ERR_LINK_CHANGED, ERR_NOT_SURVEYABLE } from '../src/server/surveys.ts'
import { parseAnswer } from '../src/lib/surveys.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { BookingStatus, BookingType, TenantStatus } from '../src/lib/stored-values.ts'

const good = { food: 5, ambience: 4, experience: 5, service: 4 }
const NOT_FOUND = { state: 'not-found' }
const open = (slug: unknown, token: unknown, now = NOW) => publicSurvey(platform, { slug, token }, now)
const send = (slug: unknown, token: unknown, over: object = {}, now = NOW) => answerSurvey(platform, { slug, token, ...good, ...over }, now)

test('the migration adds the table and refuses a half answer', () => {
  const all = loadMigrations('tenant')
  const at = all.findIndex((m) => m.path.endsWith('/026_surveys.sql'))
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, all.slice(0, at))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO bookings (id, type, table_id, pax, status, date, time, created_by, created_at, seated_at, finished_at) SELECT 1, 'reserva', id, 2, 'finalizada', '2026-10-19', '12:00', 1, 0, 0, 0 FROM tables LIMIT 1")
  migrate(db, all)
  db.exec("INSERT INTO surveys (booking_id, token_hash, created_by, created_at, expires_at, day) VALUES (1, 'h', 1, 0, 1, '2026-10-19')")
  assert.equal((db.prepare('SELECT status FROM surveys').get() as { status: string }).status, 'new')
  for (const bad of ['food = 3', 'answered_at = 1', "comment = 'x'", "origin = 'qr'", "status = 'done'", "answered_at = 1, origin = 'qr', food = 6, ambience = 1, experience = 1, service = 1"])
    assert.throws(() => db.exec(`UPDATE surveys SET ${bad}`), /CHECK/, bad)
  assert.throws(() => db.exec("INSERT INTO surveys (booking_id, token_hash, created_by, created_at, expires_at, day) VALUES (1, 'other', 1, 0, 1, '2026-10-19')"), /UNIQUE/)
})

test('the token is 256 bits, different each time, and only its hash is stored', () => {
  const h = restaurant('llaves')
  const id = booking(h)
  const token = link(h, id)
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(token, link(h))
  const row = stored(h, id)
  assert.equal(row.token_hash, createHash('sha256').update(token).digest('hex'))
  assert.doesNotMatch(JSON.stringify(row), new RegExp(token))
  assert.deepEqual([row.created_by, row.created_at, row.expires_at, row.day], [h.userId, NOW, NOW + 7 * DAY, '2026-10-19'])
})

test('a link only for a reservation that is seated or finished', () => {
  const h = restaurant('llegadas')
  for (const status of [BookingStatus.seated, BookingStatus.finished]) assert.ok(createSurveyLink(h.db, { bookingId: booking(h, status), seen: null, userId: h.userId }, TZ, NOW).ok, status)
  const refused = [
    booking(h, BookingStatus.upcoming),
    booking(h, BookingStatus.cancelled),
    booking(h, BookingStatus.seated, BookingType.walkIn),
    booking(h, BookingStatus.finished, BookingType.walkIn),
    999,
  ]
  for (const bookingId of refused) {
    assert.deepEqual(createSurveyLink(h.db, { bookingId, seen: null, userId: h.userId }, TZ, NOW), { ok: false, error: ERR_NOT_SURVEYABLE })
    assert.deepEqual(getSurveyLink(h.db, bookingId, NOW), { ok: false, error: ERR_NOT_SURVEYABLE })
  }
  assert.equal((h.db.prepare('SELECT COUNT(*) AS n FROM surveys').get() as { n: number }).n, 2)
  assert.equal(tr('es', ERR_NOT_SURVEYABLE), 'La encuesta es solo para reservas que ya llegaron.')
})

test('one working link: replacing names the link that was seen, and keeps the survey', () => {
  const h = restaurant('reemplazo')
  const id = booking(h)
  assert.deepEqual(getSurveyLink(h.db, id, NOW), { ok: true, link: { state: 'none' } })
  const first = link(h, id)
  assert.deepEqual(getSurveyLink(h.db, id, NOW), { ok: true, link: { state: 'active', createdAt: NOW, expiresAt: NOW + 7 * DAY } })
  // Another device that saw no link, or an older one.
  for (const seen of [null, NOW - 1]) assert.deepEqual(createSurveyLink(h.db, { bookingId: id, seen, userId: h.userId }, TZ, NOW + 1), { ok: false, error: ERR_LINK_CHANGED })
  assert.equal(open(h.slug, first).state, 'open')
  h.db.exec("UPDATE surveys SET status = 'follow_up'")
  const second = link(h, id, NOW, NOW + DAY)
  assert.deepEqual(open(h.slug, first), NOT_FOUND)
  assert.deepEqual(send(h.slug, first), NOT_FOUND)
  assert.equal(open(h.slug, second).state, 'open')
  const row = stored(h, id)
  assert.deepEqual([row.status, row.created_at, row.expires_at, row.day], ['follow_up', NOW + DAY, NOW + 8 * DAY, '2026-10-20'])
  assert.equal(send(h.slug, second).state, 'sent')
  assert.deepEqual(createSurveyLink(h.db, { bookingId: id, seen: NOW + DAY, userId: h.userId }, TZ, NOW + DAY), { ok: false, error: ERR_ANSWERED })
  assert.equal((getSurveyLink(h.db, id, NOW) as { link: { state: string } }).link.state, 'answered')
})

test('answering: trimmed comment, origin, the day in the restaurant zone, once, status untouched', () => {
  const h = restaurant('respuesta')
  const id = booking(h)
  const token = link(h, id)
  const late = Date.UTC(2026, 9, 21, 3, 0) // still the 20th in Bogotá
  assert.deepEqual(send(h.slug, token, { comment: '  Muy\nrico \n', src: 'qr' }, late), { state: 'sent' })
  const row = stored(h, id)
  assert.deepEqual([row.food, row.ambience, row.experience, row.service, row.comment, row.origin, row.answered_at, row.day, row.status], [5, 4, 5, 4, 'Muy\nrico', 'qr', late, '2026-10-20', 'new'])
  assert.deepEqual(send(h.slug, token, { food: 1 }, late), { state: 'used' })
  assert.equal(stored(h, id).food, 5)
  for (const [comment, src] of [['', undefined], ['   \t', 'other'], [' \n\r\n ', 'QR'], [undefined, 7]] as const) {
    const other = booking(h)
    assert.deepEqual(send(h.slug, link(h, other), { comment, src }), { state: 'sent' })
    assert.deepEqual([stored(h, other).comment, stored(h, other).origin], [null, 'booking'])
  }
})

test('ratings are whole numbers from 1 to 5, the comment up to 1000 once trimmed', () => {
  for (const bad of [undefined, 0, 6, 4.5, '5', null]) {
    const res = parseAnswer({ ...good, service: bad })
    assert.ok(!res.ok, String(bad))
    assert.deepEqual(Object.keys(res.fields), ['service'])
  }
  const long = 'x'.repeat(1000)
  for (const comment of [long, `  ${long}  `]) {
    const res = parseAnswer({ ...good, comment })
    assert.ok(res.ok)
    assert.equal(res.answer.comment, long)
  }
  for (const comment of [`${long}x`, 5, {}]) {
    const res = parseAnswer({ ...good, comment })
    assert.ok(!res.ok)
    assert.deepEqual(res.fields.comment, msg('survey.error.comment', { max: 1000 }))
  }
  assert.ok(!parseAnswer(null).ok)
  // NUL goes, also from a comment that is otherwise valid: SQLite stops at it.
  for (const [comment, kept] of [['muy\0 rico', 'muy rico'], ['\0', null]] as const) {
    const res = parseAnswer({ ...good, comment })
    assert.ok(res.ok)
    assert.equal(res.answer.comment, kept)
  }
  const h = restaurant('invalida')
  const id = booking(h)
  const res = send(h.slug, link(h, id), { food: 0, comment: '\0' })
  assert.equal(res.state, 'invalid')
  assert.equal(stored(h, id).answered_at, null)
})

// Requirement 12, every row, with the page on and off, opening and sending.
for (const on of [true, false]) {
  test(`what each link answers, page ${on ? 'on' : 'off'}`, () => {
    const h = restaurant(`tabla-${on ? 'on' : 'off'}`)
    const other = restaurant(`ajena-${on ? 'on' : 'off'}`)
    for (const t of [h, other]) switchPage(t, on)
    const both = (token: unknown, expected: string, now = NOW, slug: string = h.slug) => {
      assert.equal(open(slug, token, now).state, expected, `opening: ${expected}`)
      assert.equal(send(slug, token, {}, now).state, expected, `sending: ${expected}`)
    }
    // Unknown, foreign, malformed, no token and unknown restaurant: the same value.
    for (const token of ['A'.repeat(43), link(other), 'A'.repeat(42), 'A'.repeat(44), 'x'.repeat(5000), `${'A'.repeat(42)}!`, undefined, 7, ['x']]) both(token, 'not-found')
    const token = link(h)
    for (const slug of ['nadie', 'Tabla-on', 'x'.repeat(5000)]) both(token, 'not-found', NOW, slug)

    const open_ = booking(h)
    const live = link(h, open_)
    assert.deepEqual(open(h.slug, live), { state: 'open', name: h.name })
    assert.equal(open(h.slug, live, NOW + 7 * DAY - 1).state, 'open')
    both(live, 'expired', NOW + 7 * DAY)
    // A bad rating with a link that is not open gets the link's answer.
    assert.equal(send(h.slug, live, { food: 9 }, NOW + 7 * DAY).state, 'expired')

    // Undone: not found until seated again; expired and then undone still reads expired.
    setStatus(h, open_, BookingStatus.upcoming)
    both(live, 'not-found')
    both(live, 'expired', NOW + 7 * DAY)
    assert.equal(stored(h, open_).answered_at, null)
    setStatus(h, open_, BookingStatus.seated)
    assert.equal(send(h.slug, live).state, 'sent')
    both(live, 'used')
    both(live, 'used', NOW + 8 * DAY) // answered wins over expired
    setStatus(h, open_, BookingStatus.cancelled)
    both(live, 'used')
    assert.deepEqual(open(h.slug, live), { state: 'used', name: h.name })
    assert.equal(send(h.slug, live, { food: 9 }).state, 'used')

    // Suspended: not found, whatever the link, and nothing is stored.
    const waiting = booking(h)
    const unused = link(h, waiting)
    setTenantStatus(platform, h.id, TenantStatus.suspended)
    for (const t of [live, unused]) both(t, 'not-found')
    assert.equal(stored(h, waiting).answered_at, null)
  })
}

test('the seating undone between the page and the send stores nothing; two sends store one', () => {
  const h = restaurant('carrera')
  const id = booking(h, BookingStatus.seated)
  const token = link(h, id)
  assert.equal(open(h.slug, token).state, 'open')
  setStatus(h, id, BookingStatus.upcoming)
  assert.deepEqual(send(h.slug, token), NOT_FOUND)
  assert.equal(stored(h, id).answered_at, null)
  setStatus(h, id, BookingStatus.seated)
  assert.deepEqual([send(h.slug, token).state, send(h.slug, token).state], ['sent', 'used'])
})

test('a token is searched only in the restaurant of the slug', () => {
  const a = restaurant('aisla-a')
  const b = restaurant('aisla-b')
  const token = link(a)
  link(b)
  assert.deepEqual(open('aisla-b', token), NOT_FOUND)
  assert.deepEqual(send('aisla-b', token), NOT_FOUND)
  assert.equal((b.db.prepare('SELECT COUNT(*) AS n FROM surveys WHERE answered_at IS NOT NULL').get() as { n: number }).n, 0)
})

test('a missing, corrupt or unreadable database: unavailable with the page on, not found and one log line with it off', () => {
  const token = 'B'.repeat(43)
  const gone = restaurant('falta')
  closeTenantDb(gone.dbPath)
  for (const f of [gone.dbPath, `${gone.dbPath}-wal`, `${gone.dbPath}-shm`]) rmSync(f, { force: true })
  const broken = restaurant('danada')
  corrupt(broken)
  const unreadable = restaurant('ilegible')
  unreadable.db.exec('ALTER TABLE surveys RENAME TO elsewhere')
  for (const h of [gone, broken, unreadable]) {
    const runs: (() => unknown)[] = [() => open(h.slug, token), () => send(h.slug, token)]
    switchPage(h, true)
    logged(() => {
      for (const run of runs) assert.throws(run, h === unreadable ? /surveys/ : TenantUnavailableError)
    })
    switchPage(h, false)
    for (const run of runs) {
      const { value, lines } = logged(run)
      assert.deepEqual(value, NOT_FOUND)
      assert.equal(lines.length, 1)
      assert.doesNotMatch(lines[0], new RegExp(token))
    }
    // A malformed token opens nothing and logs nothing.
    assert.deepEqual(logged(() => open(h.slug, 'short')).lines, [])
  }
  assert.ok(!existsSync(gone.dbPath))
})

test('sending: 60 per 15 minutes per address, apart from the other limits', () => {
  const now = 5_000_000
  for (let i = 0; i < 60; i++) assert.equal(surveyThrottle('203.0.113.50', now), 0)
  assert.equal(surveyThrottle('203.0.113.50', now), 900)
  assert.equal(surveyThrottle('203.0.113.51', now), 0)
  assert.equal(publicThrottle('203.0.113.50', now), 0)
  assert.equal(tenantThrottle.retryAfter('a@x.co', '203.0.113.50', now), 0)
  assert.equal(surveyThrottle('203.0.113.50', now + 900_000), 0)
})

test('the server functions: public ones are POST, count first and take anything; staff ones give the path once', async () => {
  const source = await import('node:fs').then((fs) => fs.readFileSync('src/server/api.ts', 'utf8'))
  for (const name of ['getPublicSurvey', 'submitPublicSurvey', 'createSurveyLink']) assert.match(source, new RegExp(`export const ${name} = createServerFn\\(\\{ method: 'POST' \\}\\)`))

  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown>; __ip?: string; __session?: string }
  g.__platform = platform
  g.__ip = '203.0.113.60'
  delete process.env.APP_URL // one exported by the shell must not decide what the answers say
  type Fn = ((o: { data: unknown }) => Promise<any>) & { validate: (data: unknown) => unknown }
  const api = (await import('../src/server/api.ts')) as unknown as Record<'getPublicSurvey' | 'submitPublicSurvey' | 'getSurveyLink' | 'createSurveyLink', Fn>
  const call = async (fn: Fn, data: unknown) => {
    g.__response = {}
    return { answer: await fn({ data }), response: g.__response }
  }
  for (const data of [undefined, null, 5, 'x', [], {}]) {
    for (const fn of [api.getPublicSurvey, api.submitPublicSurvey]) assert.equal(fn.validate(data), data)
    const log = mock.method(console, 'error', () => {})
    assert.equal((await call(api.getPublicSurvey, data)).answer.state, 'not-found')
    assert.deepEqual(await call(api.submitPublicSurvey, data), { answer: { state: 'not-found' }, response: { status: 404 } })
    assert.equal(log.mock.callCount(), 0)
    log.mock.restore()
  }

  const h = restaurant('funciones')
  switchPage(h, true)
  const id = booking(h)
  g.__session = createSessionToken(h.userId, h.id)
  assert.deepEqual((await call(api.getSurveyLink, { bookingId: id })).answer, { ok: true, link: { state: 'none' }, timezone: h.timezone, publicAddress: { available: false } })
  const made = (await call(api.createSurveyLink, { bookingId: id, seen: null })).answer
  assert.deepEqual(Object.keys(made).sort(), ['expiresAt', 'ok', 'path', 'publicAddress'])
  const [, token] = /^\/r\/funciones\/survey\/([A-Za-z0-9_-]{43})$/.exec(made.path)!
  h.db.exec("UPDATE users SET role = 'host'")
  assert.equal((await call(api.getSurveyLink, { bookingId: id })).answer.ok, true)
  g.__session = undefined
  for (const fn of [api.getSurveyLink, api.createSurveyLink]) await assert.rejects(() => fn({ data: { bookingId: id, seen: null } }), /No autenticado/)

  // Exactly the name and the state reach the browser: no booking, diner, date or switch.
  assert.deepEqual((await call(api.getPublicSurvey, { slug: h.slug, token })).answer, { state: 'open', name: h.name })
  assert.deepEqual((await call(api.submitPublicSurvey, { slug: h.slug, token, ...good })).answer, { state: 'sent' })
  assert.deepEqual((await call(api.getPublicSurvey, { slug: h.slug, token })).answer, { state: 'used', name: h.name })

  const down = restaurant('funciones-rota')
  switchPage(down, true)
  corrupt(down)
  const lost = restaurant('funciones-falta')
  switchPage(lost, true)
  closeTenantDb(lost.dbPath)
  for (const f of [lost.dbPath, `${lost.dbPath}-wal`, `${lost.dbPath}-shm`]) rmSync(f, { force: true })
  const log = mock.method(console, 'error', () => {})
  for (const { slug } of [down, lost]) {
    for (const fn of [api.getPublicSurvey, api.submitPublicSurvey]) assert.deepEqual(await call(fn, { slug, token }), { answer: { state: 'unavailable' }, response: { status: 503 } })
  }
  assert.ok(!existsSync(lost.dbPath))
  log.mock.restore()

  g.__ip = '203.0.113.61'
  for (let i = 0; i < 60; i++) assert.notEqual((await call(api.submitPublicSurvey, null)).answer.state, 'throttled')
  const over = await call(api.submitPublicSurvey, { slug: h.slug, token, ...good })
  assert.deepEqual(over.answer, { state: 'throttled' })
  assert.equal(over.response.status, 429)
  assert.ok(Number(over.response['Retry-After']) > 0)
  g.__ip = undefined
})

test('a deleted restaurant: not found, opening and sending, and nothing is stored', () => {
  const h = restaurant('borrada')
  switchPage(h, true)
  const id = booking(h)
  const token = link(h, id)
  assert.ok(deleteTenant(platform, h.id, 1, { confirmName: h.name }).ok)
  assert.deepEqual([open(h.slug, token), send(h.slug, token)], [NOT_FOUND, NOT_FOUND])
  assert.equal((openTenantDb(h.dbPath).prepare('SELECT answered_at AS at FROM surveys WHERE booking_id = ?').get(id) as { at: number | null }).at, null)
})

// Single use: the write checks again what the look-up saw. Reading the comment is the step between the two, so a getter
// there changes the row "meanwhile".
test('what changes between reading the link and writing the answer is not overwritten', () => {
  const h = restaurant('entretanto')
  const cases: [string, string, (id: number) => unknown][] = [
    ['answered', 'used', (id) => h.db.prepare("UPDATE surveys SET food = 1, ambience = 1, experience = 1, service = 1, origin = 'qr', answered_at = ? WHERE booking_id = ?").run(NOW, id)],
    ['expired', 'expired', (id) => h.db.prepare('UPDATE surveys SET expires_at = ? WHERE booking_id = ?').run(NOW, id)],
    ['unseated', 'not-found', (id) => setStatus(h, id, BookingStatus.upcoming)],
  ]
  for (const [name, state, meanwhile] of cases) {
    const id = booking(h)
    const token = link(h, id)
    const data = { slug: h.slug, token, ...good, get comment() { meanwhile(id); return 'tarde' } }
    assert.equal(answerSurvey(platform, data, NOW).state, state, name)
    assert.deepEqual([stored(h, id).comment, stored(h, id).food], [null, name === 'answered' ? 1 : null], name)
  }
})

test('opening a link counts toward the public pages limit, with and without a token, and a refusal logs nothing', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown>; __ip?: string }
  g.__platform = platform
  g.__ip = '203.0.113.70'
  g.__response = {}
  const api = (await import('../src/server/api.ts')) as unknown as Record<'getPublicSurvey' | 'submitPublicSurvey', (o: { data: unknown }) => Promise<any>>
  const h = restaurant('visitas')
  const token = link(h, booking(h), null, Date.now()) // the server functions use the real clock
  const log = mock.method(console, 'error', () => {})
  try {
    for (let i = 0; i < 120; i++) assert.notEqual((await api.getPublicSurvey({ data: i % 2 ? { slug: h.slug } : { slug: 'nadie', token } })).state, 'throttled')
    for (const data of [{ slug: h.slug, token }, { slug: h.slug }]) assert.deepEqual(await api.getPublicSurvey({ data }), { state: 'throttled' })
    assert.equal(g.__response.status, 429)
    assert.ok(Number(g.__response['Retry-After']) > 0)
    // Sending has its own limit: the same address still sends.
    assert.equal((await api.submitPublicSurvey({ data: { slug: h.slug, token, ...good } })).state, 'sent')
    assert.equal(log.mock.callCount(), 0)
  } finally {
    log.mock.restore()
    g.__ip = undefined
  }
})
