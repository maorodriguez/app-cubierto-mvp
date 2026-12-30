import { platform, restaurant, booking, setStatus, link, NOW, TZ, DAY, type House } from './survey-harness.ts'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { DatabaseSync } from 'node:sqlite'
import { answerSurvey } from '../src/server/surveys.ts'
import { addSurveyComment, setSurveyStatus } from '../src/server/survey-list.ts'
import { getSurveyMetrics } from '../src/server/survey-metrics.ts'
import { exportSurveysCsv, searchFromQuery } from '../src/server/export.ts'
import { exportResponse } from '../src/server/export-http.ts'
import { createSessionToken } from '../src/server/session.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'
import { todayIn } from '../src/lib/dates.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'
import { load } from './load-component.ts'

const metrics = (h: House, search: object = {}, now = NOW) => getSurveyMetrics(h.db, surveysSearchSchema.parse(search), TZ, now)
const rows = (h: House, query = '') => exportSurveysCsv(h.db, searchFromQuery(new URLSearchParams(query)), TZ, 'es', NOW).csv.trimEnd().split('\r\n').slice(1)
const tile = (m: ReturnType<typeof metrics>, key: string) => m.tiles.find((t) => t.key === key)!

function answer(h: House, ratings: number | number[], { at = NOW, comment, src, bookingId = booking(h) }: { at?: number; comment?: string; src?: string; bookingId?: number } = {}) {
  const token = link(h, bookingId, null, at)
  const [food, ambience, experience, service] = typeof ratings === 'number' ? [ratings, ratings, ratings, ratings] : ratings
  assert.equal(answerSurvey(platform, { slug: h.slug, token, food, ambience, experience, service, comment, src }, at).state, 'sent')
  return bookingId
}

test('only answers count, also after the seating is undone, and the filters apply together', () => {
  const h = restaurant('cifras')
  const undone = answer(h, [4, 4, 3, 3], { comment: 'Muy rico el postre' })
  setStatus(h, undone, BookingStatus.cancelled)
  answer(h, 5, { comment: 'El postre, rico', src: 'qr' })
  answer(h, 5, { comment: '   ' })
  answer(h, 1, { comment: 'Frío' })
  link(h) // never answered

  const all = metrics(h)
  assert.deepEqual([tile(all, 'answered').value, tile(all, 'comments').value, all.origins], [4, 3, { booking: 3, qr: 1 }])
  assert.deepEqual(all.split, { positive: 2, neutral: 0, negative: 1 })
  assert.deepEqual(all.words.map((w) => w.word), ['postre', 'rico'])
  assert.deepEqual(all.positive.map((c) => [c.comment, c.stars]), [['El postre, rico', 5], ['Muy rico el postre', 4]])
  assert.deepEqual(Object.keys(all.positive[0]).sort(), ['comment', 'day', 'id', 'stars'])

  const five = metrics(h, { rating: 5, comments: 'with' })
  assert.deepEqual([tile(five, 'answered').value, tile(five, 'overall').value, five.negative], [1, 5, []])
  assert.equal(five.months[9], 5)
  const without = metrics(h, { comments: 'without' })
  assert.deepEqual([tile(without, 'answered').value, tile(without, 'comments').value, without.words, without.positive], [1, 0, [], []])
})

test('the period, its comparison and the monthly line that ignores the range', () => {
  const h = restaurant('periodos')
  answer(h, 4)
  answer(h, 2, { at: NOW - 30 * DAY }) // September 19: same days of last month
  answer(h, 1, { at: NOW - 24 * DAY }) // September 25: after them
  const month = metrics(h)
  assert.deepEqual([tile(month, 'answered').value, tile(month, 'overall').change, tile(month, 'answered').change], [1, 100, 0])
  assert.deepEqual([month.months[8], month.months[9], month.year], [1.5, 4, '2026'])
  const day = todayIn(TZ, NOW)
  const range = metrics(h, { from: day, to: day })
  assert.deepEqual([tile(range, 'answered').value, tile(range, 'answered').change, range.months[8]], [1, null, 1.5])
  const none = metrics(h, { from: '2025-01-01', to: '2025-01-31' })
  assert.deepEqual([tile(none, 'overall').value, tile(none, 'answered').value, none.satisfaction.rate, none.year], [null, 0, null, '2025'])
})

