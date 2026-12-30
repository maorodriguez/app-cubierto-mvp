import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { hashPassword, verifyPassword } from './password.ts'
import { databasePath, openTenantDb, slugify } from './tenants.ts'
import { PASSWORD_MIN, normalizeEmail } from './tenant-users.ts'
import { LOGIN_PASSWORD_MAX } from './login-throttle.ts'
import { isProductionLike, timezone } from './env.ts'
import { TenantStatus } from '../lib/stored-values.ts'
import { logFailure } from './server-failure.ts'

// Platform startup: initial super-administrator, import of a single-restaurant database and migrations.
// It is idempotent: restarting the server repeats nothing.

export const DEV_ADMIN = { email: 'platform@example.com', password: 'platform1234' }

export type BootResult = { adminCreated: boolean; imported: { tenantId: number; slug: string; users: number } | null; migrated: number; reconciled: number }

const ADMIN_VARS = 'PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD'

// Production-like: the configured credentials (null when none are set); they must be valid and never the public DEV_ADMIN pair.
function configuredAdmin(env: NodeJS.ProcessEnv): { email: string; password: string } | null {
  if ((env.PLATFORM_ADMIN_PASSWORD ?? '').length > LOGIN_PASSWORD_MAX) throw new Error(`PLATFORM_ADMIN_PASSWORD must be at most ${LOGIN_PASSWORD_MAX} characters, or the super-admin could not sign in`)
  const email = normalizeEmail(env.PLATFORM_ADMIN_EMAIL ?? '')
  const password = env.PLATFORM_ADMIN_PASSWORD ?? ''
  if (!email && !password) return null
  if (!email || password.length < PASSWORD_MIN) throw new Error(`${ADMIN_VARS} must both be set (password of at least ${PASSWORD_MIN} characters)`)
  if (password === DEV_ADMIN.password) throw new Error(`PLATFORM_ADMIN_PASSWORD is the public default password; set a private one`)
  return { email, password }
}

function superAdminCredentials(env: NodeJS.ProcessEnv): { email: string; password: string } {
  if ((env.PLATFORM_ADMIN_PASSWORD ?? '').length > LOGIN_PASSWORD_MAX) throw new Error(`PLATFORM_ADMIN_PASSWORD must be at most ${LOGIN_PASSWORD_MAX} characters, or the super-admin could not sign in`)
  if (isProductionLike(env)) {
    const c = configuredAdmin(env)
    if (!c) throw new Error(`${ADMIN_VARS} are required (password of at least ${PASSWORD_MIN} characters) to create the super-admin unless NODE_ENV is development or test`)
    return c
  }
  return { email: normalizeEmail(env.PLATFORM_ADMIN_EMAIL ?? '') || DEV_ADMIN.email, password: env.PLATFORM_ADMIN_PASSWORD || DEV_ADMIN.password }
}

