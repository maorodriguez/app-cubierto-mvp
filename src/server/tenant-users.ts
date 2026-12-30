import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { fieldErrors } from '../lib/reservations.ts'
import { toMsg, zmsg } from '../i18n/core.ts'
import { hashPassword } from './password.ts'
import { LOGIN_PASSWORD_MAX, tenantThrottle } from './login-throttle.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

// Users of a restaurant: they live in the restaurant's database (users) and their email is indexed on the platform (user_emails).

export type Role = 'host' | 'admin'
export const ROLES: Role[] = ['host', 'admin']
export const PASSWORD_MIN = 8

// The email is stored in lowercase and without surrounding spaces.
export const normalizeEmail = (s: string): string => s.trim().toLowerCase()

// Inserts the user in the restaurant's database (the password is stored with scrypt) and returns their id.
export function insertUser(tenantDb: DatabaseSync, u: { email: string; password: string; role: Role }): number {
  const res = tenantDb.prepare('INSERT INTO users (email, password_hash, role, active) VALUES (?, ?, ?, 1)').run(u.email, hashPassword(u.password), u.role)
  return Number(res.lastInsertRowid)
}

export type UserRow = { id: number; email: string; role: Role; active: boolean } // never includes the password
export type Failure = { ok: false; error: Msg; fields?: Record<string, Msg> }

export const ERR_INVALID_USER = msg('error.user.invalid')
export const ERR_EMAIL_TAKEN = msg('error.email.taken')
export const ERR_NO_USER = msg('error.user.missing')
export const ERR_LAST_ADMIN = msg('error.user.lastAdmin')
export const ERR_EMAIL_DELETED_USER = msg('error.email.deletedUser')
export const ERR_EMAIL_DELETED_TENANT = msg('error.email.deletedTenant')

const toUser = (r: { id: number; email: string; role: Role; active: number }): UserRow => ({ id: r.id, email: r.email, role: r.role, active: r.active === 1 })

// Users that are not deleted (soft delete: see deleteUser).
export function listUsers(tenantDb: DatabaseSync): UserRow[] {
  return (tenantDb.prepare('SELECT id, email, role, active FROM users WHERE deleted_at IS NULL ORDER BY lower(email), id').all() as { id: number; email: string; role: Role; active: number }[]).map(toUser)
}

export type DeletedUserRow = UserRow & { deletedAt: number }

export function listDeletedUsers(tenantDb: DatabaseSync): DeletedUserRow[] {
  const rows = tenantDb.prepare('SELECT id, email, role, active, deleted_at FROM users WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id').all() as { id: number; email: string; role: Role; active: number; deleted_at: number }[]
  return rows.map((r) => ({ ...toUser(r), deletedAt: r.deleted_at }))
}

// A deleted user does not exist for role, status and password changes; only restoring (and deleting again) can reach them.
const getUser = (tenantDb: DatabaseSync, id: number): UserRow | null => {
  const r = Number.isInteger(id) ? (tenantDb.prepare('SELECT id, email, role, active FROM users WHERE id = ? AND deleted_at IS NULL').get(id) as { id: number; email: string; role: Role; active: number } | undefined) : undefined
  return r ? toUser(r) : null
}

const getAnyUser = (tenantDb: DatabaseSync, id: number): (UserRow & { deletedAt: number | null }) | null => {
  const r = Number.isInteger(id) ? (tenantDb.prepare('SELECT id, email, role, active, deleted_at FROM users WHERE id = ?').get(id) as { id: number; email: string; role: Role; active: number; deleted_at: number | null } | undefined) : undefined
  return r ? { ...toUser(r), deletedAt: r.deleted_at } : null
}

// Why does this email collide? A deleted restaurant or a deleted user of this restaurant keep it reserved: say so, so the admin restores instead.
function emailCollision(platform: DatabaseSync, tenantId: number, tenantDb: DatabaseSync, email: string): Msg {
  const owner = platform.prepare('SELECT e.tenant_id AS tenantId, t.deleted_at AS deletedAt FROM user_emails e JOIN tenants t ON t.id = e.tenant_id WHERE e.email = ?').get(email) as { tenantId: number; deletedAt: number | null } | undefined
  if (owner?.deletedAt != null) return ERR_EMAIL_DELETED_TENANT
  if (tenantDb.prepare('SELECT 1 FROM users WHERE lower(trim(email)) = ? AND deleted_at IS NOT NULL').get(email) && (!owner || owner.tenantId === tenantId)) return ERR_EMAIL_DELETED_USER
  return ERR_EMAIL_TAKEN
}

const roleField = z.enum(['host', 'admin'], zmsg('validation.roleChoose'))
export const passwordField = z.string(zmsg('validation.passwordRequired')).min(PASSWORD_MIN, zmsg('validation.passwordMin', { min: PASSWORD_MIN }))
  // Not `.max`, which counts code points: sign-in counts `length`, and a password that can be set must always sign in (login-throttle.ts).
  .refine((s) => s.length <= LOGIN_PASSWORD_MAX, zmsg('validation.passwordMax', { max: LOGIN_PASSWORD_MAX }))
const createSchema = z.object({
  email: z.string(zmsg('validation.emailRequired')).transform(normalizeEmail).pipe(z.email(zmsg('validation.emailValid'))),
  password: passwordField,
  role: roleField,
})

