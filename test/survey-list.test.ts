import { platform, restaurant, booking, setStatus, link, NOW, TZ, DAY, type House } from './survey-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadMigrations, migrate } from '../src/server/migrate.ts'
import { createSessionToken } from '../src/server/session.ts'
import { answerSurvey, createSurveyLink } from '../src/server/surveys.ts'
import { ERR_NO_SURVEY, ERR_NOTE_EMPTY, ERR_NOTE_LIMIT, ERR_NOTE_LONG, ERR_STATUS_CHANGED, addSurveyComment, deleteSurveyComment, listSurveys, setSurveyStatus } from '../src/server/survey-list.ts'
import { searchText } from '../src/server/customers.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'
import { formatRating } from '../src/lib/surveys.ts'
import { todayIn } from '../src/lib/dates.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const list = (h: House, search: object = {}, now = NOW) => listSurveys(h.db, surveysSearchSchema.parse(search), TZ, now)
const idOf = (h: House, bookingId: number) => (h.db.prepare('SELECT id FROM surveys WHERE booking_id = ?').get(bookingId) as { id: number }).id
// A survey with its link made at `at` and, with ratings, answered then.
function survey(h: House, { at = NOW, ratings, comment, bookingId = booking(h) }: { at?: number; ratings?: number | [number, number, number, number]; comment?: string; bookingId?: number } = {}) {
  const token = link(h, bookingId, null, at)
  if (ratings !== undefined) {
    const [food, ambience, experience, service] = typeof ratings === 'number' ? [ratings, ratings, ratings, ratings] : ratings
    assert.equal(answerSurvey(platform, { slug: h.slug, token, food, ambience, experience, service, comment }, at).state, 'sent')
  }
  return { id: idOf(h, bookingId), bookingId }
}
const customer = (h: House, bookingId: number, name: string, phone: string, email: string | null = null) =>
  h.db.prepare('UPDATE customers SET name = ?, phone = ?, email = ?, search = ? WHERE id = (SELECT customer_id FROM bookings WHERE id = ?)').run(name, phone, email, searchText(name, phone, email), bookingId)
const ids = (p: ReturnType<typeof list>) => p.items.map((s) => s.id)

test('the migration adds the comments and refuses an empty or a long one', () => {
  const all = loadMigrations('tenant')
  const at = all.findIndex((m) => m.path.endsWith('/027_survey_comments.sql'))
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, all.slice(0, at))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO bookings (id, type, table_id, pax, status, date, time, created_by, created_at, seated_at, finished_at) SELECT 1, 'reserva', id, 2, 'finalizada', '2026-10-19', '12:00', 1, 0, 0, 0 FROM tables LIMIT 1")
  db.exec("INSERT INTO surveys (id, booking_id, token_hash, created_by, created_at, expires_at, day) VALUES (1, 1, 'h', 1, 0, 1, '2026-10-19')")
  migrate(db, all)
  db.exec("INSERT INTO survey_comments (survey_id, text, created_by, created_at) VALUES (1, 'ok', 1, 0)")
  for (const value of ['', 'a'.repeat(501)]) assert.throws(() => db.prepare('INSERT INTO survey_comments (survey_id, text, created_by, created_at) VALUES (1, ?, 1, 0)').run(value), /CHECK/)
  assert.throws(() => db.exec("INSERT INTO survey_comments (survey_id, text, created_by, created_at) VALUES (99, 'x', 1, 0)"), /FOREIGN KEY/)
})

test('a card: what it carries, answered, waiting and lapsed', () => {
  const h = restaurant('ficha')
  const answered = survey(h, { ratings: [5, 4, 5, 4] })
  const waiting = survey(h)
  const [a, w] = [answered.id, waiting.id].map((id) => list(h).items.find((s) => s.id === id)!)
  const date = todayIn(TZ, NOW)
  assert.deepEqual([a.status, a.origin, a.linkDate, a.bookingDate, a.answerDate, a.average, a.comment], ['new', 'booking', date, '2026-10-19', date, 4.5, null])
  assert.equal(a.customer?.name, 'Zoila Prueba')
  assert.deepEqual([w.ratings, w.average, w.answerDate, w.origin, w.lapsed], [null, null, null, null, false])
  assert.equal(list(h, { days: 30 }, NOW + 8 * DAY).items.find((s) => s.id === waiting.id)!.lapsed, true)
})

