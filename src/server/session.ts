import { createHmac, timingSafeEqual } from 'node:crypto'
import { isProductionLike, sessionSecrets } from './env.ts'

// Two session types, in different cookies and with a signed `typ`, so that neither is valid as the other:
// - restaurant ('t'): user and restaurant.
// - plataforma ('p'): super-administrador.

export const SESSION_COOKIE = 'session'
export const PLATFORM_COOKIE = 'platform_session'
export const SESSION_TTL_SECONDS = 60 * 60 * 12

// Options of both session cookies; Secure whenever production-like, plain http only in development and test.
export const sessionCookieOptions = (env: NodeJS.ProcessEnv = process.env) =>
  ({ httpOnly: true, sameSite: 'lax', secure: isProductionLike(env), path: '/', maxAge: SESSION_TTL_SECONDS }) as const

const secrets = sessionSecrets // SESSION_SECRET supports rotation: the first signs, all validate ("new,old")

const sign = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('base64url')

type Payload = { typ: 't'; uid: number; tid: number; iat?: number; exp: number; sid?: unknown } | { typ: 'p'; aid: number; exp: number }

function create(payload: Payload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${sign(body, secrets()[0])}`
}

function read(token: string | undefined, now: number): Payload | null {
  if (!token) return null
  const [payload, mac] = token.split('.')
  if (!payload || !mac) return null
  const macBuf = Buffer.from(mac)
  const valid = secrets().some((s) => {
    const expected = Buffer.from(sign(payload, s))
    return expected.length === macBuf.length && timingSafeEqual(expected, macBuf)
  })
  if (!valid) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Payload
    return typeof p.exp === 'number' && p.exp > now ? p : null
  } catch {
    return null
  }
}

// `sid` names the session's row (sessions.ts). Sign-in always sets it; only cookies from before the upgrade lack it.
export const createSessionToken = (userId: number, tenantId: number, now = Date.now(), sid?: string): string =>
  create({ typ: 't', uid: userId, tid: tenantId, iat: now, exp: now + SESSION_TTL_SECONDS * 1000, sid })

// A token without `typ` or with another type (for example, a session from before multi-tenant) is not valid.
// `issuedAt` (epoch ms) lets a password change end the sessions opened before it; tokens without `iat` derive it from `exp`.
export function readSessionToken(token: string | undefined, now = Date.now()): { userId: number; tenantId: number; issuedAt: number; sessionId: string | null } | null {
  const p = read(token, now)
  if (!p || p.typ !== 't' || !Number.isInteger(p.uid) || !Number.isInteger(p.tid)) return null
  if (p.sid !== undefined && (typeof p.sid !== 'string' || !p.sid)) return null
  return { userId: p.uid, tenantId: p.tid, issuedAt: typeof p.iat === 'number' ? p.iat : p.exp - SESSION_TTL_SECONDS * 1000, sessionId: p.sid ?? null }
}

export const createPlatformToken = (adminId: number, now = Date.now()): string => create({ typ: 'p', aid: adminId, exp: now + SESSION_TTL_SECONDS * 1000 })

// Platform tokens carry no `iat`: like old restaurant tokens, the issue time derives from `exp`.
export function readPlatformSession(token: string | undefined, now = Date.now()): { adminId: number; issuedAt: number } | null {
  const p = read(token, now)
  return p && p.typ === 'p' && Number.isInteger(p.aid) ? { adminId: p.aid, issuedAt: p.exp - SESSION_TTL_SECONDS * 1000 } : null
}

export const readPlatformToken = (token: string | undefined, now = Date.now()): number | null => readPlatformSession(token, now)?.adminId ?? null

export function parseCookie(header: string | null, name: string): string | undefined {
  return header
    ?.split(';')
    .map((c) => c.trim().split('='))
    .find(([k]) => k === name)?.[1]
}