// Creates a user: reserves the email on the platform (unique across all restaurants), inserts it in the restaurant's database
// and, if that fails, releases the email. There is no transaction across the two files: the order is what keeps it consistent.
export function createUser(platform: DatabaseSync, tenantId: number, tenantDb: DatabaseSync, input: unknown): { ok: true; user: UserRow } | Failure {
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_USER, fields: fieldErrors(parsed.error) }
  const { email, password, role } = parsed.data
  try {
    platform.prepare('INSERT INTO user_emails (email, tenant_id) VALUES (?, ?)').run(email, tenantId)
  } catch (err) {
    if (/UNIQUE|PRIMARY/i.test((err as Error).message)) return { ok: false, error: ERR_INVALID_USER, fields: { email: emailCollision(platform, tenantId, tenantDb, email) } }
    throw err
  }
  try {
    const id = insertUser(tenantDb, { email, password, role })
    return { ok: true, user: getUser(tenantDb, id)! }
  } catch (err) {
    platform.prepare('DELETE FROM user_emails WHERE email = ?').run(email)
    if (/UNIQUE/i.test((err as Error).message)) return { ok: false, error: ERR_INVALID_USER, fields: { email: emailCollision(platform, tenantId, tenantDb, email) } }
    throw err
  }
}

// Would any active administrator remain if `id` stopped being one?
const otherActiveAdmin = (tenantDb: DatabaseSync, id: number): boolean =>
  (tenantDb.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND deleted_at IS NULL AND id <> ?").get(id) as { n: number }).n > 0

export function setUserRole(tenantDb: DatabaseSync, id: number, role: unknown): { ok: true; user: UserRow } | Failure {
  const r = roleField.safeParse(role)
  if (!r.success) return { ok: false, error: ERR_INVALID_USER, fields: { role: toMsg(r.error.issues[0].message) } }
  const u = getUser(tenantDb, id)
  if (!u) return { ok: false, error: ERR_NO_USER }
  if (u.role === 'admin' && u.active && r.data === 'host' && !otherActiveAdmin(tenantDb, id)) return { ok: false, error: ERR_LAST_ADMIN }
  tenantDb.prepare('UPDATE users SET role = ? WHERE id = ?').run(r.data, id)
  return { ok: true, user: getUser(tenantDb, id)! }
}

// Deactivating does not delete: their bookings and records stay attributed to them. It ends every session they had (also after reactivating).
export function setUserActive(tenantDb: DatabaseSync, id: number, active: boolean, now = Date.now()): { ok: true; user: UserRow } | Failure {
  const u = getUser(tenantDb, id)
  if (!u) return { ok: false, error: ERR_NO_USER }
  if (!active && u.role === 'admin' && u.active && !otherActiveAdmin(tenantDb, id)) return { ok: false, error: ERR_LAST_ADMIN }
  if (active) tenantDb.prepare('UPDATE users SET active = 1 WHERE id = ?').run(id)
  else tenantDb.prepare('UPDATE users SET active = 0, sessions_valid_after = ? WHERE id = ?').run(now, id)
  return { ok: true, user: getUser(tenantDb, id)! }
}

// `unlock` false: the caller is inside a transaction and clears the sign-in lock once it has committed.
export function resetPassword(tenantDb: DatabaseSync, id: number, password: unknown, now = Date.now(), unlock = true): { ok: true } | Failure {
  const p = passwordField.safeParse(password)
  if (!p.success) return { ok: false, error: ERR_INVALID_USER, fields: { password: toMsg(p.error.issues[0].message) } }
  const user = getUser(tenantDb, id)
  if (!user) return { ok: false, error: ERR_NO_USER }
  // A new password ends every session the user had open.
  tenantDb.prepare('UPDATE users SET password_hash = ?, sessions_valid_after = ? WHERE id = ?').run(hashPassword(p.data), now, id)
  if (unlock) tenantThrottle.unlock(user.email) // a reset is the way out of a sign-in lock (docs/auth.md)
  return { ok: true }
}

// Soft delete (borrado lógico): the row stays, so bookings and records remain attributed to the user and their email stays reserved
// (users.email and the platform index are untouched). The user cannot sign in, and every session they had ends (also after a restore).
// Deleting an already deleted user is a no-op.
export function deleteUser(tenantDb: DatabaseSync, id: number, now = Date.now()): { ok: true; user: UserRow } | Failure {
  const u = getAnyUser(tenantDb, id)
  if (!u) return { ok: false, error: ERR_NO_USER }
  if (u.deletedAt === null) {
    if (u.role === 'admin' && u.active && !otherActiveAdmin(tenantDb, id)) return { ok: false, error: ERR_LAST_ADMIN }
    tenantDb.prepare('UPDATE users SET deleted_at = ?, sessions_valid_after = ? WHERE id = ?').run(now, now, id)
  }
  return { ok: true, user: getAnyUser(tenantDb, id)! }
}

// The user returns with the role and active flag they had. Restoring a user that is not deleted is a no-op.
export function restoreUser(tenantDb: DatabaseSync, id: number): { ok: true; user: UserRow; restored: boolean } | Failure {
  const u = getAnyUser(tenantDb, id)
  if (!u) return { ok: false, error: ERR_NO_USER }
  const restored = u.deletedAt !== null
  if (restored) tenantDb.prepare('UPDATE users SET deleted_at = NULL WHERE id = ?').run(id)
  return { ok: true, user: getAnyUser(tenantDb, id)!, restored }
}
