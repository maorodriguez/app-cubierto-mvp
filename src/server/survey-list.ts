import type { DatabaseSync } from 'node:sqlite'
import { msg, type Msg } from '../i18n/core.ts'
import { todayIn } from '../lib/dates.ts'
import type { SurveysSearch } from '../lib/route-search.ts'
import { NOTES_PER_SURVEY, NOTE_MAX, SURVEY_PAGE_SIZE, surveyPeriod, type Rating, type SurveyStatus } from '../lib/surveys.ts'
import { customerTextMatch } from './customers.ts'
import { SEATED_OR_FINISHED } from './surveys.ts'

// The administrators' list of surveys, its averages, the follow-up status and the internal comments (docs/surveys.md).

export const ERR_NO_SURVEY = msg('survey.error.missing')
export const ERR_STATUS_CHANGED = msg('survey.error.statusChanged')
export const ERR_NOTE_EMPTY = msg('survey.error.noteEmpty')
export const ERR_NOTE_LONG = msg('survey.error.noteLong', { max: NOTE_MAX })
export const ERR_NOTE_LIMIT = msg('survey.error.noteLimit', { max: NOTES_PER_SURVEY })

export type Note = { id: number; text: string; author: string; createdAt: number }
export type SurveyItem = {
  id: number
  customer: { name: string; countryCode: string; phone: string; email: string | null } | null
  status: SurveyStatus
  origin: 'booking' | 'qr' | null
  linkDate: string
  bookingDate: string | null
  answerDate: string | null
  lapsed: boolean
  comment: string | null
  ratings: Record<Rating, number> | null
  average: number | null
  notes: Note[]
}
export type Summary = Record<Rating | 'overall', number | null> & { ratings: number; comments: number; customers: number }
export type SurveyPage = { today: string; timezone: string; items: SurveyItem[]; kept: SurveyItem[]; total: number; page: number; pages: number; pageSize: number; any: boolean; general: Summary; period: Summary }

// Which surveys count, for the list and the totals: every answered one, an unanswered one only while its booking is seated or finished.
const JOINS = 'FROM surveys s JOIN bookings b ON b.id = s.booking_id LEFT JOIN customers c ON c.id = b.customer_id'
const FROM = `${JOINS}
  WHERE (s.answered_at IS NOT NULL OR b.status IN (${SEATED_OR_FINISHED}))`

// The order is always total. By rating, unanswered ones go last (their sum is NULL).
const RECENT = 'COALESCE(s.answered_at, s.created_at) DESC, s.id DESC'
const SUM = '(s.food + s.ambience + s.experience + s.service)'
const ORDER = {
  recent: RECENT,
  oldest: 'COALESCE(s.answered_at, s.created_at), s.id',
  best: `${SUM} DESC NULLS LAST, ${RECENT}`,
  worst: `${SUM} ASC NULLS LAST, ${RECENT}`,
}

function summary(db: DatabaseSync, days?: { from: string; to: string }): Summary {
  const row = db
    .prepare(
      `SELECT AVG(s.food) AS food, AVG(s.ambience) AS ambience, AVG(s.experience) AS experience, AVG(s.service) AS service, AVG(${SUM} / 4.0) AS overall,
         COUNT(s.answered_at) AS ratings, COUNT(s.comment) AS comments, COUNT(DISTINCT b.customer_id) AS customers
       ${FROM}${days ? ' AND s.day BETWEEN ? AND ?' : ''}`,
    )
    .get(...(days ? [days.from, days.to] : [])) as Summary
  return { ...row }
}

type Row = {
  id: number
  status: SurveyStatus
  origin: SurveyItem['origin']
  createdAt: number
  expiresAt: number
  answeredAt: number | null
  food: number
  ambience: number
  experience: number
  service: number
  comment: string | null
  bookingDate: string | null
  name: string | null
  countryCode: string
  phone: string
  email: string | null
}

const SELECT = `SELECT s.id, s.status, s.origin, s.created_at AS createdAt, s.expires_at AS expiresAt, s.answered_at AS answeredAt, s.food, s.ambience, s.experience, s.service, s.comment,
  b.date AS bookingDate, c.name, c.country_code AS countryCode, c.phone, c.email`

// The rows as cards, each with its internal comments.
function toItems(db: DatabaseSync, rows: Row[], tz: string, now: number): SurveyItem[] {
  const notes = db
    .prepare(
      `SELECT n.id, n.survey_id AS surveyId, n.text, u.email AS author, n.created_at AS createdAt
       FROM survey_comments n JOIN users u ON u.id = n.created_by
       WHERE n.deleted_at IS NULL AND n.survey_id IN (SELECT value FROM json_each(?)) ORDER BY n.created_at, n.id`,
    )
    .all(JSON.stringify(rows.map((r) => r.id))) as (Note & { surveyId: number })[]

  return rows.map((r): SurveyItem => {
    const ratings = r.answeredAt === null ? null : { food: r.food, ambience: r.ambience, experience: r.experience, service: r.service }
    return {
      id: r.id,
      customer: r.name === null ? null : { name: r.name, countryCode: r.countryCode, phone: r.phone, email: r.email },
      status: r.status,
      origin: r.origin,
      linkDate: todayIn(tz, r.createdAt),
      bookingDate: r.bookingDate,
      answerDate: r.answeredAt === null ? null : todayIn(tz, r.answeredAt),
      lapsed: r.answeredAt === null && now >= r.expiresAt,
      comment: r.comment,
      ratings,
      average: ratings && (r.food + r.ambience + r.experience + r.service) / 4,
      notes: notes.filter((n) => n.surveyId === r.id).map(({ surveyId: _, ...n }) => n),
    }
  })
}

