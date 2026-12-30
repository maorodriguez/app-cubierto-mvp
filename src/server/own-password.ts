import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { fieldErrors } from '../lib/reservations.ts'
import { msg, zmsg } from '../i18n/core.ts'
import { ERR_UNAVAILABLE, type TenantContext } from './context.ts'
import { guardedLogin, LOGIN_PASSWORD_MAX, rejection, tenantThrottle } from './login-throttle.ts'
import { verifyPassword } from './password.ts'
import { useUpResetLinks } from './password-reset.ts'
import { logFailure } from './server-failure.ts'
import { startSession } from './sessions.ts'
import { inTransaction } from './tags.ts'
import { ERR_INVALID_USER, passwordField, resetPassword, type Failure } from './tenant-users.ts'

// A signed-in user's own password change (docs/auth.md "Changing your own password").

export const ERR_CURRENT_PASSWORD = msg('error.auth.currentPassword')

// An empty new password is checked on its own: `passwordField` reports "required" only when it is not a string.
const form = z.object({
  currentPassword: z.string().min(1, zmsg('validation.passwordRequired')).max(LOGIN_PASSWORD_MAX, zmsg('validation.passwordMax', { max: LOGIN_PASSWORD_MAX })),
  newPassword: z.string().min(1, zmsg('validation.passwordRequired')).pipe(passwordField),
})

// `me` comes from the session, never from the request. Returns the token of this device's new session; a locked account throws the 429.
export function changeOwnPassword(
  platform: DatabaseSync,
  me: TenantContext,
  input: { currentPassword: string; newPassword: string },
  device: { userAgent: string | undefined; ip: string },
  previous: string | undefined,
  now = Date.now(),
): { ok: true; token: string } | Failure {
  const parsed = form.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_USER, fields: fieldErrors(parsed.error) }
  const { currentPassword, newPassword } = parsed.data

  // Counted as a sign-in of this account: same counters, same limits.
  const g = guardedLogin(tenantThrottle, { email: me.email, password: currentPassword }, device.ip, () => {
    const { hash } = me.db.prepare('SELECT password_hash AS hash FROM users WHERE id = ?').get(me.userId) as { hash: string }
    return { ok: verifyPassword(currentPassword, hash) }
  })
  if (g.blocked) throw rejection(g)
  if (!g.result.ok) return { ok: false, error: ERR_CURRENT_PASSWORD, fields: { currentPassword: ERR_CURRENT_PASSWORD } }

  // All or nothing, with one `now`: a session opened before `sessions_valid_after` is refused (context.ts).
  const unstored = new Error('the new session could not be stored')
  let changed: { ok: true; token: string } | Failure
  try {
    changed = inTransaction(me.db, () => {
      const reset = resetPassword(me.db, me.userId, newPassword, now, false)
      if (!reset.ok) return reset
      const token = startSession(platform, me, device, previous, now)
      if (!token) throw unstored
      return { ok: true as const, token }
    })
  } catch (err) {
    if (err === unstored) return { ok: false, error: ERR_UNAVAILABLE }
    throw err
  }
  if (!changed.ok) return changed
  tenantThrottle.unlock(me.email) // only now: a change that is rolled back leaves a sign-in lock in place

  // The links live in the platform database: no shared transaction, and the password has already changed.
  try {
    useUpResetLinks(platform, me.tenantId, me.userId, now)
  } catch (err) {
    logFailure(`[auth] could not use up the recovery links after a password change: ${(err as Error).message}`)
  }
  return changed
}
