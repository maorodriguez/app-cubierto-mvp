import type { DatabaseSync } from 'node:sqlite'
import { readPlatformSession, readSessionToken } from './session.ts'
import { getTenant, openTenantDb, withTenantDatabase } from './tenants.ts'
import type { Role } from './tenant-users.ts'
import { TenantStatus } from '../lib/stored-values.ts'
import { msg, tr } from '../i18n/core.ts'
import type { Locale } from '../i18n/core.ts'
import type { Mode, Theme } from '../themes/themes.ts'
import { logFailure } from './server-failure.ts'
import { ACCOUNT_CHANGED_HEADER } from '../lib/screen-account.ts'

// Context of each request: whose it is and which database it operates on. It is what isolates the restaurants.

export const ERR_UNAUTHENTICATED = 'No autenticado'

export const ERR_UNAVAILABLE = msg('error.tenant.unavailable')

// The restaurant's database could not be opened (corrupt, failed migration): not a logout; the transport answers 503.
export class TenantUnavailableError extends Error {
  constructor() {
    super(tr('es', ERR_UNAVAILABLE))
  }
}

export type TenantContext = { db: DatabaseSync; userId: number; tenantId: number; tz: string; role: Role; email: string; tenantName: string; locale: Locale; theme: Theme; mode: Mode; sessionId: string | null }
export type PlatformContext = { adminId: number; email: string; locale: Locale; theme: Theme; mode: Mode }

// Which account a document draws: user ids repeat from restaurant to restaurant.
export const accountKey = (tenantId: number, userId: number): string => `${tenantId}:${userId}`

// True when a screen states an account (lib/screen-account.ts) and the cookie is another one's by now. Read from the token alone, so nothing
// is opened; without a statement or a session there is nothing to refuse, and the usual checks answer.
export function isOtherAccountCookie(token: string | undefined, stated: string | null | undefined, now = Date.now()): boolean {
  if (!stated) return false
  const session = readSessionToken(token, now)
  return session !== null && accountKey(session.tenantId, session.userId) !== stated
}

// The same for the platform panel. An administrator's key is never a restaurant account's.
export const adminAccountKey = (adminId: number): string => `p:${adminId}`

export function isOtherAdminCookie(token: string | undefined, stated: string | null | undefined, now = Date.now()): boolean {
  if (!stated) return false
  const session = readPlatformSession(token, now)
  return session !== null && adminAccountKey(session.adminId) !== stated
}

// The one refusal of such a request. No body: nothing of the other account is in it.
export const accountRefusal = (headers: Record<string, string> = {}, status = 409): Response =>
  new Response(null, { status, headers: { [ACCOUNT_CHANGED_HEADER]: '1', 'Cache-Control': 'no-store', ...headers } })

// The row of a cookie with `sid`: it must exist, be the cookie's user's and not have been closed. A read with no side effects.
const rowOpen = (db: DatabaseSync, sessionId: string, userId: number): boolean => db.prepare('SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND closed_at IS NULL').get(sessionId, userId) !== undefined

// null if there is no valid session of an active, not deleted user of an active, not deleted restaurant; throws TenantUnavailableError if its database cannot be opened.
export function tryTenantContext(platform: DatabaseSync, token: string | undefined, now = Date.now()): TenantContext | null {
  const session = readSessionToken(token, now)
  if (!session) return null
  const tenant = getTenant(platform, session.tenantId)
  if (!tenant || tenant.deletedAt !== null || tenant.status !== TenantStatus.active) return null
  if (session.issuedAt < tenant.sessionsValidAfter) return null // opened before the restaurant was deleted
  const db = withTenantDatabase(tenant, (open) => open)
  if (!db) throw new TenantUnavailableError()
  const user = db.prepare('SELECT id, email, role, active, deleted_at, locale, theme, color_mode, sessions_valid_after FROM users WHERE id = ?').get(session.userId) as { id: number; email: string; role: Role; active: number; deleted_at: number | null; locale: Locale; theme: Theme; color_mode: Mode; sessions_valid_after: number } | undefined
  if (!user || user.active !== 1 || user.deleted_at !== null) return null
  if (session.issuedAt < user.sessions_valid_after) return null // the password changed after this session was opened
  if (session.sessionId !== null && !rowOpen(db, session.sessionId, user.id)) return null // closed from the list, or no row (a restored backup)
  return { db, userId: user.id, tenantId: tenant.id, tz: tenant.timezone, role: user.role, email: user.email, tenantName: tenant.name, locale: user.locale, theme: user.theme, mode: user.color_mode, sessionId: session.sessionId }
}

export const plainText = (body: string, status: number): Response => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

