import { isIP, isIPv6 } from 'node:net'
import { msg } from '../i18n/core.ts'

// Same normalization as tenant-users.normalizeEmail, and the keys of auth.ERR_SUSPENDED and context.ERR_UNAVAILABLE, repeated here so tenant-users (resetPassword clears the counter) and auth can import this module without a cycle.
const SUSPENDED = msg('error.auth.suspended').key
// Neither says anything about the credentials, so neither counts. shortcut: an unavailable answer is never throttled (an outage must not lock staff out), which lets anyone learn which emails belong to a down restaurant (docs/auth.md); count it if that matters more.
const NOT_A_FAILURE: string[] = [SUSPENDED, msg('error.tenant.unavailable').key]
const normalizeEmail = (s: string): string => s.trim().toLowerCase()

// Brute-force guard for both sign-in endpoints (docs/auth.md "Sign-in throttling").
// In memory, per process: counters are lost on restart and not shared between instances.
// shortcut: single-process app (one container, local SQLite), so no shared store; with several instances each one counts on its own, move this to the platform DB or Redis.

// Max lengths, checked before any scrypt call. Email: the RFC 5321 limit (same as password recovery). Password: same as the reset form.
export const LOGIN_EMAIL_MAX = 254
export const LOGIN_PASSWORD_MAX = 500

// Failed attempts allowed per window: per account from one client IP (never per account alone, or anyone who knows an email could lock its
// owner out) and per client IP. The IP limit is higher: an office or NAT shares one.
// shortcut: guesses spread over many IPs have no total cap per account; if that shows up, add a challenge (not an account-wide lock).
export const ACCOUNT_MAX_FAILURES = 5
export const IP_MAX_FAILURES = 20
export const WINDOW_MS = 15 * 60 * 1000
const MAX_KEYS = 10_000 // memory bound: random emails must not grow the maps without limit

type Hits = Map<string, number[]> // key -> timestamps of recent hits (at most `max`)

const recent = (m: Hits, key: string, windowMs: number, now: number) => {
  const fresh = (m.get(key) ?? []).filter((t) => now - t < windowMs)
  if (fresh.length) m.set(key, fresh)
  else m.delete(key)
  return fresh
}
// Seconds until the key may try again (0 = may try now): the oldest hit that counts leaves the window.
const wait = (m: Hits, key: string, max: number, windowMs: number, now: number) => {
  const fresh = recent(m, key, windowMs, now)
  return fresh.length >= max ? Math.ceil((fresh[fresh.length - max] + windowMs - now) / 1000) : 0
}
const add = (m: Hits, key: string, max: number, windowMs: number, now: number) => {
  const fresh = recent(m, key, windowMs, now)
  if (fresh.length >= max) return // blocked attempts do not extend the lock
  m.delete(key) // re-insert so the Map order is least recently hit first
  m.set(key, [...fresh, now])
  if (m.size > MAX_KEYS) m.delete(m.keys().next().value!)
}

const pairKey = (email: string, ip: string) => `${normalizeEmail(email)}\0${ip}`

export function createLoginThrottle(opts: { accountMax?: number; ipMax?: number; windowMs?: number } = {}) {
  const { accountMax = ACCOUNT_MAX_FAILURES, ipMax = IP_MAX_FAILURES, windowMs = WINDOW_MS } = opts
  const accounts: Hits = new Map()
  const ips: Hits = new Map()

  return {
    retryAfter: (email: string, ip: string, now = Date.now()) => Math.max(wait(accounts, pairKey(email, ip), accountMax, windowMs, now), wait(ips, ip, ipMax, windowMs, now)),
    fail: (email: string, ip: string, now = Date.now()) => {
      add(accounts, pairKey(email, ip), accountMax, windowMs, now)
      add(ips, ip, ipMax, windowMs, now)
    },
    // A good sign-in clears that account from that IP only; the IP keeps its count so one valid account cannot launder guesses against others.
    succeed: (email: string, ip: string) => void accounts.delete(pairKey(email, ip)),
    // A password reset clears the account from every IP.
    unlock: (email: string) => {
      const prefix = pairKey(email, '')
      for (const key of accounts.keys()) if (key.startsWith(prefix)) accounts.delete(key)
    },
  }
}
export type LoginThrottle = ReturnType<typeof createLoginThrottle>

