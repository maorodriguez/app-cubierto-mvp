import type { DatabaseSync } from 'node:sqlite'
import { hashPassword, verifyPassword } from './password.ts'
import { getTenant, withTenantDatabase } from './tenants.ts'
import { ERR_UNAVAILABLE } from './context.ts'
import { normalizeEmail } from './tenant-users.ts'
import { TenantStatus } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export const ERR_CREDENTIALS = msg('error.auth.credentials')
export const ERR_SUSPENDED = msg('error.auth.suspended')

export type TenantLogin = { ok: true; userId: number; tenantId: number } | { ok: false; error: Msg }
export type PlatformLogin = { ok: true; adminId: number } | { ok: false; error: Msg }

// Filler password: an unknown email also pays the scrypt cost, so response time does not reveal whether it exists.
let dummy: string | undefined
const dummyHash = () => (dummy ??= hashPassword('relleno-sin-uso'))

// Resolves the restaurant by email (unique on the platform) and verifies the password in that restaurant's database.
// Unknown email, wrong password, deactivated or deleted user and deleted restaurant respond the same; "Restaurante suspendido" only if the credentials are correct.
export function loginTenant(platform: DatabaseSync, input: { email: string; password: string }, verify: typeof verifyPassword = verifyPassword): TenantLogin {
  const email = normalizeEmail(input.email)
  const idx = platform.prepare('SELECT tenant_id FROM user_emails WHERE email = ?').get(email) as { tenant_id: number } | undefined
  const found = idx ? getTenant(platform, idx.tenant_id) : null
  const tenant = found && found.deletedAt === null ? found : null // a deleted restaurant answers like an unknown email: its database is not opened
  let unavailable = false
  let user: { id: number; password_hash: string; active: number; deleted_at: number | null } | undefined
  if (tenant) {
    const read = withTenantDatabase(tenant, (db) => db.prepare('SELECT id, password_hash, active, deleted_at FROM users WHERE lower(trim(email)) = ?').get(email) as typeof user)
    // null is not "wrong credentials". Known signal: it answers before the password is checked, so it tells anyone who knows an email that its restaurant is down (docs/auth.md)
    if (read === null) unavailable = true
    else user = read
  }
  const passwordOk = verify(input.password, user?.password_hash ?? dummyHash()) && !!user
  if (unavailable) return { ok: false, error: ERR_UNAVAILABLE }
  if (!tenant || !user || !passwordOk || user.deleted_at !== null) return { ok: false, error: ERR_CREDENTIALS }
  if (tenant.status !== TenantStatus.active) return { ok: false, error: ERR_SUSPENDED }
  if (user.active !== 1) return { ok: false, error: ERR_CREDENTIALS }
  return { ok: true, userId: user.id, tenantId: tenant.id }
}

export function loginPlatform(platform: DatabaseSync, input: { email: string; password: string }, verify: typeof verifyPassword = verifyPassword): PlatformLogin {
  const admin = platform.prepare('SELECT id, password_hash FROM platform_admins WHERE email = ?').get(normalizeEmail(input.email)) as { id: number; password_hash: string } | undefined
  const ok = verify(input.password, admin?.password_hash ?? dummyHash()) && !!admin
  return ok && admin ? { ok: true, adminId: admin.id } : { ok: false, error: ERR_CREDENTIALS }
}