// `keep` names surveys to read as stored too, whatever the criteria: the screen's cards that stay after they stop matching.
export function listSurveys(db: DatabaseSync, search: SurveysSearch & { keep?: number[] }, tz: string, now = Date.now()): SurveyPage {
  const today = todayIn(tz, now)
  const period = surveyPeriod(search, today)
  const conds = ['s.day BETWEEN ? AND ?']
  const params: (string | number)[] = [period.from, period.to]
  if (search.status) (conds.push('s.status = ?'), params.push(search.status))
  const q = search.q?.trim()
  if (q) {
    const match = customerTextMatch(q)
    conds.push(match.sql)
    params.push(...match.params)
  }
  const where = `${FROM} AND ${conds.join(' AND ')}`
  const total = (db.prepare(`SELECT COUNT(*) AS n ${where}`).get(...params) as { n: number }).n
  const pages = Math.max(1, Math.ceil(total / SURVEY_PAGE_SIZE))
  const page = Math.min(search.page ?? 1, pages)
  const rows = db
    .prepare(`${SELECT} ${where} ORDER BY ${ORDER[search.sort ?? 'recent']} LIMIT ? OFFSET ?`)
    .all(...params, SURVEY_PAGE_SIZE, (page - 1) * SURVEY_PAGE_SIZE) as Row[]
  const items = toItems(db, rows, tz, now)
  // Not through FROM: a kept card is read even if its booking no longer counts.
  const extra = (search.keep ?? []).filter((id) => !rows.some((r) => r.id === id))
  const kept = extra.length
    ? toItems(
        db,
        db
          .prepare(`${SELECT} ${JOINS} WHERE s.id IN (SELECT value FROM json_each(?))`)
          .all(JSON.stringify(extra)) as Row[],
        tz,
        now,
      )
    : []
  const any = db.prepare(`SELECT 1 ${FROM} LIMIT 1`).get() !== undefined
  return { today, timezone: tz, items, kept, total, page, pages, pageSize: SURVEY_PAGE_SIZE, any, general: summary(db), period: summary(db, period) }
}

export type Refusal = { ok: false; error: Msg; fields?: Record<string, Msg> }
type Result = { ok: true } | Refusal

// Why nothing changed: `error` says it for a stored survey.
function refused(db: DatabaseSync, id: number, error: Msg): Result {
  return { ok: false, error: db.prepare('SELECT 1 FROM surveys WHERE id = ?').get(id) ? error : ERR_NO_SURVEY }
}

// `seen` is the status on the screen: a change over a newer one is refused.
export function setSurveyStatus(db: DatabaseSync, input: { id: number; status: SurveyStatus; seen: SurveyStatus; userId: number }, now = Date.now()): Result {
  const done = db.prepare('UPDATE surveys SET status = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = ?').run(input.status, now, input.userId, input.id, input.seen)
  if (done.changes) return { ok: true }
  return refused(db, input.id, ERR_STATUS_CHANGED)
}

export function addSurveyComment(db: DatabaseSync, input: { surveyId: number; text: string; userId: number }, now = Date.now()): Result {
  const text = input.text.replaceAll('\0', '').trim()
  const invalid = !text ? ERR_NOTE_EMPTY : text.length > NOTE_MAX ? ERR_NOTE_LONG : null
  if (invalid) return { ok: false, error: invalid, fields: { text: invalid } }
  // One statement counts and inserts, so the limit holds.
  const done = db
    .prepare(
      `INSERT INTO survey_comments (survey_id, text, created_by, created_at)
       SELECT id, ?, ?, ? FROM surveys WHERE id = ? AND (SELECT COUNT(*) FROM survey_comments WHERE survey_id = surveys.id AND deleted_at IS NULL) < ${NOTES_PER_SURVEY}`,
    )
    .run(text, input.userId, now, input.surveyId)
  if (done.changes) return { ok: true }
  return refused(db, input.surveyId, ERR_NOTE_LIMIT)
}

// The row stays, marked. Deleting it again changes nothing.
export function deleteSurveyComment(db: DatabaseSync, input: { id: number; userId: number }, now = Date.now()): { ok: true } {
  db.prepare('UPDATE survey_comments SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL').run(now, input.userId, input.id)
  return { ok: true }
}
