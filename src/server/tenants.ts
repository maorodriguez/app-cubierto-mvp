import type { DatabaseSync } from 'node:sqlite'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { fieldErrors } from '../lib/reservations.ts'
import { msg, zmsg, type Msg } from '../i18n/core.ts'
import { timezone } from './env.ts'
import { loadMigrations, openDatabase } from './migrate.ts'
import { insertUser, normalizeEmail, passwordField } from './tenant-users.ts'
import { LOGIN_EMAIL_MAX } from './login-throttle.ts'
import { TenantStatus } from '../lib/stored-values.ts'
import { logFailure } from './server-failure.ts'

// Restaurants (tenants): each has its own database; the platform only stores the record.

export type { TenantStatus }
export type Tenant = { id: number; slug: string; name: string; timezone: string; status: TenantStatus; dbPath: string; createdAt: number; updatedAt: number; suspendedAt: number | null; deletedAt: number | null; deletedBy: number | null; sessionsValidAfter: number }
export type TenantSummary = Tenant & { activeUsers: number | null }
export type Failure = { ok: false; error: Msg; fields?: Record<string, Msg> }

export type TenantsConfig = { tenantsDir: string; defaultTimezone: string }

export const ERR_INVALID_TENANT = msg('error.tenant.invalid')
export const ERR_NO_TENANT = msg('error.tenant.missing')
export const ERR_EMAIL_TAKEN = msg('error.email.taken')
export const ERR_SLUG_TAKEN = msg('error.slug.taken')
export const ERR_SLUG_DELETED = msg('error.slug.deletedTenant')
export const ERR_EMAIL_DELETED_TENANT = msg('error.email.deletedTenant')
export const ERR_CONFIRM_NAME = msg('error.tenant.confirmName')
export const ERR_DB_MISSING = msg('error.tenant.dbMissing')
export const ERR_DB_UNOPENABLE = msg('error.tenant.dbUnopenable')

// Database of the first restaurant, the one of a single-restaurant install.
export const databasePath = (env: NodeJS.ProcessEnv): string => env.DATABASE_PATH ?? './data/app.db'

// Folder of the new restaurants' databases: TENANTS_DIR or, by default, `tenants/` next to the existing database.
export function tenantsConfig(env: NodeJS.ProcessEnv = process.env): TenantsConfig {
  return { tenantsDir: env.TENANTS_DIR?.trim() || join(dirname(databasePath(env)), 'tenants'), defaultTimezone: timezone(env) }
}

// --- Open databases (one per restaurant, opened only once; they survive dev HMR) ---

const g = globalThis as unknown as { __tenantDbs?: Map<string, DatabaseSync> }
const open = () => (g.__tenantDbs ??= new Map())

// Only creating a restaurant may create its file: for anyone else a missing one (moved, deleted, bad mount) is a failure, never a new empty database.
// Checked before the cache, so a file removed under an open connection is not served (nor written to) either.
export function openTenantDb(path: string, { create = false } = {}): DatabaseSync {
  if (!create && !existsSync(path)) {
    closeTenantDb(path) // a file put back later is opened afresh
    throw new Error(`Missing database file: ${path}`)
  }
  const cache = open()
  let db = cache.get(path)
  if (!db) cache.set(path, (db = openDatabase(path, loadMigrations('tenant'), { create })))
  return db
}

export function closeTenantDb(path: string): void {
  const db = open().get(path)
  if (db) {
    try {
      db.close()
    } catch {
      /* already closed */
    }
    open().delete(path)
  }
}

// `use` on the restaurant's open database; null, after one log line, when that fails.
export function withTenantDatabase<T>(t: { slug: string; dbPath: string }, use: (db: DatabaseSync) => T): T | null {
  try {
    return use(openTenantDb(t.dbPath))
  } catch (err) {
    logFailure(`[db] could not open the database of restaurant ${t.slug}: ${(err as Error).message}`)
    return null
  }
}

// --- Lectura ---

