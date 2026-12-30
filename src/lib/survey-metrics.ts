import { addDays, daysInclusive } from './dates.ts'
import { DAY_RANGE_MAX } from './metrics.ts'
import type { SurveysSearch } from './route-search.ts'
import { STOP_WORDS } from './stop-words.ts'
import { RATINGS, surveyPeriod, type Rating } from './surveys.ts'
import { normalize } from './text.ts'

// The figures of the "Métricas" tab (docs/surveys.md): pure, no server or React. A survey's stars are the mean of its four ratings,
// rounded, halves up.

export const SURVEY_ORIGINS = ['booking', 'qr'] as const
export type SurveyOrigin = (typeof SURVEY_ORIGINS)[number]
export const WORD_COMMENTS_MAX = 2000
export const WORDS_MAX = 30
export const RECENT_COMMENTS = 5

// Answers grouped by day, origin, stars and with or without comment; each rating is the sum over the group.
export type MetricRow = { day: string; origin: SurveyOrigin; stars: number; commented: number; count: number } & Record<Rating, number>

export type MetricsPeriod = { from: string; to: string; range: boolean; days: number; previous: { from: string; to: string } }

// Without a valid range: this month up to today, against the same days of last month (cut at its last day). With one: the same number
// of days just before it.
export function metricsPeriod(search: SurveysSearch, today: string): MetricsPeriod {
  const chosen = surveyPeriod(search, today)
  if (chosen.range) {
    const days = daysInclusive(chosen.from, chosen.to)
    return { from: chosen.from, to: chosen.to, range: true, days, previous: { from: addDays(chosen.from, -days), to: addDays(chosen.from, -1) } }
  }
  const from = `${today.slice(0, 7)}-01`
  const lastEnd = addDays(from, -1)
  const lastStart = `${lastEnd.slice(0, 7)}-01`
  const same = addDays(lastStart, Number(today.slice(8)) - 1)
  return { from, to: today, range: false, days: daysInclusive(from, today), previous: { from: lastStart, to: same < lastEnd ? same : lastEnd } }
}

const total = (rows: MetricRow[]) => rows.reduce((n, r) => n + r.count, 0)
const sumOf = (rows: MetricRow[], key: Rating) => rows.reduce((n, r) => n + r[key], 0)
export const meanOf = (rows: MetricRow[], keys: readonly Rating[] = RATINGS): number | null => {
  const n = total(rows)
  return n === 0 ? null : keys.reduce((s, key) => s + sumOf(rows, key), 0) / (n * keys.length)
}
const share = (n: number, of: number): number | null => (of === 0 ? null : (n / of) * 100)

export const TILES = ['overall', 'ambience', 'service', 'food', 'answered', 'comments'] as const
export type TileKey = (typeof TILES)[number]
export type Tile = { key: TileKey; value: number | null; change: number | null }

const tileValue = (rows: MetricRow[], key: TileKey): number | null =>
  key === 'answered' ? total(rows) : key === 'comments' ? total(rows.filter((r) => r.commented)) : meanOf(rows, key === 'overall' ? RATINGS : [key])

// The change is relative to the previous value; with nothing before there is none.
export const tiles = (rows: MetricRow[], previous: MetricRow[]): Tile[] =>
  TILES.map((key) => {
    const value = tileValue(rows, key)
    const before = tileValue(previous, key)
    return { key, value, change: value === null || !before ? null : ((value - before) / before) * 100 }
  })

export const byOrigin = (rows: MetricRow[]): Record<SurveyOrigin, number> => ({
  booking: total(rows.filter((r) => r.origin === 'booking')),
  qr: total(rows.filter((r) => r.origin === 'qr')),
})

export type SeriesPoint = { key: string } & Record<SurveyOrigin, number | null>
export type DaySeries = { granularity: 'day' | 'month'; points: SeriesPoint[] }

// Average per day and origin, per month over DAY_RANGE_MAX days. No answers is a gap, not a zero.
export function series(rows: MetricRow[], from: string, to: string): DaySeries {
  const days = Array.from({ length: daysInclusive(from, to) }, (_, i) => addDays(from, i))
  const perDay = days.length <= DAY_RANGE_MAX
  const bucket = (day: string) => (perDay ? day : day.slice(0, 7))
  const points = [...new Set(days.map(bucket))].map((key): SeriesPoint => {
    const mine = rows.filter((r) => bucket(r.day) === key)
    return { key, booking: meanOf(mine.filter((r) => r.origin === 'booking')), qr: meanOf(mine.filter((r) => r.origin === 'qr')) }
  })
  return { granularity: perDay ? 'day' : 'month', points }
}

// The twelve months of a year.
export const monthly = (rows: MetricRow[], year: string): (number | null)[] =>
  Array.from({ length: 12 }, (_, i) => meanOf(rows.filter((r) => r.day.startsWith(`${year}-${String(i + 1).padStart(2, '0')}`))))