test('the comments read for the words are capped at the 2000 most recent', () => {
  const h = restaurant('tope')
  const book = booking(h)
  const insert = h.db.prepare(
    "INSERT INTO surveys (booking_id, token_hash, created_by, created_at, expires_at, day, origin, food, ambience, experience, service, comment, answered_at) VALUES (?, ?, ?, 0, 1, ?, 'booking', 5, 5, 5, 5, ?, ?)",
  )
  h.db.exec('PRAGMA foreign_keys = OFF')
  h.db.exec('BEGIN')
  for (let i = 0; i < 2001; i++) insert.run(book + 1000 + i, `h${i}`, h.userId, todayIn(TZ, NOW), i < 2 ? 'antiguo' : 'reciente', i)
  h.db.exec('COMMIT')
  const m = metrics(h)
  assert.deepEqual([m.wordsCut, m.words.map((w) => [w.word, w.count])], [true, [['reciente', 1999]]])
})

test('the download: one row per answer in the filters, most recent first, and no customer data', () => {
  const h = restaurant('archivo')
  const first = answer(h, [5, 4, 5, 5], { comment: '=1+1', src: 'qr' })
  answer(h, 1) // the same instant: the newest record goes first
  setSurveyStatus(h.db, { id: (h.db.prepare('SELECT id FROM surveys WHERE booking_id = ?').get(first) as { id: number }).id, status: 'replied', seen: 'new', userId: h.userId })
  const day = todayIn(TZ, NOW)
  const file = exportSurveysCsv(h.db, {}, TZ, 'es', NOW)
  assert.equal(file.filename, 'surveys-2026-10-01_2026-10-19.csv')
  assert.match(file.csv, /Fecha de respuesta;Fecha de la reserva;Origen;Comida;Ambiente;Experiencia;Servicio;Calificación;Comentario;Estado\r\n/)
  assert.deepEqual(rows(h), [`${day};2026-10-19;Reserva;1;1;1;1;1;;Nuevo`, `${day};2026-10-19;QR;5;4;5;5;5;'=1+1;Respondida`])
  assert.deepEqual(rows(h, 'rating=5'), [rows(h)[1]])
  assert.equal(rows(h, 'rating=nope').length, 2)
  assert.equal(rows(h, 'comments=without').length, 1)
  assert.doesNotMatch(file.csv, /Zoila|300000|@/)
  const capped = exportSurveysCsv(h.db, {}, TZ, 'es', NOW, 1)
  assert.deepEqual([capped.truncated, capped.csv.trimEnd().split('\r\n').length], [true, 2])
})

process.env.SESSION_SECRET = 'a'.repeat(32)

test('the download needs an administrator', () => {
  const h = restaurant('permiso')
  const host = Number(h.db.prepare("INSERT INTO users (email, password_hash, role) VALUES ('host@permiso.x.co', 'x', 'host')").run().lastInsertRowid)
  const get = (token?: string) => exportResponse(platform, new Request('http://x/api/export/surveys', { headers: token ? { cookie: `session=${token}` } : {} }), 'exportSurveys').status
  assert.equal(get(), 401)
  assert.equal(get(createSessionToken(host, h.id)), 403)
  assert.equal(get(createSessionToken(h.userId, h.id)), 200)
})

const surveyId = (h: House, bookingId: number) => (h.db.prepare('SELECT id FROM surveys WHERE booking_id = ?').get(bookingId) as { id: number }).id

test('the stored rating rounds halves up, for the filter and the split', () => {
  const h = restaurant('redondeo')
  answer(h, [3, 2, 3, 2], { comment: 'dos y medio' })
  answer(h, [2, 1, 1, 1], { comment: 'uno y cuarto' })
  answer(h, [3, 3, 3, 3], { comment: 'tres' })
  const stars = (n: number) => tile(metrics(h, { rating: n }), 'answered').value
  assert.deepEqual([1, 2, 3].map(stars), [1, 0, 2])
  const m = metrics(h)
  assert.deepEqual([m.split, m.positive, m.negative.map((c) => [c.comment, c.stars])], [{ positive: 0, neutral: 2, negative: 1 }, [], [['uno y cuarto', 1]]])
})

test('the 5 most recent positive and negative comments, equal times by the newest record', () => {
  const h = restaurant('recientes')
  for (let i = 1; i <= 6; i++) answer(h, 5, { comment: `bien ${i}`, at: NOW - (7 - i) * 60_000 })
  for (let i = 1; i <= 6; i++) answer(h, 1, { comment: `mal ${i}` })
  const m = metrics(h)
  assert.deepEqual(m.positive.map((c) => c.comment), ['bien 6', 'bien 5', 'bien 4', 'bien 3', 'bien 2'])
  assert.deepEqual(m.negative.map((c) => c.comment), ['mal 6', 'mal 5', 'mal 4', 'mal 3', 'mal 2'])
  assert.doesNotMatch(JSON.stringify(m), /Zoila|300000|@/)
})

