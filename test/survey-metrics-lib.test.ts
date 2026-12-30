import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byOrigin, commentSplit, meanOf, metricsPeriod, monthly, satisfaction, series, tiles, wordCloud, type MetricRow } from '../src/lib/survey-metrics.ts'

// `count` answers with the same four ratings.
const row = (day: string, ratings: [number, number, number, number], over: Partial<MetricRow> = {}): MetricRow => {
  const count = over.count ?? 1
  const [food, ambience, experience, service] = ratings.map((r) => r * count)
  const stars = Math.round(ratings.reduce((n, r) => n + r, 0) / 4)
  return { day, origin: 'booking', stars, commented: 0, count, food, ambience, experience, service, ...over }
}

test('without a range: this month against the same days of last month, cut at its last day', () => {
  const of = (today: string) => metricsPeriod({}, today)
  assert.deepEqual(of('2026-03-31'), { from: '2026-03-01', to: '2026-03-31', range: false, days: 31, previous: { from: '2026-02-01', to: '2026-02-28' } })
  assert.equal(of('2028-03-31').previous.to, '2028-02-29')
  assert.deepEqual(of('2026-01-05').previous, { from: '2025-12-01', to: '2025-12-05' })
  assert.deepEqual(of('2026-06-01').previous, { from: '2026-05-01', to: '2026-05-01' })
})

test('with a range: the same number of days just before it; a bad range is ignored', () => {
  const of = (from: string, to: string) => metricsPeriod({ from, to }, '2026-10-19')
  assert.deepEqual(of('2026-06-10', '2026-06-16').previous, { from: '2026-06-03', to: '2026-06-09' })
  assert.deepEqual(of('2026-06-10', '2026-06-10').previous, { from: '2026-06-09', to: '2026-06-09' })
  assert.deepEqual([of('2028-01-01', '2028-12-31').days, of('2028-01-01', '2028-12-31').previous], [366, { from: '2026-12-31', to: '2027-12-31' }])
  assert.equal(of('2026-06-16', '2026-06-10').range, false)
  assert.equal(of('2024-01-01', '2026-06-10').range, false)
})

test('the figures: exact averages, counts and the signed relative change', () => {
  const rows = [row('2026-10-01', [5, 5, 4, 5], { commented: 1 }), row('2026-10-02', [3, 3, 4, 3], { count: 5 })]
  const before = [row('2026-09-01', [3, 3, 3, 3], { count: 11, commented: 1 })]
  const by = Object.fromEntries(tiles(rows, before).map((t) => [t.key, t]))
  assert.equal(by.answered.value, 6)
  assert.equal(by.comments.value, 1)
  assert.equal(by.food.value, 20 / 6)
  assert.equal(by.overall.value, (19 + 5 * 13) / 24)
  assert.equal(by.answered.change!.toFixed(1), '-45.5')
  assert.equal(tiles([row('2026-10-01', [4, 4, 4, 4])], [row('2026-09-01', [3, 3, 3, 3])])[0].change!.toFixed(1), '33.3')
  // Nothing before, or nothing now for an average: no percentage.
  assert.deepEqual(tiles(rows, []).map((t) => t.change), [null, null, null, null, null, null])
  const empty = tiles([], before)
  assert.deepEqual([empty[0].value, empty[0].change, empty[4].value, empty[4].change], [null, null, 0, -100])
})

test('series by day up to 62 days and by month beyond, gaps included', () => {
  const rows = [row('2026-10-01', [4, 4, 4, 4]), row('2026-10-01', [2, 2, 2, 2], { origin: 'qr' }), row('2026-10-03', [5, 5, 5, 5])]
  const short = series(rows, '2026-10-01', '2026-10-03')
  assert.equal(short.granularity, 'day')
  assert.deepEqual(short.points, [
    { key: '2026-10-01', booking: 4, qr: 2 },
    { key: '2026-10-02', booking: null, qr: null },
    { key: '2026-10-03', booking: 5, qr: null },
  ])
  assert.equal(series([], '2026-08-01', '2026-10-01').granularity, 'day') // 62 days
  const long = series(rows, '2026-08-01', '2026-10-02')
  assert.deepEqual([long.granularity, long.points.map((p) => p.key)], ['month', ['2026-08', '2026-09', '2026-10']])
  assert.equal(long.points[2].booking, 4.5)
  const year = monthly(rows, '2026')
  assert.deepEqual([year.length, year[8], year[9]?.toFixed(2)], [12, null, '3.67'])
})