// One throttle per endpoint: a restaurant email and a platform email never share a counter.
export const tenantThrottle = createLoginThrottle()
export const platformThrottle = createLoginThrottle()

// Password recovery is public and pays one scrypt (blocking) per request, so every request counts, per client IP.
export const RECOVERY_IP_MAX = 10

// Returns 0 and counts the request, or the seconds until this IP may ask again.
export function createRequestThrottle(max = RECOVERY_IP_MAX, windowMs = WINDOW_MS) {
  const ips: Hits = new Map()
  return (ip: string, now = Date.now()): number => {
    const retryAfter = wait(ips, ip, max, windowMs, now)
    if (!retryAfter) add(ips, ip, max, windowMs, now)
    return retryAfter
  }
}
export const recoveryThrottle = createRequestThrottle()
// Public pages under /r: one diner-facing load each. Diners on a restaurant's Wi-Fi share an address, hence the high ceiling.
export const publicThrottle = createRequestThrottle(120, 60_000)
// Sending a survey answer (docs/surveys.md): a dining room shares one address.
export const surveyThrottle = createRequestThrottle(60, WINDOW_MS)

export type Guarded<R> = { blocked: false; result: R } | { blocked: true; status: 400 | 429; retryAfter?: number }

// Order: length limits (400) -> lock check (429) -> `run` (the scrypt work) -> count the failure or clear the account.
// A suspended restaurant (ERR_SUSPENDED) is only reported when the credentials were right, so it is neither a failure nor a success; an unavailable one (ERR_UNAVAILABLE) is reported without looking at the credentials and is not counted either.
// Neither a rejected nor a locked attempt reaches `run`.
export function guardedLogin<R extends { ok: boolean }>(throttle: LoginThrottle, input: { email: string; password: string }, ip: string, run: () => R, now = Date.now()): Guarded<R> {
  if (input.email.length > LOGIN_EMAIL_MAX || input.password.length > LOGIN_PASSWORD_MAX) return { blocked: true, status: 400 }
  const retryAfter = throttle.retryAfter(input.email, ip, now)
  if (retryAfter > 0) return { blocked: true, status: 429, retryAfter }
  const result = run()
  if (result.ok) throttle.succeed(input.email, ip)
  else if (!NOT_A_FAILURE.includes((result as { error?: { key?: string } }).error?.key ?? '')) throttle.fail(input.email, ip, now)
  return { blocked: false, result }
}

// Thrown from the server function so the client sees the real status; the page reads `status` and `Retry-After`.
export function rejection(g: Extract<Guarded<unknown>, { blocked: true }>): Response {
  return new Response(g.status === 429 ? 'Too many attempts' : 'Invalid input', { status: g.status, headers: g.retryAfter ? { 'Retry-After': String(g.retryAfter) } : {} })
}

// Drops an IPv6 zone id and the ::ffff: prefix of an IPv4-mapped address.
const plainIp = (ip: string): string => ip.split('%')[0].replace(/^::ffff:(?=\d+\.)/i, '')
// IPv6 clients get a whole /64 (a home or office prefix) as one key: one machine owns 2^64 addresses, so per-address keys would be free to rotate.
function ipKey(ip: string): string {
  const addr = plainIp(ip)
  if (!isIPv6(addr)) return addr
  const [head, tail] = addr.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = addr.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`
}

// Client address. TRUST_PROXY=1 uses the last X-Forwarded-For entry (the one the proxy appended; earlier ones are client-controlled) from any peer; set it only when exactly one trusted proxy sits in front.
// Anything else (0, unset) uses the socket address. Production refuses to start unless TRUST_PROXY is 0 or 1 (env.trustProxy), so an install cannot silently share the proxy's address as one key.
// The entry is used only when it is an IP address; anything else falls back to the socket address.
export function clientIp(forwardedFor: string | undefined, socketIp: string | undefined, env: Record<string, string | undefined> = process.env): string {
  const entry = env.TRUST_PROXY === '1' ? forwardedFor?.split(',').at(-1)?.trim() : undefined
  return ipKey((entry && isIP(entry) ? entry : socketIp) || 'unknown')
}