test('the period includes today and the days before, and a range its two ends', () => {
  const h = restaurant('periodo')
  const [today, sixth, seventh, old] = [0, 6, 7, 40].map((ago) => survey(h, { at: NOW - ago * DAY, ratings: 3 }).id)
  assert.deepEqual(ids(list(h)), [today, sixth])
  assert.deepEqual(ids(list(h, { days: 30 })), [today, sixth, seventh])
  assert.deepEqual(ids(list(h, { days: 90 })), [today, sixth, seventh, old])
  const range = { from: todayIn(TZ, NOW - 7 * DAY), to: todayIn(TZ, NOW - 6 * DAY) }
  assert.deepEqual(ids(list(h, range)), [sixth, seventh])
  // A backwards or too long range is ignored.
  for (const bad of [{ from: range.to, to: range.from }, { from: '2020-01-01', to: range.to }]) assert.deepEqual(ids(list(h, bad)), [today, sixth], bad.from)
})

test('the order is total, unanswered ones go last by rating, and pages do not repeat', () => {
  const h = restaurant('orden')
  const tied = Array.from({ length: 25 }, () => survey(h, { ratings: 4 }).id)
  const newestFirst = [...tied].reverse()
  for (const sort of [undefined, 'best', 'worst']) {
    const pages = [1, 2, 3].map((page) => list(h, { sort, page }))
    assert.deepEqual(pages.flatMap(ids), newestFirst, String(sort))
    assert.deepEqual([pages[0].total, pages[0].pages, pages[2].items.length], [25, 3, 5])
  }
  assert.deepEqual(ids(list(h, { sort: 'oldest' })), tied.slice(0, 10))
  assert.equal(list(h, { page: 99 }).page, 3)

  const o = restaurant('orden-notas')
  const [low, none, high] = [survey(o, { at: NOW - DAY, ratings: 1 }).id, survey(o).id, survey(o, { at: NOW - 2 * DAY, ratings: 5 }).id]
  assert.deepEqual(ids(list(o)), [none, low, high])
  assert.deepEqual(ids(list(o, { sort: 'best' })), [high, low, none])
  assert.deepEqual(ids(list(o, { sort: 'worst' })), [low, high, none])
})

test('the status filter and the search by name, phone and email', () => {
  const h = restaurant('busqueda')
  const ana = survey(h, { ratings: 5 })
  const luis = survey(h)
  customer(h, ana.bookingId, 'Ana Señal', '3001234567', 'ana@correo.co')
  customer(h, luis.bookingId, 'Luis Mótest', '3119876543')
  for (const q of ['senal', 'SEÑAL', '300 123', '300-123', 'ana@correo']) assert.deepEqual(ids(list(h, { q })), [ana.id], q)
  for (const q of ['%', '_', 'nadie']) assert.deepEqual(ids(list(h, { q })), [], q)
  setSurveyStatus(h.db, { id: luis.id, status: 'follow_up', seen: 'new', userId: h.userId })
  assert.deepEqual(ids(list(h, { status: 'follow_up' })), [luis.id])
  assert.deepEqual([list(h, { q: 'nadie' }).any, list(restaurant('vacia')).any], [true, false])
})

test('an unanswered survey leaves with its booking undone, and an answered one stays', () => {
  const h = restaurant('deshacer')
  const answered = survey(h, { ratings: 5 })
  const open = survey(h)
  for (const s of [answered, open]) setStatus(h, s.bookingId, BookingStatus.upcoming)
  assert.deepEqual(ids(list(h)), [answered.id])
  assert.deepEqual([list(h).general.ratings, list(h).general.customers], [1, 1])
})

