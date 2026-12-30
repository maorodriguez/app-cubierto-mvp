import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { msg, t, type Locale } from '../i18n/core.ts'
import { TenantStatus } from '../lib/stored-values.ts'
import { ERR_UNAVAILABLE } from './context.ts'
import type { Mailer } from './mailer.ts'
import { hashPassword } from './password.ts'
import { getTenant, openTenantDb } from './tenants.ts'
import { normalizeEmail, resetPassword, type Failure } from './tenant-users.ts'
import { logFailure } from './server-failure.ts'

export const RESET_TTL_MS = 60 * 60 * 1000
export const RESET_MAX_PER_HOUR = 3
export const ERR_INVALID_LINK = msg('error.recovery.invalidLink')

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

// A user's pending links stop working. They live in the platform database, apart from the user's own row.
export function useUpResetLinks(platform: DatabaseSync, tenantId: number, userId: number, now: number): void {
  platform.prepare('UPDATE password_resets SET used_at = ? WHERE tenant_id = ? AND user_id = ? AND used_at IS NULL').run(now, tenantId, userId)
}

type Row = { id: number; tenant_id: number; user_id: number }
type Deps = { mailer: Mailer; appUrl: string; log?: (line: string) => void; newToken?: () => string }

// Asks for a recovery link. It never says whether the email exists: callers answer the same in every case, and every path pays the same
// hashing cost. The returned promise settles when the email has been handed to the
// mailer (a failure there is logged, never thrown); the server function does not wait for it.
export async function requestPasswordReset(platform: DatabaseSync, emailInput: string, now: number, deps: Deps): Promise<void> {
  hashPassword('same-cost-in-every-branch') // every path pays one hash, so the response time does not tell whether the email exists
  const email = normalizeEmail(emailInput)
  const idx = platform.prepare('SELECT tenant_id FROM user_emails WHERE email = ?').get(email) as { tenant_id: number } | undefined
  const tenant = idx ? getTenant(platform, idx.tenant_id) : null
  let user: { id: number; active: number; deleted_at: number | null; locale: Locale } | undefined
  if (tenant && tenant.deletedAt === null && tenant.status === TenantStatus.active) {
    try {
      user = openTenantDb(tenant.dbPath).prepare('SELECT id, active, deleted_at, locale FROM users WHERE lower(trim(email)) = ?').get(email) as typeof user
    } catch (err) {
      // Log only: the answer stays the same as for an unknown email.
      ;(deps.log ?? logFailure)(`[auth] could not look up a recovery request in restaurant ${tenant.slug}: ${(err as Error).message}`)
    }
  }
  if (!tenant || !user || user.active !== 1 || user.deleted_at !== null) return
  const recent = (platform.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE email = ? AND created_at > ?').get(email, now - RESET_TTL_MS) as { n: number }).n
  if (recent >= RESET_MAX_PER_HOUR) return

  platform.prepare('UPDATE password_resets SET used_at = ? WHERE email = ? AND used_at IS NULL').run(now, email) // the newest link replaces the older ones
  const token = deps.newToken?.() ?? randomBytes(32).toString('base64url')
  platform
    .prepare('INSERT INTO password_resets (token_hash, tenant_id, user_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), tenant.id, user.id, email, now, now + RESET_TTL_MS)
  const link = `${deps.appUrl}/reset-password?token=${encodeURIComponent(token)}`
  try {
    await deps.mailer.send({ to: email, subject: t(user.locale, 'recovery.email.subject'), text: t(user.locale, 'recovery.email.body', { restaurant: tenant.name, link }) })
  } catch (err) {
    ;(deps.log ?? logFailure)(`[mail] could not send the recovery email: ${(err as Error).message}`)
  }
}

// What the public server function answers: always the same, whatever the email. The email goes out after answering.
export function passwordResetAnswer(platform: DatabaseSync, email: string, now: number, deps: Deps): { ok: true } {
  requestPasswordReset(platform, email, now, deps).catch((err) => (deps.log ?? logFailure)(`[mail] recovery request failed: ${(err as Error).message}`))
  return { ok: true }
}

// The unused, unexpired link of this token whose restaurant and user are still active and not deleted; 'unavailable' when the
// restaurant's database does not open, as the link cannot be told apart from a good one then.
function findLink(platform: DatabaseSync, token: string, now: number): (Row & { db: DatabaseSync }) | 'unavailable' | null {
  if (!token || token.length > 200) return null
  const row = platform.prepare('SELECT id, tenant_id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(hashToken(token), now) as Row | undefined
  if (!row) return null
  const tenant = getTenant(platform, row.tenant_id)
  if (!tenant || tenant.deletedAt !== null || tenant.status !== TenantStatus.active) return null
  let db: DatabaseSync | undefined
  try {
    db = openTenantDb(tenant.dbPath)
    const u = db.prepare('SELECT active, deleted_at FROM users WHERE id = ?').get(row.user_id) as { active: number; deleted_at: number | null } | undefined
    return u && u.active === 1 && u.deleted_at === null ? { ...row, db } : null
  } catch (err) {
    logFailure(`[auth] could not check a recovery link of restaurant ${tenant.slug}: ${(err as Error).message}`)
    return db ? null : 'unavailable'
  }
}

export const inspectResetToken = (platform: DatabaseSync, token: string, now: number): boolean => findLink(platform, token, now) !== null

// Sets the new password through a valid link: the link is used up and every session of the user ends. A refused password
// (too short) leaves the link valid.
export function resetPasswordWithToken(platform: DatabaseSync, input: { token: string; password: unknown }, now: number): { ok: true } | Failure {
  const link = findLink(platform, input.token, now)
  if (!link) return { ok: false, error: ERR_INVALID_LINK }
  if (link === 'unavailable') return { ok: false, error: ERR_UNAVAILABLE }
  const res = resetPassword(link.db, link.user_id, input.password, now)
  if (!res.ok) return res
  useUpResetLinks(platform, link.tenant_id, link.user_id, now)
  return { ok: true }
}