type Row = { id: number; slug: string; name: string; timezone: string; status: TenantStatus; db_path: string; created_at: number; updated_at: number; suspended_at: number | null; deleted_at: number | null; deleted_by: number | null; sessions_valid_after: number }
const toTenant = (r: Row): Tenant => ({ id: r.id, slug: r.slug, name: r.name, timezone: r.timezone, status: r.status, dbPath: r.db_path, createdAt: r.created_at, updatedAt: r.updated_at, suspendedAt: r.suspended_at, deletedAt: r.deleted_at, deletedBy: r.deleted_by, sessionsValidAfter: r.sessions_valid_after })
const COLUMNS = 'id, slug, name, timezone, status, db_path, created_at, updated_at, suspended_at, deleted_at, deleted_by, sessions_valid_after'

export function getTenant(platform: DatabaseSync, id: number): Tenant | null {
  const r = Number.isInteger(id) ? (platform.prepare(`SELECT ${COLUMNS} FROM tenants WHERE id = ?`).get(id) as Row | undefined) : undefined
  return r ? toTenant(r) : null
}

// Restaurants that are not deleted, with the number of active users of each (null if its database cannot be opened).
export function listTenants(platform: DatabaseSync): TenantSummary[] {
  const rows = platform.prepare(`SELECT ${COLUMNS} FROM tenants WHERE deleted_at IS NULL ORDER BY lower(name), id`).all() as Row[]
  return rows.map((r) => {
    const t = toTenant(r)
    try {
      const n = (openTenantDb(t.dbPath).prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1 AND deleted_at IS NULL').get() as { n: number }).n
      return { ...t, activeUsers: n }
    } catch (err) {
      logFailure(`[db] could not count the users of restaurant ${t.slug}: ${(err as Error).message}`)
      return { ...t, activeUsers: null }
    }
  })
}

// Deleted restaurants, newest deletion first. No database is opened (the file stays untouched), so there is no user count.
export function listDeletedTenants(platform: DatabaseSync): TenantSummary[] {
  const rows = platform.prepare(`SELECT ${COLUMNS} FROM tenants WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id`).all() as Row[]
  return rows.map((r) => ({ ...toTenant(r), activeUsers: null }))
}

// --- Esquemas ---

const validTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

// 'Casa Ensayó' → 'casa-ensayo'
export const slugify = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')

const SLUG = /^[a-z0-9-]{3,40}$/
const nameField = z.string(zmsg('validation.nameRequired')).trim().min(1, zmsg('validation.nameRequired')).max(80, zmsg('validation.maxChars', { max: 80 }))
const timezoneField = z.string().trim().refine(validTimezone, zmsg('validation.timezone'))

const createSchema = z.object({
  name: nameField,
  slug: z.string().trim().optional(),
  timezone: z.string().trim().optional(),
  adminEmail: z.string(zmsg('validation.emailRequired')).transform(normalizeEmail).pipe(z.email(zmsg('validation.emailValid')).max(LOGIN_EMAIL_MAX, zmsg('validation.maxChars', { max: LOGIN_EMAIL_MAX }))),
  adminPassword: passwordField,
})

const updateSchema = z.object({ name: nameField, timezone: timezoneField })

// A deleted restaurant does not exist for editing or suspending; only restoring (and deleting again) can reach it.
const isLive = (platform: DatabaseSync, id: number): boolean => getTenant(platform, id)?.deletedAt === null

const NEW_TENANT_LEAD_MINUTES = 60

// --- Escritura ---

// Atomic creation: record, first administrator's email, migrated database (with the initial floor plan), the administrator and
// whatever `seed` puts in it. If anything fails, neither the row, nor the reserved email, nor the file remains.
export function createTenant(platform: DatabaseSync, input: unknown, cfg: TenantsConfig, now = Date.now(), seed?: (db: DatabaseSync, adminId: number, timezone: string) => void): { ok: true; tenant: Tenant } | Failure {
  // Only a body that is not an object is refused here; the name's length is limited below, on the raw value, whatever the body's shape.
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: ERR_INVALID_TENANT, fields: {} }
  const parsed = createSchema.safeParse(input)
  // All errors come out at once: the schema ones and those that depend on other data (duplicate identifier, zone and email).
  const raw = input as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const fields: Record<string, Msg> = parsed.success ? {} : fieldErrors(parsed.error)
  const slugIn = str(raw.slug)
  // Only a name the schema accepts gives an identifier: normalizing a very long run of accents blocks the server.
  const name = nameField.safeParse(raw.name).data ?? ''
  const slug = slugIn || slugify(name)
  if (!fields.slug && (slugIn || name) && !SLUG.test(slug)) fields.slug = msg('error.slug.format')
  const tz = str(raw.timezone) || cfg.defaultTimezone
  if (!validTimezone(tz)) fields.timezone = msg('validation.timezone')
  if (!fields.slug && slug) {
    const owner = platform.prepare('SELECT deleted_at AS deletedAt FROM tenants WHERE slug = ?').get(slug) as { deletedAt: number | null } | undefined
    if (owner) fields.slug = owner.deletedAt === null ? ERR_SLUG_TAKEN : ERR_SLUG_DELETED
  }
  const email = normalizeEmail(str(raw.adminEmail))
  if (!fields.adminEmail && email) {
    const owner = platform.prepare('SELECT t.deleted_at AS deletedAt FROM user_emails e JOIN tenants t ON t.id = e.tenant_id WHERE e.email = ?').get(email) as { deletedAt: number | null } | undefined
    if (owner) fields.adminEmail = owner.deletedAt === null ? ERR_EMAIL_TAKEN : ERR_EMAIL_DELETED_TENANT
  }
  if (Object.keys(fields).length > 0 || !parsed.success) return { ok: false, error: ERR_INVALID_TENANT, fields }
  const v = parsed.data

  const dbPath = join(cfg.tenantsDir, `${slug}.db`)
  if (existsSync(dbPath)) return { ok: false, error: ERR_INVALID_TENANT, fields: { slug: ERR_SLUG_TAKEN } }
  let id = 0
  let ownsFile = false
  // The record is committed last: a process that dies midway registers no restaurant (at worst its file is left, and refused above).
  platform.exec('BEGIN')
  try {
    id = Number(platform.prepare('INSERT INTO tenants (slug, name, timezone, status, db_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(slug, v.name, tz, TenantStatus.active, dbPath, now, now).lastInsertRowid)
    platform.prepare('INSERT INTO user_emails (email, tenant_id) VALUES (?, ?)').run(v.adminEmail, id)
    ownsFile = true
    const db = openTenantDb(dbPath, { create: true })
    const adminId = insertUser(db, { email: v.adminEmail, password: v.adminPassword, role: 'admin' })
    // Only new restaurants start with a minimum lead time: a global default would also change the existing ones that never saved it.
    db.prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('anticipation_minutes', ?, ?, ?)").run(NEW_TENANT_LEAD_MINUTES, now, adminId)
    seed?.(db, adminId, tz)
    platform.exec('COMMIT')
  } catch (err) {
    if (platform.isTransaction) platform.exec('ROLLBACK') // SQLite may have rolled back by itself (full disk)
    if (ownsFile) {
      closeTenantDb(dbPath)
      for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) rmSync(f, { force: true })
    }
    throw err
  }
  return { ok: true, tenant: getTenant(platform, id)! }
}

// Name and time zone; the identifier does not change.
export function updateTenant(platform: DatabaseSync, id: number, input: unknown, now = Date.now()): { ok: true; tenant: Tenant } | Failure {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_TENANT, fields: fieldErrors(parsed.error) }
  if (!isLive(platform, id)) return { ok: false, error: ERR_NO_TENANT }
  platform.prepare('UPDATE tenants SET name = ?, timezone = ?, updated_at = ? WHERE id = ?').run(parsed.data.name, parsed.data.timezone, now, id)
  return { ok: true, tenant: getTenant(platform, id)! }
}

