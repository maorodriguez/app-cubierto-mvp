import { z } from 'zod'

const secrets = z
  .string()
  .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
  .pipe(z.array(z.string().min(32, 'each secret must have at least 32 characters')).min(1))

const DEV_SECRET = 'dev-only-secret-change-me-0123456789'

// Production-like = anything except an explicit NODE_ENV of development or test (so an unset NODE_ENV, as under `pnpm start`, fails closed).
// Dev defaults (secret, super-admin) and non-Secure cookies are allowed only when this is false.
export const isProductionLike = (env: NodeJS.ProcessEnv = process.env): boolean => env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test'

// Reads process.env on every call (tests modify it); server/plugins/startup.ts invokes it at startup to fail fast.
export function sessionSecrets(raw: NodeJS.ProcessEnv = process.env): string[] {
  if (!raw.SESSION_SECRET && isProductionLike(raw)) throw new Error('SESSION_SECRET is required (at least 32 characters) unless NODE_ENV is development or test')
  const value = raw.SESSION_SECRET || DEV_SECRET
  const parsed = secrets.safeParse(value)
  if (!parsed.success) {
    throw new Error(`Invalid SESSION_SECRET: ${parsed.error.issues.map((i) => i.message).join('; ') || 'missing'}`)
  }
  if (isProductionLike(raw) && parsed.data.includes(DEV_SECRET)) throw new Error('SESSION_SECRET is the public development secret; set a private one unless NODE_ENV is development or test')
  return parsed.data
}

// Sign-in throttling keys on the client IP, so production must say whether a proxy sits in front: guessing wrong either locks every sign-in (proxy address shared as one key) or lets clients forge their key.
export function trustProxy(raw: NodeJS.ProcessEnv = process.env): boolean {
  const v = raw.TRUST_PROXY
  if (isProductionLike(raw) && v !== '0' && v !== '1') {
    throw new Error(`TRUST_PROXY must be 0 or 1 unless NODE_ENV is development or test (got ${v === undefined ? 'unset' : `"${v}"`}): 0 = no proxy, the app is reached directly; 1 = exactly one trusted reverse proxy in front (docs/auth.md)`)
  }
  return v === '1'
}

export const DEFAULT_TIMEZONE = 'America/Bogota'

// Restaurant time zone: decides what "today" is and the local time when seating a walk-in.
export function timezone(raw: NodeJS.ProcessEnv = process.env): string {
  const value = raw.TIMEZONE?.trim() || DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value })
  } catch {
    throw new Error(`Invalid TIMEZONE: "${value}" (use an IANA zone, for example America/Bogota)`)
  }
  return value
}