test('averages over all and over the period, whatever the filters, and "N/A" without answers', () => {
  const h = restaurant('promedios')
  const empty = list(h).general
  assert.deepEqual([empty.overall, empty.food, formatRating(empty.overall), empty.ratings], [null, null, 'N/A', 0])
  survey(h, { at: NOW - 40 * DAY, ratings: 2 })
  survey(h, { ratings: 5 })
  for (const search of [{}, { status: 'replied' }, { q: 'nadie' }, { sort: 'worst' }]) {
    const page = list(h, search)
    assert.deepEqual([page.general.overall, page.general.service, page.period.overall], [3.5, 3.5, 5], JSON.stringify(search))
  }
  assert.deepEqual([formatRating(3.5), formatRating(14 / 3), formatRating(4)], ['3.5', '4.67', '4'])
})

test('the three totals', () => {
  const h = restaurant('totales')
  const first = survey(h, { ratings: 5, comment: 'Muy rico' })
  const second = booking(h)
  h.db.prepare('UPDATE bookings SET customer_id = (SELECT customer_id FROM bookings WHERE id = ?) WHERE id = ?').run(first.bookingId, second)
  survey(h, { bookingId: second, ratings: 4 })
  survey(h, { at: NOW - 8 * DAY })
  setStatus(h, survey(h).bookingId, BookingStatus.upcoming)
  const { general, period } = list(h)
  assert.deepEqual([general.ratings, general.comments, general.customers], [2, 1, 2])
  assert.deepEqual([period.ratings, period.comments, period.customers], [2, 1, 1])
})

test('a status over a newer one is refused, and neither the answer nor a new link touches it', () => {
  const h = restaurant('estados')
  const id = booking(h)
  const token = link(h, id)
  const s = idOf(h, id)
  const set = (status: 'in_progress' | 'replied', seen: 'new' | 'in_progress') => setSurveyStatus(h.db, { id: s, status, seen, userId: h.userId })
  assert.deepEqual(set('in_progress', 'new'), { ok: true })
  assert.deepEqual(set('replied', 'new'), { ok: false, error: ERR_STATUS_CHANGED })
  assert.equal(answerSurvey(platform, { slug: h.slug, token, food: 1, ambience: 1, experience: 1, service: 1 }, NOW).state, 'sent')
  assert.equal(list(h).items[0].status, 'in_progress')
  assert.deepEqual(setSurveyStatus(h.db, { id: 999, status: 'new', seen: 'new', userId: h.userId }), { ok: false, error: ERR_NO_SURVEY })

  const again = booking(h)
  link(h, again)
  addSurveyComment(h.db, { surveyId: idOf(h, again), text: 'x', userId: h.userId })
  setSurveyStatus(h.db, { id: idOf(h, again), status: 'replied', seen: 'new', userId: h.userId })
  assert.ok(createSurveyLink(h.db, { bookingId: again, seen: NOW, userId: h.userId }, TZ, NOW + 1).ok)
  const kept = list(h).items.find((i) => i.id === idOf(h, again))!
  assert.deepEqual([kept.status, kept.notes.length], ['replied', 1])
})

test('comments: trimmed, 1 to 500, up to 50 not counting deleted ones, with author and date', () => {
  const h = restaurant('notas')
  const { id: surveyId } = survey(h)
  const add = (value: string) => addSurveyComment(h.db, { surveyId, text: value, userId: h.userId }, NOW)
  const notes = () => list(h).items[0].notes
  for (const [value, error] of [['', ERR_NOTE_EMPTY], ['  \n ', ERR_NOTE_EMPTY], ['a'.repeat(501), ERR_NOTE_LONG]] as const) assert.deepEqual(add(value), { ok: false, error, fields: { text: error } })
  assert.deepEqual(add(`  ${'a'.repeat(500)}  `), { ok: true })
  assert.deepEqual([notes()[0].text.length, notes()[0].author, notes()[0].createdAt], [500, 'notas@x.co', NOW])
  for (let i = 1; i < 50; i++) assert.ok(add(`n${i}`).ok)
  assert.deepEqual(add('one more'), { ok: false, error: ERR_NOTE_LIMIT })
  const gone = notes()[0].id
  for (let i = 0; i < 2; i++) assert.deepEqual(deleteSurveyComment(h.db, { id: gone, userId: h.userId }, NOW + i), { ok: true })
  assert.deepEqual({ ...(h.db.prepare('SELECT deleted_at AS at, deleted_by AS by FROM survey_comments WHERE id = ?').get(gone) as object) }, { at: NOW, by: h.userId })
  assert.ok(add('one more').ok)
  assert.equal(notes().length, 50)
  assert.deepEqual(addSurveyComment(h.db, { surveyId: 999, text: 'x', userId: h.userId }), { ok: false, error: ERR_NO_SURVEY })
})

