import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { lookContext, type TenantContext } from './context.ts'
import { createSessionToken, SESSION_TTL_SECONDS } from './session.ts'
import { getTenant, openTenantDb } from './tenants.ts'
import { readUserAgent } from '../lib/user-agent.ts'
import { msg, type Msg } from '../i18n/core.ts'
import { logFailure } from './server-failure.ts'

// Open sessions of a restaurant: the row stored at each sign-in, the list an administrator sees and closing one.
// Whether a request may use its row is checked in context.ts.

const TTL_MS = SESSION_TTL_SECONDS * 1000
export const SESSION_KEEP_MS = 30 * 24 * 60 * 60 * 1000 // rows are deleted this long after their session ended

// Open: not closed, not expired and not revoked. The same rules as tryTenantContext (context.ts); a new way of revoking goes in both.
const OPEN = `s.closed_at IS NULL AND s.opened_at > :now - :ttl AND s.opened_at >= u.sessions_valid_after AND s.opened_at >= :tenantValidAfter AND u.active = 1 AND u.deleted_at IS NULL`

export type OpenSession = { id: string; email: string; os: string | null; browser: string | null; ip: string | null; lastUsedAt: number; openedAt: number; current: boolean }
export type SessionList = { now: number; timezone: string; items: OpenSession[] }

// Stores the row of a sign-in that was already verified and returns the cookie's token; null if it cannot be stored, because a cookie
// without a row would be a session nobody could see or close. The session of the cookie being replaced is closed: no device holds it any more.
export function startSession(platform: DatabaseSync, who: { userId: number; tenantId: number }, device: { userAgent: string | undefined; ip: string }, previous: string | undefined, now = Date.now()): string | null {
  const id = randomUUID()
  try {
    const { os, browser } = readUserAgent(device.userAgent)
    openTenantDb(getTenant(platform, who.tenantId)!.dbPath)
      .prepare('INSERT INTO sessions (id, user_id, os, browser, ip, opened_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, who.userId, os, browser, device.ip === 'unknown' ? null : device.ip, now, now)
  } catch (err) {
    logFailure(`[auth] could not store the session of a sign-in: ${(err as Error).message}`)
    return null
  }
  try {
    const old = lookContext(platform, previous, now) // it may belong to another user or restaurant
    if (old?.sessionId) old.db.prepare('UPDATE sessions SET closed_at = ? WHERE id = ? AND closed_at IS NULL').run(now, old.sessionId)
  } catch (err) {
    logFailure(`[auth] could not close the replaced session: ${(err as Error).message}`)
  }
  return createSessionToken(who.userId, who.tenantId, now, id)
}

const tenantValidAfter = (platform: DatabaseSync, ctx: TenantContext) => getTenant(platform, ctx.tenantId)!.sessionsValidAfter

// Latest use first. Also deletes, in this restaurant only, the rows of sessions that ended 30 days ago or more.
export function listSessions(platform: DatabaseSync, ctx: TenantContext, now = Date.now()): SessionList {
  try {
    ctx.db.prepare('DELETE FROM sessions WHERE COALESCE(closed_at, opened_at + ?) <= ?').run(TTL_MS, now - SESSION_KEEP_MS)
  } catch (err) {
    logFailure(`[sessions] could not delete old sessions: ${(err as Error).message}`)
  }
  const rows = ctx.db
    .prepare(`SELECT s.id, u.email, s.os, s.browser, s.ip, s.last_used_at AS lastUsedAt, s.opened_at AS openedAt FROM sessions s JOIN users u ON u.id = s.user_id WHERE ${OPEN} ORDER BY s.last_used_at DESC, s.opened_at DESC, s.id`)
    .all({ now, ttl: TTL_MS, tenantValidAfter: tenantValidAfter(platform, ctx) }) as Omit<OpenSession, 'current'>[]
  return { now, timezone: ctx.tz, items: rows.map((r) => ({ ...r, current: r.id === ctx.sessionId })) }
}

// Closes one open session of this restaurant. The caller's own is refused: "Salir" is the way to end it.
export function closeSession(platform: DatabaseSync, ctx: TenantContext, id: string, now = Date.now()): { ok: true } | { ok: false; error: Msg } {
  if (id === ctx.sessionId) return { ok: false, error: msg('error.session.own') }
  const { changes } = ctx.db
    .prepare(`UPDATE sessions AS s SET closed_at = :now WHERE s.id = :id AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND ${OPEN})`)
    .run({ id, now, ttl: TTL_MS, tenantValidAfter: tenantValidAfter(platform, ctx) })
  return changes ? { ok: true } : { ok: false, error: msg('error.session.closed') }
}