test('satisfaction, origins and the comment split go by the rounded rating', () => {
  const rows = [5, 4, 3, 1].map((n) => row('2026-10-01', [n, n, n, n], { commented: 1 }))
  const s = satisfaction(rows)
  assert.deepEqual(s.stars.map((x) => [x.stars, x.share]), [[5, 25], [4, 25], [3, 25], [2, 0], [1, 25]])
  assert.deepEqual([s.rate, s.byOrigin], [50, { booking: 50, qr: null }])
  assert.deepEqual(byOrigin(rows), { booking: 4, qr: 0 })
  assert.deepEqual(commentSplit([...rows, row('2026-10-01', [5, 5, 5, 5])]), { positive: 2, neutral: 1, negative: 1 })
  assert.equal(meanOf([]), null)
  assert.equal(satisfaction([]).rate, null)
})

test('words count once per comment, ignoring case and accents, in their most used spelling', () => {
  assert.deepEqual(wordCloud(['Rápido', 'rapido', 'rápido, rápido']), [{ word: 'rápido', count: 3 }])
  assert.deepEqual(wordCloud(['la comida de ana@example.com', 'la comida 24', 'Comida www.example.com https://x.co/menu example.com 2x1 abc123']), [{ word: 'comida', count: 3 }])
  assert.deepEqual(wordCloud(['muy bueno el postre', 'the food was here']), [])
  assert.deepEqual(wordCloud(['sol mar pan', 'pan mar sol y yo']).map((w) => w.word), ['mar', 'pan', 'sol'])
  // A missing space after a full stop does not turn two words into an address.
  assert.deepEqual(wordCloud(['Delicioso.Volveremos', 'delicioso volveremos']).map((w) => w.word), ['delicioso', 'volveremos'])
  const many = Array.from({ length: 40 }, (_, i) => `palabra${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10)]}`).join(' ')
  assert.equal(wordCloud([many, many]).length, 30)
})

const counted = (comment: string) => wordCloud([comment, comment]).map((w) => w.word)

test('intensifiers, pronouns and auxiliary verbs are left out, and so are English contractions', () => {
  assert.deepEqual(counted('Muy rico, más tan también mucho; conmigo contigo consigo cualquiera hubiera fuese estaremos'), ['rico'])
  assert.deepEqual(counted("The waiter didn't smile, it wasn’t warm, we COULDN'T hear and I don’t know the chef's name; you're kind, we've seen"), ['chef', 'hear', 'kind', 'know', 'name', 'seen', 'smile', 'waiter', 'warm'])
})

test('web addresses with any usual ending are left out, a missing space after a period is not an address', () => {
  assert.deepEqual(counted('prueba.mx ejemplo.pe/menu sitio.restaurant PRUEBA.COM.AR otro.APP raro.zzz/carta'), [])
  assert.deepEqual(counted('excelente.Es bonito.Por cierto rico.pero caro.pizza'), ['bonito', 'caro', 'cierto', 'excelente', 'pizza', 'rico'])
  assert.deepEqual(counted('reservas.ejemplo.com menu.prueba.com.co demo.edu.co'), [])
  // Endings that are also common words are read as a missing space in any case, unless something else marks the address.
  assert.deepEqual(counted('rico.es genial.me fresco.de tierno.it'), ['fresco', 'genial', 'rico', 'tierno'])
  assert.deepEqual(counted('www.ejemplo.es ejemplo.es/carta ejemplo.com.es'), [])
})

test('more common stop words are left out, and a word stuck to an emoji is the same word', () => {
  assert.deepEqual(counted('your him his more most much many few only now; siempre nunca antes después'), [])
  assert.deepEqual(counted('tener tengo tiene tienen tenía teníamos tuve tuvimos tendrá tendría tenga teniendo tenido'), [])
  assert.deepEqual(wordCloud(['❤️excelente', 'excelente ❤️']), [{ word: 'excelente', count: 2 }])
})

test('the verbs "poder" and "deber" and pronouns for anybody are left out', () => {
  assert.deepEqual(counted('puede puedo pueden podéis podemos podría pueda podido; debe debes deben debéis debería deba'), [])
  assert.deepEqual(counted('cannot someone somebody anyone anybody everyone everybody nobody something anything everything nothing'), [])
  // The past, future and conditional forms too.
  assert.deepEqual(counted('pudo podrá pudiera pudiese; debió deberá debiera debiese debido'), [])
})

test('addresses ending in .eu, .rest or .cafe are left out, an accented "café" is not such an ending', () => {
  assert.deepEqual(counted('ejemplo.eu casa.rest PRUEBA.CAFE'), [])
  assert.deepEqual(counted('rico.café'), ['café', 'rico'])
  assert.deepEqual(counted('rico.Cafe'), ['cafe', 'rico']) // capitalized: a missing space, as with any ending
})