// Suspending keeps all data; reactivating returns it as it was.
export function setTenantStatus(platform: DatabaseSync, id: number, status: TenantStatus, now = Date.now()): { ok: true; tenant: Tenant } | Failure {
  if (!isLive(platform, id)) return { ok: false, error: ERR_NO_TENANT }
  if (status !== TenantStatus.active && status !== TenantStatus.suspended) return { ok: false, error: ERR_INVALID_TENANT }
  platform.prepare('UPDATE tenants SET status = ?, updated_at = ?, suspended_at = ? WHERE id = ?').run(status, now, status === TenantStatus.suspended ? now : null, id)
  return { ok: true, tenant: getTenant(platform, id)! }
}

// Soft delete (borrado lógico): nothing is removed. The restaurant disappears from the list and nobody can sign in, its database file
// is left untouched (and closed here, so it is not opened again until a restore), and its slug and users' emails stay reserved.
// `confirmName` must be the restaurant's exact name (Unicode-normalized, so an accent typed decomposed still matches). Sessions and recovery links end now and stay dead after a restore. Deleting an already deleted restaurant is a no-op (the first date stays).
export function deleteTenant(platform: DatabaseSync, id: number, adminId: number, input: unknown, now = Date.now()): { ok: true; tenant: Tenant } | Failure {
  const t = getTenant(platform, id)
  if (!t) return { ok: false, error: ERR_NO_TENANT }
  if (t.deletedAt !== null) return { ok: true, tenant: t }
  const confirm = input && typeof input === 'object' ? (input as Record<string, unknown>).confirmName : undefined
  // Length first, as normalizing a very long run of accents blocks the server. No spelling of the name has more code points than its
  // decomposed form, and a code point is at most two units.
  const typed = typeof confirm === 'string' ? confirm.trim() : ''
  if (typed.length > 2 * t.name.normalize('NFD').length || typed.normalize('NFC') !== t.name.normalize('NFC')) return { ok: false, error: ERR_INVALID_TENANT, fields: { confirmName: ERR_CONFIRM_NAME } }
  // One transaction: a crash between the two writes cannot leave a deleted restaurant with live recovery links.
  platform.exec('BEGIN')
  try {
    platform.prepare('UPDATE tenants SET deleted_at = ?, deleted_by = ?, updated_at = ?, sessions_valid_after = ? WHERE id = ?').run(now, adminId, now, now, id)
    platform.prepare('UPDATE password_resets SET used_at = ? WHERE tenant_id = ? AND used_at IS NULL').run(now, id)
    platform.exec('COMMIT')
  } catch (err) {
    platform.exec('ROLLBACK')
    throw err
  }
  closeTenantDb(t.dbPath)
  return { ok: true, tenant: getTenant(platform, id)! }
}