test('the filters apply to the comparison too', () => {
  const h = restaurant('antes')
  answer(h, 5)
  answer(h, 5, { at: NOW - 30 * DAY })
  answer(h, 1, { at: NOW - 30 * DAY, comment: 'frío' })
  assert.equal(tile(metrics(h), 'answered').change, -50)
  assert.equal(tile(metrics(h, { rating: 5 }), 'answered').change, 0)
  assert.equal(tile(metrics(h, { comments: 'without' }), 'answered').change, 0)
})

test('the download takes the range, speaks the user\'s language and leaves internal comments out', () => {
  const h = restaurant('idioma')
  const old = answer(h, 2, { at: NOW - 30 * DAY })
  answer(h, 4)
  addSurveyComment(h.db, { surveyId: surveyId(h, old), text: 'nota interna', userId: h.userId })
  const day = todayIn(TZ, NOW - 30 * DAY)
  const file = exportSurveysCsv(h.db, searchFromQuery(new URLSearchParams(`from=${day}&to=${day}`)), TZ, 'en', NOW)
  assert.equal(file.filename, `surveys-${day}_${day}.csv`)
  const [head, ...lines] = file.csv.trimEnd().split('\r\n')
  assert.match(head, /Answer date.*Booking date.*Origin.*Food.*Atmosphere.*Experience.*Service.*Rating.*Comment.*Status/)
  assert.deepEqual(lines.map((l) => l.split(/[;,]/)[2]), ['Booking'])
  assert.doesNotMatch(file.csv, /nota interna/)
})

// The /surveys route over a real server function.
const metricsRoute = async (getSurveyMetrics: unknown) =>
  (await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], { guard: () => () => {}, createFileRoute: () => (options: object) => ({ options }), surveysSearchSchema, getSurveyMetrics })).Route

test('the criteria in the address reach the figures, through the screen\'s loader and the server function', async () => {
  const h = restaurant('filtros')
  answer(h, 5, { comment: 'rico' })
  answer(h, 1)
  answer(h, 1, { at: NOW - 400 * DAY })
  const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string }
  g.__platform = platform
  g.__session = createSessionToken(h.userId, h.id)
  const api = (await import('../src/server/api.ts')) as unknown as { getSurveyMetrics: (o: { data: unknown }) => Promise<any> }
  const Route = await metricsRoute(api.getSurveyMetrics)
  // The server function reads today's date, so the range is around the answers' own.
  const range = { view: 'metrics', from: todayIn(TZ, NOW), to: todayIn(TZ, NOW) }
  const answered = async (more: object) => tile((await Route.options.loader({ deps: { ...range, ...more } })).metrics, 'answered').value
  assert.deepEqual([await answered({}), await answered({ rating: 5 }), await answered({ comments: 'without' })], [2, 1, 1])
})

test('the figures are for administrators only', async () => {
  const h = restaurant('figuras')
  const host = Number(h.db.prepare("INSERT INTO users (email, password_hash, role) VALUES ('host@figuras.x.co', 'x', 'host')").run().lastInsertRowid)
  const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string }
  g.__platform = platform
  const api = (await import('../src/server/api.ts')) as unknown as Record<'getSurveyMetrics', (o: { data: unknown }) => Promise<any>>
  g.__session = createSessionToken(h.userId, h.id)
  assert.equal((await api.getSurveyMetrics({ data: {} })).tiles.length, 6)
  g.__session = createSessionToken(host, h.id)
  await assert.rejects(async () => api.getSurveyMetrics({ data: {} }), /No autorizado/)
})

test('survey figures that fail to load keep the error screen and answer an error status', async (ctx) => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string; __response?: { status?: number } }
  g.__platform = platform
  const house = restaurant('estado')
  booking(house)
  g.__session = createSessionToken(house.userId, house.id)
  const api = (await import('../src/server/api.ts')) as unknown as { getSurveyMetrics: (o: { data: unknown }) => Promise<any> }
  const Route = await metricsRoute(api.getSurveyMetrics)
  const visit = async () => {
    g.__response = {}
    const data = await Route.options.loader({ deps: { view: 'metrics' } })
    return { data, status: g.__response?.status }
  }

  const healthy = await visit()
  assert.ok(healthy.data.metrics)
  assert.equal(healthy.status, undefined)

  // The session ends after the route's guard let the visit in: the same failed load, never a 200.
  const signedIn = g.__session
  g.__session = undefined
  const ended = await visit()
  assert.equal(typeof ended.data.failed, 'string')
  assert.equal(ended.status, 500)
  g.__session = signedIn

  house.db.exec('PRAGMA foreign_keys = OFF; DROP TABLE surveys')
  ctx.after(() => mock.restoreAll())
  mock.method(console, 'error', () => {})
  const failed = await visit()
  assert.equal(typeof failed.data.failed, 'string') // the loader still hands the screen its error, under the tabs
  assert.equal(failed.status, 500)
})
