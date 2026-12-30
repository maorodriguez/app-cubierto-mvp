import type { DatabaseSync } from 'node:sqlite'
import { todayIn } from '../lib/dates.ts'
import type { SurveysSearch } from '../lib/route-search.ts'
import { RECENT_COMMENTS, WORD_COMMENTS_MAX, byOrigin, commentSplit, metricsPeriod, monthly, satisfaction, series, tiles, wordCloud, type MetricRow, type MetricsPeriod, type SurveyOrigin } from '../lib/survey-metrics.ts'
import type { Rating, SurveyStatus } from '../lib/surveys.ts'

// The queries behind the "Métricas" tab and its download (docs/surveys.md). Only answers count, by the day stored with them, also
// those whose booking was later undone or cancelled. No customer data leaves here.

const STARS = '(s.food + s.ambience + s.experience + s.service + 2) / 4'
const RECENT = 'ORDER BY s.answered_at DESC, s.id DESC'

function where(search: SurveysSearch, days: { from: string; to: string }) {
  const conds = ['s.answered_at IS NOT NULL', 's.day BETWEEN ? AND ?']
  const params: (string | number)[] = [days.from, days.to]
  if (search.rating) (conds.push(`${STARS} = ?`), params.push(search.rating))
  if (search.comments) conds.push(`s.comment IS ${search.comments === 'with' ? 'NOT ' : ''}NULL`)
  return { sql: `FROM surveys s WHERE ${conds.join(' AND ')}`, params }
}

function grouped(db: DatabaseSync, search: SurveysSearch, days: { from: string; to: string }): MetricRow[] {
  const w = where(search, days)
  return db
    .prepare(
      `SELECT s.day, s.origin, ${STARS} AS stars, s.comment IS NOT NULL AS commented, COUNT(*) AS count,
         SUM(s.food) AS food, SUM(s.ambience) AS ambience, SUM(s.experience) AS experience, SUM(s.service) AS service
       ${w.sql} GROUP BY 1, 2, 3, 4`,
    )
    .all(...w.params) as MetricRow[]
}

export type RecentComment = { id: number; day: string; stars: number; comment: string }

export type SurveyMetrics = {
  today: string
  period: MetricsPeriod
  tiles: ReturnType<typeof tiles>
  origins: ReturnType<typeof byOrigin>
  series: ReturnType<typeof series>
  year: string
  months: (number | null)[]
  satisfaction: ReturnType<typeof satisfaction>
  words: ReturnType<typeof wordCloud>
  wordsCut: boolean
  split: ReturnType<typeof commentSplit>
  positive: RecentComment[]
  negative: RecentComment[]
}

export function getSurveyMetrics(db: DatabaseSync, search: SurveysSearch, tz: string, now = Date.now()): SurveyMetrics {
  const today = todayIn(tz, now)
  const period = metricsPeriod(search, today)
  const rows = grouped(db, search, period)
  const year = period.to.slice(0, 4)
  const split = commentSplit(rows)
  const w = where(search, period)
  const commented = `${w.sql} AND s.comment IS NOT NULL`
  const comments = db.prepare(`SELECT s.comment ${commented} ${RECENT} LIMIT ${WORD_COMMENTS_MAX}`).all(...w.params) as { comment: string }[]
  const recent = (stars: string) =>
    (db.prepare(`SELECT s.id, s.day, ${STARS} AS stars, s.comment ${commented} AND ${STARS} ${stars} ${RECENT} LIMIT ${RECENT_COMMENTS}`).all(...w.params) as RecentComment[]).map((r) => ({ ...r }))
  return {
    today,
    period,
    tiles: tiles(rows, grouped(db, search, period.previous)),
    origins: byOrigin(rows),
    series: series(rows, period.from, period.to),
    year,
    // The monthly line ignores the range, not the other filters.
    months: monthly(grouped(db, search, { from: `${year}-01-01`, to: `${year}-12-31` }), year),
    satisfaction: satisfaction(rows),
    words: wordCloud(comments.map((c) => c.comment)),
    wordsCut: split.positive + split.neutral + split.negative > WORD_COMMENTS_MAX,
    split,
    positive: recent('>= 4'),
    negative: recent('<= 2'),
  }
}

export type AnswerRow = Record<Rating, number> & {
  day: string
  bookingDate: string
  origin: SurveyOrigin
  stars: number
  comment: string | null
  status: SurveyStatus
}

// The rows of the download: the answers in the tab's filters, most recent first.
export function listSurveyAnswers(db: DatabaseSync, search: SurveysSearch, tz: string, now: number, max: number) {
  const period = metricsPeriod(search, todayIn(tz, now))
  const w = where(search, period)
  const rows = db
    .prepare(
      `SELECT s.day, (SELECT b.date FROM bookings b WHERE b.id = s.booking_id) AS bookingDate, s.origin, s.food, s.ambience, s.experience, s.service,
         ${STARS} AS stars, s.comment, s.status ${w.sql} ${RECENT} LIMIT ?`,
    )
    .all(...w.params, max + 1) as AnswerRow[]
  return { period, items: rows.slice(0, max), truncated: rows.length > max }
}
