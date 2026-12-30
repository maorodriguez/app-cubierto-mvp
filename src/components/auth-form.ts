import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core'

// Shared look of the sign-in family (restaurant, platform, recovery).
export const authCard = 'w-full max-w-sm space-y-4 rounded-card bg-surface p-6 shadow-overlay'
export const authField = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
export const authButton = 'touch-target w-full rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60'

// A sign-in server function throws a Response when it refuses before checking the password: 429 (locked, with Retry-After) or 400 (input too long).
export function loginRejection(e: unknown): Msg | null {
  if (!(e instanceof Response)) return null
  if (e.status === 429) return msg('error.auth.throttled', { minutes: Math.max(1, Math.ceil(Number(e.headers.get('Retry-After')) / 60)) })
  return e.status === 400 ? msg('error.auth.tooLong') : null
}