test('the address: defaults and bad values are dropped', () => {
  assert.deepEqual(surveysSearchSchema.parse({ status: 'follow_up', days: 30, sort: 'worst' }), { status: 'follow_up', days: 30, sort: 'worst' })
  const bad = surveysSearchSchema.parse({ status: 'x', days: 7, sort: 'recent', from: '2026-02-30', to: 'no', page: -1, q: 'a'.repeat(101), other: 1 })
  assert.deepEqual(Object.values(bad).filter((v) => v !== undefined), [])
})

test('kept surveys come back as stored whatever the criteria, without repeating the page or changing its totals', () => {
  const h = restaurant('conservadas')
  const listed = survey(h)
  const waiting = booking(h)
  link(h, waiting)
  const off = idOf(h, waiting)
  addSurveyComment(h.db, { surveyId: off, text: 'llamar', userId: h.userId }, NOW)
  setSurveyStatus(h.db, { id: off, status: 'replied', seen: 'new', userId: h.userId })
  const search = surveysSearchSchema.parse({ status: 'new' })
  const plain = listSurveys(h.db, search, TZ, NOW)
  assert.deepEqual([plain.items.map((s) => s.id), plain.kept], [[listed.id], []])
  const read = (keep: number[], criteria: object = {}) => listSurveys(h.db, { ...search, ...criteria, keep }, TZ, NOW)
  const { kept, ...rest } = read([off, off, listed.id, 999])
  const { kept: _, ...without } = plain
  assert.deepEqual(rest, without)
  assert.deepEqual(kept.map((s) => [s.id, s.status, s.notes.map((n) => n.text)]), [[off, 'replied', ['llamar']]])
  // Nor the period, the text, the page or the booking condition hold it back.
  h.db.prepare("UPDATE bookings SET status = 'cancelada' WHERE id = ?").run(waiting)
  assert.deepEqual(read([off], { from: '2020-01-01', to: '2020-01-02', q: 'nadie', page: 5 }).kept.map((s) => s.id), [off])
  assert.deepEqual(read([]).kept, [])
})

test('which kept surveys the list accepts: up to 100 positive whole numbers', async () => {
  const api = (await import('../src/server/api.ts')) as unknown as { listSurveys: { validate: { parse: (data: unknown) => { keep?: number[] } } } }
  const parse = (keep?: unknown) => api.listSurveys.validate.parse({ keep }).keep
  const most = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.deepEqual([parse(most), parse([]), parse()], [most, [], undefined])
  for (const bad of [[...most, 101], [0], [-1], [1.5], ['1'], 1, null]) assert.throws(() => parse(bad), JSON.stringify(bad))
})

test('a host reaches none of the four functions', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string }
  g.__platform = platform
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o: { data: unknown }) => Promise<any>>
  const h = restaurant('anfitrion')
  const { id } = survey(h)
  const calls = { listSurveys: {}, setSurveyStatus: { id, status: 'replied', seen: 'new' }, addSurveyComment: { surveyId: id, text: 'x' }, deleteSurveyComment: { id: 1 } }
  g.__session = createSessionToken(h.userId, h.id)
  assert.equal((await api.addSurveyComment({ data: calls.addSurveyComment })).ok, true)
  h.db.exec("UPDATE users SET role = 'host'")
  for (const [name, data] of Object.entries(calls)) await assert.rejects(async () => api[name]({ data }), /No autorizado/, name)
  assert.equal((h.db.prepare("SELECT status FROM surveys").get() as { status: string }).status, 'new')
})