// Clears the mark and keeps the status the restaurant had. Restoring a restaurant that is not deleted is a no-op.
export function restoreTenant(platform: DatabaseSync, id: number, now = Date.now()): { ok: true; tenant: Tenant } | Failure {
  const t = getTenant(platform, id)
  if (!t) return { ok: false, error: ERR_NO_TENANT }
  if (t.deletedAt === null) return { ok: true, tenant: t }
  if (!existsSync(t.dbPath)) return { ok: false, error: ERR_DB_MISSING } // the next startup would fail on a missing file
  // The next startup opens (and migrates) every live database and throws if one cannot be opened, which would take every restaurant down:
  // so it must open now, by the normal path, or it stays deleted.
  try {
    openTenantDb(t.dbPath)
  } catch (err) {
    logFailure(`[db] could not open the database of deleted restaurant "${t.slug}" to restore it: ${(err as Error).message}`) // the operator needs the reason
    closeTenantDb(t.dbPath)
    return { ok: false, error: ERR_DB_UNOPENABLE }
  }
  platform.exec('BEGIN')
  try {
    platform.prepare('UPDATE tenants SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?').run(now, id)
    // Links issued before the deletion stay dead whatever the order in which the delete wrote.
    platform.prepare('UPDATE password_resets SET used_at = ? WHERE tenant_id = ? AND used_at IS NULL').run(now, id)
    platform.exec('COMMIT')
  } catch (err) {
    platform.exec('ROLLBACK')
    closeTenantDb(t.dbPath) // it stays deleted: its connection must not stay open and cached
    throw err
  }
  return { ok: true, tenant: getTenant(platform, id)! }
}