export type Satisfaction = { stars: { stars: number; count: number; share: number }[]; rate: number | null; byOrigin: Record<SurveyOrigin, number | null> }

const rate = (rows: MetricRow[]) => share(total(rows.filter((r) => r.stars >= 4)), total(rows))

export function satisfaction(rows: MetricRow[]): Satisfaction {
  const all = total(rows)
  return {
    stars: [5, 4, 3, 2, 1].map((stars) => {
      const count = total(rows.filter((r) => r.stars === stars))
      return { stars, count, share: share(count, all) ?? 0 }
    }),
    rate: rate(rows),
    byOrigin: { booking: rate(rows.filter((r) => r.origin === 'booking')), qr: rate(rows.filter((r) => r.origin === 'qr')) },
  }
}

// Owner decision: the split goes by the rating given with the comment, never by its text.
export function commentSplit(rows: MetricRow[]): { positive: number; neutral: number; negative: number } {
  const commented = rows.filter((r) => r.commented)
  return {
    positive: total(commented.filter((r) => r.stars >= 4)),
    neutral: total(commented.filter((r) => r.stars === 3)),
    negative: total(commented.filter((r) => r.stars <= 2)),
  }
}

// Email and web addresses are left out: a scheme, "www.", any ending a path follows, or a dot before a country code or a usual generic ending, in
// any case. A capitalized ending ("excelente.Es") is a sentence after a missing space, and so is one not listed ("rico.pero"). Endings that are
// also words comments use (es, de, me, ni, it, us, bar, food, menu, pizza) are not listed, so "rico.es" keeps "rico"; "rest" and "cafe" are
// listed all the same. The character before the dot is only looked at, so each dot of "reservas.ejemplo.com" is tried. Checked with patterns of
// fixed reach: a comment of one long run of letters must not make this backtrack.
const ENDINGS = new Set(
  (
    'com net org info biz app dev xyz online site store shop restaurant rest cafe ' + // generic
    'ar bo br ca cl co cr cu do ec fr gt hn io mx pa pe pr pt py sv tv uk uy ve ai eu' // countries
  ).split(' '),
)
const DOMAIN = /(?<=[\p{L}\p{N}-])\.(\p{L}{2,24})(?![\p{L}\p{N}])(\/?)/gu
const isAddress = (chunk: string) =>
  /@|https?:\/\/|www\./iu.test(chunk) ||
  (chunk.includes('.') && [...chunk.matchAll(DOMAIN)].some(([, ending, path]) => path !== '' || (ENDINGS.has(ending.toLowerCase()) && !/^\p{Lu}\p{Ll}+$/u.test(ending))))
const withoutAddresses = (comment: string) => comment.split(/\s+/).filter((chunk) => !isAddress(chunk)).join(' ')

// English contractions say nothing: "didn't" and the like go whole (all are auxiliaries), "'s", "'re" and the like only their ending.
const withoutContractions = (comment: string) => comment.replace(/(?<!\p{L})\p{L}+n['’]t(?!\p{L})/giu, ' ').replace(/(?<=\p{L})['’](?:s|re|ve|ll|d|m)(?!\p{L})/giu, ' ')

export type Word = { word: string; count: number }

// A word counts once per comment, ignoring case and accents, and is shown as most often written. Ties go in alphabetical order.
export function wordCloud(comments: string[]): Word[] {
  const found = new Map<string, { count: number; spellings: Map<string, number> }>()
  // Each distinct spelling is lowered and checked once: this runs on the server, over up to WORD_COMMENTS_MAX comments.
  const read = new Map<string, { word: string; key: string } | null>()
  const readWord = (raw: string) => {
    const word = raw.toLowerCase()
    const key = normalize(word)
    return /\p{N}/u.test(raw) || key.length < 3 || STOP_WORDS.has(key) ? null : { word, key }
  }
  for (const comment of comments) {
    const seen = new Set<string>()
    for (const [raw] of withoutContractions(withoutAddresses(comment.normalize('NFC'))).matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)) {
      let known = read.get(raw)
      if (known === undefined) read.set(raw, (known = readWord(raw)))
      if (!known) continue
      const { word, key } = known
      let entry = found.get(key)
      if (!entry) found.set(key, (entry = { count: 0, spellings: new Map() }))
      entry.spellings.set(word, (entry.spellings.get(word) ?? 0) + 1)
      if (!seen.has(key)) entry.count++
      seen.add(key)
    }
  }
  const order = new Intl.Collator('es')
  return [...found.values()]
    .filter((e) => e.count >= 2)
    .map((e) => ({ word: [...e.spellings].sort((a, b) => b[1] - a[1] || order.compare(a[0], b[0]))[0][0], count: e.count }))
    .sort((a, b) => b.count - a.count || order.compare(a.word, b.word))
    .slice(0, WORDS_MAX)
}