test('an administrator\'s calls reach the restaurant\'s database with their criteria', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string }
  g.__platform = platform
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o: { data: unknown }) => Promise<any>>
  const h = restaurant('admin')
  const ana = survey(h)
  const luis = survey(h)
  customer(h, ana.bookingId, 'Ana Señal', '3001234567')
  g.__session = createSessionToken(h.userId, h.id)
  assert.deepEqual(await api.setSurveyStatus({ data: { id: luis.id, status: 'follow_up', seen: 'new' } }), { ok: true })
  assert.deepEqual(h.db.prepare('SELECT status, updated_by AS by FROM surveys WHERE id = ?').all(luis.id).map((r) => ({ ...r })), [{ status: 'follow_up', by: h.userId }])
  // A range around the fixtures' date: without the criteria the list would be the last 7 days, or both surveys.
  const range = { from: '2026-10-01', to: '2026-10-31' }
  assert.equal((await api.listSurveys({ data: range })).account, `${h.id}:${h.userId}`, 'whose list it is')
  assert.deepEqual(ids(await api.listSurveys({ data: { ...range, status: 'follow_up' } })), [luis.id])
  assert.deepEqual(ids(await api.listSurveys({ data: { ...range, q: 'señal' } })), [ana.id])
  await api.addSurveyComment({ data: { surveyId: ana.id, text: 'llamar' } })
  const { id } = h.db.prepare('SELECT id FROM survey_comments').get() as { id: number }
  assert.deepEqual(await api.deleteSurveyComment({ data: { id } }), { ok: true })
  assert.deepEqual({ ...(h.db.prepare('SELECT deleted_at IS NOT NULL AS gone, deleted_by AS by FROM survey_comments').get() as object) }, { gone: 1, by: h.userId })
})

test('a survey is dated by its answer, and equal ratings go by the most recent', () => {
  const h = restaurant('fechas')
  // Link 8 days ago, answered 2 days ago: in the last 7 days, and listed by the answer's time.
  const bookingId = booking(h)
  const token = link(h, bookingId, null, NOW - 8 * DAY)
  const newer = survey(h, { at: NOW - 3 * DAY, ratings: 4 }).id
  assert.equal(answerSurvey(platform, { slug: h.slug, token, food: 4, ambience: 4, experience: 4, service: 4 }, NOW - 2 * DAY).state, 'sent')
  const older = idOf(h, bookingId)
  for (const sort of [undefined, 'best', 'worst']) assert.deepEqual(ids(list(h, { sort })), [older, newer], String(sort))
  assert.deepEqual(ids(list(h, { sort: 'oldest' })), [newer, older])
})

test('the dates of a card are the restaurant\'s, not UTC', () => {
  const h = restaurant('zona')
  survey(h, { at: Date.UTC(2026, 9, 19, 3, 0), ratings: 4 }) // still the 18th in Bogotá
  const [s] = list(h).items
  assert.deepEqual([s.linkDate, s.answerDate], ['2026-10-18', '2026-10-18'])
})

test('an internal comment loses its NUL characters, and one of nothing else is empty', () => {
  const h = restaurant('nulos')
  const { id: surveyId } = survey(h)
  assert.deepEqual(addSurveyComment(h.db, { surveyId, text: 'lla\0mar', userId: h.userId }), { ok: true })
  assert.deepEqual(addSurveyComment(h.db, { surveyId, text: '\0', userId: h.userId }), { ok: false, error: ERR_NOTE_EMPTY, fields: { text: ERR_NOTE_EMPTY } })
  assert.deepEqual(list(h).items[0].notes.map((n) => n.text), ['llamar'])
})
