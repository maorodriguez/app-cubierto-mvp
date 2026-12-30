import type { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { loadMigrations, openDatabase } from './migrate.ts'
import { databasePath, tenantsConfig } from './tenants.ts'

// Path of the platform database: PLATFORM_DB_PATH or, by default, next to the existing database.
export function platformDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.PLATFORM_DB_PATH?.trim() || join(dirname(databasePath(env)), 'platform.db')
}

export const openPlatform = (path: string, options?: { create?: boolean }): DatabaseSync => openDatabase(path, loadMigrations('platform'), options)

// The file a path leads to: the same database can be reached through a symlinked folder.
const realFile = (path: string): string => (existsSync(path) ? realpathSync(path) : resolve(path))

// Restaurant databases left on disk mean a missing or empty (0-byte) platform database was lost: a new one would not know them.
// shortcut: a data volume that is not mounted at all looks like a new installation (accepted risk, docs/stack.md "Deployment").
function refuseLostPlatformDb(path: string, env: NodeJS.ProcessEnv): void {
  const there = existsSync(path)
  // existsSync also says no to a file it cannot reach: statSync throws then, so that is not reported as missing.
  const size = statSync(path, { throwIfNoEntry: false })?.size
  if (there && size !== 0) return
  const dir = resolve(tenantsConfig(env).tenantsDir)
  const legacy = realFile(databasePath(env)) // the single-restaurant database about to be upgraded
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err // a folder that cannot be read is not an empty one
  }
  const found = names.filter((n) => n.endsWith('.db')).sort().map((n) => join(dir, n)).filter((p) => realFile(p) !== legacy)
  if (found.length > 0) {
    throw new Error(`${there ? 'Empty (0 bytes)' : 'Missing'} platform database: ${resolve(path)}. These restaurant databases already exist: ${found.join(', ')}. Nothing was created. Restore the platform database from a backup, or check PLATFORM_DB_PATH, TENANTS_DIR and the data volume.`)
  }
}

// Singleton that survives dev HMR (opened on first use, not on import).
const g = globalThis as unknown as { __platform?: DatabaseSync }
export const platformDb = (): DatabaseSync => {
  if (!g.__platform) {
    const path = platformDbPath()
    const exists = existsSync(path) // one that is there is opened without creating it
    refuseLostPlatformDb(path, process.env) // also when it is there: an empty file is a lost one
    g.__platform = openPlatform(path, { create: !exists })
  }
  return g.__platform
}
