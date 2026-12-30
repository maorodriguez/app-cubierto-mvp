import type { DatabaseSync } from 'node:sqlite'
import { loginPlatform } from './auth.ts'
import { ERR_UNAVAILABLE, platformContext } from './context.ts'
import { createDemoData } from './demo-data.ts'
import { useUpResetLinks } from './password-reset.ts'
import { createPlatformToken } from './session.ts'
import { createTenant, deleteTenant, getTenant, listDeletedTenants, listTenants, restoreTenant, setTenantStatus, tenantsConfig, updateTenant, withTenantDatabase, type Tenant, type TenantStatus, type TenantsConfig } from './tenants.ts'
import { createUser, deleteUser, listDeletedUsers, listUsers, resetPassword, restoreUser, setUserActive, setUserRole, type Failure } from './tenant-users.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

// Platform operations. Each one first requires a valid super-administrator session (platformContext throws
// "No autenticado" if there is none) and only then touches data. api and tests call them with the platform database and the token.

export const ERR_NO_TENANT = msg('error.tenant.missing')

export function platformLoginOp(platform: DatabaseSync, input: { email: string; password: string }, now = Date.now()): { ok: true; token: string } | { ok: false; error: Msg } {
  const res = loginPlatform(platform, input)
  return res.ok ? { ok: true, token: createPlatformToken(res.adminId, now) } : res
}

export function tenantsListOp(platform: DatabaseSync, token: string | undefined, cfg: TenantsConfig = tenantsConfig()) {
  platformContext(platform, token)
  return { tenants: listTenants(platform), deleted: listDeletedTenants(platform), defaultTimezone: cfg.defaultTimezone }
}

export function tenantCreateOp(platform: DatabaseSync, token: string | undefined, input: unknown, cfg: TenantsConfig = tenantsConfig(), now = Date.now()) {
  platformContext(platform, token)
  return createTenant(platform, input, cfg, now)
}

// Demonstration data: confirmed, and only while the platform never had a restaurant (see demo-data.ts).
export function demoDataCreateOp(platform: DatabaseSync, token: string | undefined, input: unknown, cfg: TenantsConfig = tenantsConfig(), now = Date.now()) {
  platformContext(platform, token)
  return createDemoData(platform, input, cfg, now)
}

export function tenantUpdateOp(platform: DatabaseSync, token: string | undefined, id: number, input: unknown, now = Date.now()) {
  platformContext(platform, token)
  return updateTenant(platform, id, input, now)
}

export function tenantStatusOp(platform: DatabaseSync, token: string | undefined, id: number, status: TenantStatus, now = Date.now()) {
  platformContext(platform, token)
  return setTenantStatus(platform, id, status, now)
}

// Soft delete / restore (see tenants.ts); the admin who deletes is recorded.
export function tenantDeleteOp(platform: DatabaseSync, token: string | undefined, id: number, input: unknown, now = Date.now()) {
  const c = platformContext(platform, token)
  return deleteTenant(platform, id, c.adminId, input, now)
}

export function tenantRestoreOp(platform: DatabaseSync, token: string | undefined, id: number, now = Date.now()) {
  platformContext(platform, token)
  return restoreTenant(platform, id, now)
}

// A restaurant with its users, and its deleted users (never with passwords). A deleted restaurant is not found (null).
export function tenantDetailOp(platform: DatabaseSync, token: string | undefined, id: number) {
  const res = withTenantDb(platform, token, id, (db, tenant) => ({ tenant, users: listUsers(db), deletedUsers: listDeletedUsers(db) }))
  return 'error' in res && res.error === ERR_NO_TENANT ? null : res
}

// A deleted restaurant's database is never opened here; one that does not open (missing file included) is logged and answers "unavailable".
function withTenantDb<T>(platform: DatabaseSync, token: string | undefined, tenantId: number, run: (db: DatabaseSync, tenant: Tenant) => T): T | Failure {
  platformContext(platform, token)
  const tenant = getTenant(platform, tenantId)
  if (!tenant || tenant.deletedAt !== null) return { ok: false, error: ERR_NO_TENANT }
  const db = withTenantDatabase(tenant, (open) => open)
  return db ? run(db, tenant) : { ok: false, error: ERR_UNAVAILABLE }
}

export const userCreateOp = (platform: DatabaseSync, token: string | undefined, tenantId: number, input: unknown) => withTenantDb(platform, token, tenantId, (db) => createUser(platform, tenantId, db, input))
export const userRoleOp = (platform: DatabaseSync, token: string | undefined, tenantId: number, userId: number, role: unknown) => withTenantDb(platform, token, tenantId, (db) => setUserRole(db, userId, role))
// Deleting a user also uses up their pending recovery links (they live in the platform database), so a restore does not revive them.
export function userDeleteOp(platform: DatabaseSync, token: string | undefined, tenantId: number, userId: number, now = Date.now()) {
  const res = withTenantDb(platform, token, tenantId, (db) => deleteUser(db, userId, now))
  if (res.ok) useUpResetLinks(platform, tenantId, userId, now)
  return res
}
// Restoring also uses up the user's pending links, so none issued before the deletion works again whatever the order the delete wrote in.
export function userRestoreOp(platform: DatabaseSync, token: string | undefined, tenantId: number, userId: number, now = Date.now()) {
  const res = withTenantDb(platform, token, tenantId, (db) => restoreUser(db, userId))
  if (res.ok && res.restored) useUpResetLinks(platform, tenantId, userId, now) // restoring a live user changes nothing
  return res
}
export const userActiveOp = (platform: DatabaseSync, token: string | undefined, tenantId: number, userId: number, active: boolean) => withTenantDb(platform, token, tenantId, (db) => setUserActive(db, userId, active))
// A new password also uses up the user's pending recovery links (they live in the platform database), so an email sent earlier cannot override it.
export function userPasswordOp(platform: DatabaseSync, token: string | undefined, tenantId: number, userId: number, password: unknown, now = Date.now()) {
  const res = withTenantDb(platform, token, tenantId, (db) => resetPassword(db, userId, password, now))
  if (res.ok) useUpResetLinks(platform, tenantId, userId, now)
  return res
}