export function bootPlatform(platform: DatabaseSync, env: NodeJS.ProcessEnv = process.env, now = Date.now()): BootResult {
  const result: BootResult = { adminCreated: false, imported: null, migrated: 0, reconciled: 0 }

  // 0. Production-like: no super-admin may keep the public default password (left by an earlier dev/test or unset-NODE_ENV start).
  // With PLATFORM_ADMIN_* set the leftover is rotated to them; without, boot refuses. Rows keep their id (tenants.deleted_by points at them), so sessions_valid_after ends the sessions signed in with the old password.
  if (isProductionLike(env)) {
    const leftovers = (platform.prepare('SELECT id, email, password_hash FROM platform_admins').all() as { id: number; email: string; password_hash: string }[]).filter((a) => verifyPassword(DEV_ADMIN.password, a.password_hash))
    if (leftovers.length > 0) {
      const c = configuredAdmin(env)
      if (!c) throw new Error(`The super-admin ${leftovers.map((a) => a.email).join(', ')} still has the public default password; set ${ADMIN_VARS} to replace it, or change its password, before starting unless NODE_ENV is development or test`)
      const taken = platform.prepare('SELECT 1 FROM platform_admins WHERE email = ?').get(c.email) && !leftovers.some((a) => a.email === c.email)
      const keep = taken ? undefined : (leftovers.find((a) => a.email === c.email) ?? leftovers[0])
      for (const a of leftovers) {
        // The others (and all, when the configured email already belongs to a safe admin) get an unusable random password.
        if (a === keep) platform.prepare('UPDATE platform_admins SET email = ?, password_hash = ?, sessions_valid_after = ? WHERE id = ?').run(c.email, hashPassword(c.password), now, a.id)
        else platform.prepare('UPDATE platform_admins SET password_hash = ?, sessions_valid_after = ? WHERE id = ?').run(hashPassword(randomBytes(32).toString('hex')), now, a.id)
      }
    }
  }

  // 1. Initial super-administrator (only if there is none).
  if ((platform.prepare('SELECT COUNT(*) AS n FROM platform_admins').get() as { n: number }).n === 0) {
    const { email, password } = superAdminCredentials(env)
    platform.prepare('INSERT INTO platform_admins (email, password_hash, created_at) VALUES (?, ?, ?)').run(email, hashPassword(password), now)
    result.adminCreated = true
  }

  // 2. Existing single-restaurant database → first restaurant, without copying it or modifying its data (except migrating it).
  const legacy = databasePath(env)
  if ((platform.prepare('SELECT COUNT(*) AS n FROM tenants').get() as { n: number }).n === 0 && existsSync(legacy)) {
    const path = resolve(legacy)
    const db = openTenantDb(path)
    const name = env.DEFAULT_TENANT_NAME?.trim() || 'Restaurante'
    const slug = (() => {
      const s = slugify(name)
      return s.length >= 3 ? s : 'restaurant'
    })()
    const id = Number(
      platform.prepare('INSERT INTO tenants (slug, name, timezone, status, db_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(slug, name.slice(0, 80), timezone(env), TenantStatus.active, path, now, now).lastInsertRowid,
    )
    let users = 0
    for (const u of db.prepare('SELECT email FROM users').all() as { email: string }[]) {
      const email = normalizeEmail(u.email)
      if (!email) continue
      users += platform.prepare('INSERT OR IGNORE INTO user_emails (email, tenant_id) VALUES (?, ?)').run(email, id).changes ? 1 : 0
    }
    result.imported = { tenantId: id, slug, users }
  }

  // 3. All restaurant databases end up migrated before accepting traffic; a missing database is an error, not a new empty one.
  // Deleted restaurants are skipped: their files stay untouched (not even opened) until a restore.
  const tenants = platform.prepare('SELECT id, slug, db_path FROM tenants WHERE deleted_at IS NULL ORDER BY id').all() as { id: number; slug: string; db_path: string }[]
  // A restaurant whose database fails to open (corrupt file, failing migration) is logged and skipped: the others still start, its file and index entries stay untouched, its staff get "unavailable" (context.ts).
  const failed = new Set<number>()
  for (const t of tenants) {
    if (!existsSync(t.db_path)) throw new Error(`Missing database of restaurant "${t.slug}": ${t.db_path}`)
    try {
      openTenantDb(t.db_path)
      result.migrated++
    } catch (err) {
      failed.add(t.id)
      logFailure(`[boot] restaurant "${t.slug}" is unavailable, its database could not be opened or migrated: ${(err as Error).message}`)
    }
  }

  const deleted = new Set((platform.prepare('SELECT id FROM tenants WHERE deleted_at IS NOT NULL').all() as { id: number }[]).map((r) => r.id))
  // 4. Reconcile the email index: entries whose user does not exist in their restaurant's database are removed.
  for (const e of platform.prepare('SELECT email, tenant_id FROM user_emails').all() as { email: string; tenant_id: number }[]) {
    if (deleted.has(e.tenant_id) || failed.has(e.tenant_id)) continue // its database is not opened: the index entry keeps the email reserved
    const t = tenants.find((x) => x.id === e.tenant_id)
    const exists = t && openTenantDb(t.db_path).prepare('SELECT 1 FROM users WHERE lower(trim(email)) = ?').get(e.email)
    if (!exists) {
      platform.prepare('DELETE FROM user_emails WHERE email = ?').run(e.email)
      result.reconciled++
    }
  }
  return result
}
