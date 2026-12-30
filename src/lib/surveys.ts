import { msg, type Msg } from '../i18n/core.ts'
import { addDays, isValidDate } from './dates.ts'
import type { SurveysSearch } from './route-search.ts'
import { BookingStatus, BookingType } from './stored-values.ts'
import type { Reservation } from './reservations.ts'

// Surveys (docs/surveys.md): the rules shared by the server and the screens.

export const SURVEY_TTL_MS = 7 * 24 * 60 * 60_000
export const SURVEY_COMMENT_MAX = 1000
// 32 random bytes in base64url.
export const SURVEY_TOKEN = /^[A-Za-z0-9_-]{43}$/
export const RATINGS = ['food', 'ambience', 'experience', 'service'] as const
export type Rating = (typeof RATINGS)[number]
export type Answer = Record<Rating, number> & { comment: string | null }

// A link is only for a reservation that arrived: never a walk-in, an upcoming or a cancelled booking.
export const SURVEY_BOOKING_STATUSES: readonly BookingStatus[] = [BookingStatus.seated, BookingStatus.finished]
export const canSurvey = (b: Pick<Reservation, 'type' | 'status'>): boolean => b.type === BookingType.reservation && SURVEY_BOOKING_STATUSES.includes(b.status)

export const surveyPath = (slug: string, token: string): string => `/r/${slug}/survey/${token}`

// Whatever was sent, to an answer or to one message per field. Whitespace at the ends of the comment goes (and NUL, which SQLite stops at):
// with nothing left there is no comment.
export function parseAnswer(input: unknown): { ok: true; answer: Answer } | { ok: false; fields: Record<string, Msg> } {
  const data = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const fields: Record<string, Msg> = {}
  const answer = { comment: null } as Answer
  for (const key of RATINGS) {
    const value = data[key]
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5) answer[key] = value
    else fields[key] = msg('survey.error.rating')
  }
  const comment = data.comment ?? ''
  const trimmed = typeof comment === 'string' ? comment.replaceAll('\0', '').trim() : null
  if (trimmed === null || trimmed.length > SURVEY_COMMENT_MAX) fields.comment = msg('survey.error.comment', { max: SURVEY_COMMENT_MAX })
  else answer.comment = trimmed || null
  return Object.keys(fields).length ? { ok: false, fields } : { ok: true, answer }
}

// --- The list at /surveys ---

export const SURVEY_STATUSES = ['new', 'in_progress', 'follow_up', 'replied'] as const
export type SurveyStatus = (typeof SURVEY_STATUSES)[number]
export const SURVEY_SORTS = ['oldest', 'best', 'worst'] as const // besides the default, most recent
// The most kept cards one reading of the list asks for.
export const KEPT_MAX = 100
export const SURVEY_PAGE_SIZE = 10
export const NOTE_MAX = 500
export const NOTES_PER_SURVEY = 50
export const RANGE_MAX_DAYS = 366

// The period in force: a valid range, else the last 7, 30 or 90 days, today included. `range` says which of the two it is.
export function surveyPeriod(search: SurveysSearch, today: string): { from: string; to: string; range: boolean } {
  const { from, to } = search
  if (from && to && isValidDate(from) && isValidDate(to) && from <= to && to <= addDays(from, RANGE_MAX_DAYS - 1)) return { from, to, range: true }
  return { from: addDays(today, 1 - (search.days ?? 7)), to: today, range: false }
}

// Up to two decimals, only when shown.
export const formatRating = (value: number | null): string => (value === null ? 'N/A' : String(Math.round(value * 100) / 100))
