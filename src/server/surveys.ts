import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { msg, type Msg } from '../i18n/core.ts'
import { todayIn } from '../lib/dates.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { SURVEY_BOOKING_STATUSES, SURVEY_TOKEN, SURVEY_TTL_MS, canSurvey, parseAnswer } from '../lib/surveys.ts'
import { surveyRestaurant } from './public-page.ts'
import { logFailure } from './server-failure.ts'

// The survey link of a booking and the diner's answer (docs/surveys.md). Only the token's hash is stored.

export const ERR_NOT_SURVEYABLE = msg('survey.error.booking')
export const ERR_LINK_CHANGED = msg('survey.error.changed')
export const ERR_ANSWERED = msg('survey.error.answered')

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export type LinkState = { state: 'none' } | { state: 'active' | 'expired' | 'answered'; createdAt: number; expiresAt: number }
export type LinkInfo = { ok: true; link: LinkState } | { ok: false; error: Msg }
export type NewLink = { ok: true; token: string; expiresAt: number } | { ok: false; error: Msg }

type LinkRow = { createdAt: number; expiresAt: number; answeredAt: number | null }

function eligible(db: DatabaseSync, bookingId: number): boolean {
  const booking = db.prepare('SELECT type, status FROM bookings WHERE id = ?').get(bookingId) as { type: BookingType; status: BookingStatus } | undefined
  return !!booking && canSurvey(booking)
}

const linkRow = (db: DatabaseSync, bookingId: number) =>
  db.prepare('SELECT created_at AS createdAt, expires_at AS expiresAt, answered_at AS answeredAt FROM surveys WHERE booking_id = ?').get(bookingId) as LinkRow | undefined

export function getSurveyLink(db: DatabaseSync, bookingId: number, now = Date.now()): LinkInfo {
  if (!eligible(db, bookingId)) return { ok: false, error: ERR_NOT_SURVEYABLE }
  const row = linkRow(db, bookingId)
  if (!row) return { ok: true, link: { state: 'none' } }
  const state = row.answeredAt !== null ? 'answered' : now >= row.expiresAt ? 'expired' : 'active'
  return { ok: true, link: { state, createdAt: row.createdAt, expiresAt: row.expiresAt } }
}

// `seen` is the link the dialog saw (its creation time, or null): another device's newer link is not replaced unknowingly.
// The survey's status and internal comments stay with the new token.
export function createSurveyLink(db: DatabaseSync, input: { bookingId: number; seen: number | null; userId: number }, tz: string, now = Date.now()): NewLink {
  if (!eligible(db, input.bookingId)) return { ok: false, error: ERR_NOT_SURVEYABLE }
  const row = linkRow(db, input.bookingId)
  if (row && row.answeredAt !== null) return { ok: false, error: ERR_ANSWERED }
  if ((row?.createdAt ?? null) !== input.seen) return { ok: false, error: ERR_LINK_CHANGED }
  const token = randomBytes(32).toString('base64url')
  const expiresAt = now + SURVEY_TTL_MS
  db.prepare(
    `INSERT INTO surveys (booking_id, token_hash, created_by, created_at, expires_at, day) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (booking_id) DO UPDATE SET token_hash = excluded.token_hash, created_by = excluded.created_by,
       created_at = excluded.created_at, expires_at = excluded.expires_at, day = excluded.day`,
  ).run(input.bookingId, hashToken(token), input.userId, now, expiresAt, todayIn(tz, now))
  return { ok: true, token, expiresAt }
}

export type PublicSurvey = { state: 'not-found' } | { state: 'open' | 'used' | 'expired'; name: string }

const NOT_FOUND = { state: 'not-found' } as const
export const SEATED_OR_FINISHED = SURVEY_BOOKING_STATUSES.map((s) => `'${s}'`).join(', ')

type Found = { state: 'open' | 'used' | 'expired'; name: string; db: DatabaseSync; tz: string; id: number }

// The order of requirement 12: the token's shape, the restaurant, the token, answered, expired, the booking. A malformed one opens nothing.
function lookUp(platform: DatabaseSync, input: unknown, now: number): Found | typeof NOT_FOUND {
  const { slug, token } = (typeof input === 'object' && input !== null ? input : {}) as { slug?: unknown; token?: unknown }
  if (typeof token !== 'string' || !SURVEY_TOKEN.test(token)) return NOT_FOUND
  const restaurant = surveyRestaurant(platform, slug)
  if (!restaurant) return NOT_FOUND
  const { db, name, tz, pageOn } = restaurant
  let row: { id: number; bookingId: number; expiresAt: number; answeredAt: number | null } | undefined
  try {
    row = db.prepare('SELECT id, booking_id AS bookingId, expires_at AS expiresAt, answered_at AS answeredAt FROM surveys WHERE token_hash = ?').get(hashToken(token)) as typeof row
  } catch (err) {
    // With the page off a 500 would reveal the restaurant. The token is not confirmed, so it is "not found"; the reason stays here.
    if (pageOn) throw err
    logFailure(`[db] could not read a survey link of restaurant ${slug}: ${(err as Error).message}`)
    return NOT_FOUND
  }
  if (!row) return NOT_FOUND
  const found = { name, db, tz, id: row.id }
  if (row.answeredAt !== null) return { ...found, state: 'used' }
  if (now >= row.expiresAt) return { ...found, state: 'expired' }
  return eligible(db, row.bookingId) ? { ...found, state: 'open' } : NOT_FOUND
}

// What the page gets: the restaurant's name and the state of the link, nothing else.
export function publicSurvey(platform: DatabaseSync, input: unknown, now = Date.now()): PublicSurvey {
  const found = lookUp(platform, input, now)
  return found.state === 'not-found' ? found : { state: found.state, name: found.name }
}

export type Sent = { state: 'sent' | 'used' | 'expired' | 'not-found' } | { state: 'invalid'; fields: Record<string, Msg> }

export function answerSurvey(platform: DatabaseSync, input: unknown, now = Date.now()): Sent {
  const found = lookUp(platform, input, now)
  if (found.state !== 'open') return { state: found.state }
  const parsed = parseAnswer(input)
  if (!parsed.ok) return { state: 'invalid', fields: parsed.fields }
  const { food, ambience, experience, service, comment } = parsed.answer
  const origin = (input as { src?: unknown }).src === 'qr' ? 'qr' : 'booking'
  // Single use: one statement that checks everything again.
  const stored = found.db
    .prepare(
      `UPDATE surveys SET food = ?, ambience = ?, experience = ?, service = ?, comment = ?, origin = ?, answered_at = ?, day = ?
       WHERE id = ? AND answered_at IS NULL AND expires_at > ?
         AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = surveys.booking_id AND b.type = '${BookingType.reservation}' AND b.status IN (${SEATED_OR_FINISHED}))`,
    )
    .run(food, ambience, experience, service, comment, origin, now, todayIn(found.tz, now), found.id, now)
  if (stored.changes) return { state: 'sent' }
  const again = lookUp(platform, input, now)
  return { state: again.state === 'open' ? 'not-found' : again.state }
}