// The one mapping of TenantUnavailableError to HTTP, for the routes that answer a Response (events stream, exports); anything else is not ours: null.
export const unavailableResponse = (err: unknown): Response | null =>
  err instanceof TenantUnavailableError ? plainText(err.message, 503) : null

// For what also renders signed out (language, look, the live stream's re-check): an unavailable restaurant counts as no session. Only that error is absorbed.
export function lookContext(platform: DatabaseSync, token: string | undefined, now = Date.now()): TenantContext | null {
  try {
    return tryTenantContext(platform, token, now)
  } catch (err) {
    if (err instanceof TenantUnavailableError) return null
    throw err
  }
}

// The answer of `getMe`: the user, null when signed out, or a marker (not a throw, so it survives serialization) when the restaurant's database cannot be opened.
export const UNAVAILABLE = { unavailable: true } as const
export function meOrUnavailable(platform: DatabaseSync, token: string | undefined, now = Date.now()) {
  try {
    const c = tryTenantContext(platform, token, now)
    return c ? { id: c.userId, account: accountKey(c.tenantId, c.userId), email: c.email, tenantName: c.tenantName, role: c.role, locale: c.locale, theme: c.theme, mode: c.mode } : null
  } catch (err) {
    if (err instanceof TenantUnavailableError) return UNAVAILABLE
    throw err
  }
}

export function tenantContext(platform: DatabaseSync, token: string | undefined, now = Date.now()): TenantContext {
  const ctx = tryTenantContext(platform, token, now)
  if (!ctx) throw new Error(ERR_UNAUTHENTICATED)
  return ctx
}

export function tryPlatformContext(platform: DatabaseSync, token: string | undefined, now = Date.now()): PlatformContext | null {
  const session = readPlatformSession(token, now)
  if (!session) return null
  const admin = platform.prepare('SELECT id, email, locale, theme, color_mode, sessions_valid_after FROM platform_admins WHERE id = ?').get(session.adminId) as { id: number; email: string; locale: Locale; theme: Theme; color_mode: Mode; sessions_valid_after: number } | undefined
  if (!admin || session.issuedAt < admin.sessions_valid_after) return null // opened before the default password was rotated
  return { adminId: admin.id, email: admin.email, locale: admin.locale, theme: admin.theme, mode: admin.color_mode }
}

export function platformContext(platform: DatabaseSync, token: string | undefined, now = Date.now()): PlatformContext {
  const ctx = tryPlatformContext(platform, token, now)
  if (!ctx) throw new Error(ERR_UNAUTHENTICATED)
  return ctx
}

// Logout ends every session of the account, on all its devices (the cookie alone could be copied and replayed). Only a still valid
// session may do it, so a revoked, closed or rowless cookie sent again signs nobody out. false: they are still valid, because recording
// their end failed (logged). A restaurant whose database cannot be opened still answers true: this device signs out anyway.
export function endTenantSessions(platform: DatabaseSync, token: string | undefined, now = Date.now()): boolean {
  const session = readSessionToken(token, now)
  if (!session) return true
  const tenant = getTenant(platform, session.tenantId)
  if (!tenant || tenant.deletedAt !== null || session.issuedAt < tenant.sessionsValidAfter) return true // already ended
  let opened = false
  try {
    const db = openTenantDb(tenant.dbPath)
    opened = true
    // Read directly and not through tryTenantContext, so that "Salir" with the restaurant suspended still ends the sessions.
    if (session.sessionId !== null && !rowOpen(db, session.sessionId, session.userId)) return true
    db.prepare('UPDATE users SET sessions_valid_after = ? WHERE id = ? AND sessions_valid_after <= ?').run(now, session.userId, session.issuedAt)
    return true
  } catch (err) {
    logFailure(`[auth] could not end the sessions of a user of restaurant ${tenant.slug}: ${(err as Error).message}`)
    return !opened // unopenable: this device still signs out
  }
}

export function endPlatformSessions(platform: DatabaseSync, token: string | undefined, now = Date.now()): boolean {
  const session = readPlatformSession(token, now)
  if (!session) return true
  try {
    platform.prepare('UPDATE platform_admins SET sessions_valid_after = ? WHERE id = ? AND sessions_valid_after <= ?').run(now, session.adminId, session.issuedAt)
    return true
  } catch (err) {
    logFailure(`[auth] could not end the sessions of a platform administrator: ${(err as Error).message}`)
    return false
  }
}

// The answer of both sign-outs. The browser needs `signedOut: true` to call it done: something answering in the server's place cannot say this.
export function signOutAnswer(recorded: boolean, dropCookie: () => void): { signedOut: boolean } {
  if (recorded) dropCookie() // kept otherwise: with it, pressing again can still record the end of the sessions
  return { signedOut: recorded }
}
