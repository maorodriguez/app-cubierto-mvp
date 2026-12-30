import type { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { markFailures, ServerDatabase } from './server-failure.ts'

export type Migration = { path: string; sql: string }

// The .sql files are bundled in the build (Vite transforms import.meta.glob), so they work the same in dev and in the container.
// Outside Vite (tests with `node --test`) import.meta.glob does not exist: the call throws and they are read from the folder.
// Careful: `typeof import.meta.glob` is not enough, because Vite only rewrites the calls and the check would give "undefined" on the server.
function bundledTenant(): Record<string, string> | undefined {
  try {
    return import.meta.glob('/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  } catch {
    return undefined
  }
}

function bundledPlatform(): Record<string, string> | undefined {
  try {
    return import.meta.glob('/platform-migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  } catch {
    return undefined
  }
}

const bundled = { tenant: bundledTenant(), platform: bundledPlatform() }

const FOLDER = { tenant: 'migrations', platform: 'platform-migrations' } as const

export function loadMigrations(kind: 'tenant' | 'platform'): Migration[] {
  const map = bundled[kind]
  const list = map
    ? Object.entries(map).map(([path, sql]) => ({ path, sql }))
    : readdirSync(FOLDER[kind]).map((f) => ({ path: `/${FOLDER[kind]}/${f}`, sql: readFileSync(`${FOLDER[kind]}/${f}`, 'utf8') }))
  return list.sort((a, b) => compare(a.path, b.path))
}

// Plain code-unit comparison: the same order on every ICU build (names are `NNN_lower_case.sql`, which sort identically either way).
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// The base name of a migration file ("019_rotation_weekdays.sql"): the same whether the files come from the bundle or from the folder.
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

// Applies every migration whose file name is not recorded in `schema_migrations`, in file-name order, each in its own transaction
// that also records it. A file runs exactly once whatever its number. A database from the previous runner (no records, only
// `PRAGMA user_version = N`) is bootstrapped by recording its first N files, which is what N meant. `user_version` is kept equal to
// the number of recorded migrations for the tools and tests that read it.
// Every write transaction is `BEGIN IMMEDIATE` and re-checks inside it, so two processes starting on the same file take turns
// (`busy_timeout`) instead of both applying a file. Migration files must not contain BEGIN/COMMIT or PRAGMA foreign_keys.
export function migrate(db: DatabaseSync, migrations: Migration[]): void {
  const files = migrations.map((m) => baseName(m.path))
  const duplicate = files.find((n, i) => files.indexOf(n) !== i)
  if (duplicate) throw new Error(`Two migration files have the same name: ${duplicate}`)
  const rollback = () => {
    if (db.isTransaction) db.exec('ROLLBACK')
  }

  // The ledger table and its bootstrap are one transaction: a crash cannot leave an empty ledger next to a database that has history.
  // An EMPTY ledger with `user_version > 0` can only mean "not bootstrapped yet".
  try {
    db.exec('BEGIN IMMEDIATE')
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)')
    const recorded = (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n
    const legacy = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (recorded === 0 && legacy > 0) {
      // The mapping from a version number to files is unknowable past the last file: refuse instead of guessing (a newer build of
      // the app may have written this database before the ledger existed, and would re-run files 22+ after being lowered).
      if (legacy > migrations.length) throw new Error(`Database version ${legacy} is above the ${migrations.length} migration files: it comes from a newer build; refusing to start`)
      const record = db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, 0)')
      for (const m of migrations.slice(0, legacy)) record.run(baseName(m.path))
    }
    db.exec('COMMIT')
  } catch (err) {
    rollback()
    throw new Error(`Migration bootstrap failed (if it says the database is locked, another process was still migrating): ${(err as Error).message}`)
  }

  const applied = new Set((db.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map((r) => r.name))
  // Names of files that no longer exist stay in the ledger and are ignored; the last applied one is only used for the warning.
  const last = migrations.map((m) => baseName(m.path)).filter((n) => applied.has(n)).sort(compare).at(-1)
  for (const m of migrations) {
    const name = baseName(m.path)
    if (applied.has(name)) continue
    db.exec('BEGIN IMMEDIATE')
    try {
      if (db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(name)) {
        db.exec('COMMIT') // another process applied it while this one waited for the lock
        continue
      }
      if (last !== undefined && compare(name, last) < 0) console.warn(`[migrate] applying ${name} out of order: it sorts before ${last}, which is already applied`)
      db.exec(m.sql)
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(name, Date.now())
      const count = (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n
      db.exec(`PRAGMA user_version = ${count}`)
      db.exec('COMMIT')
    } catch (err) {
      rollback()
      throw new Error(`Migration ${m.path} failed: ${(err as Error).message}`)
    }
  }
  // Also when nothing was pending (a bootstrap, or a database whose version number was off), always inside a short write
  // transaction so a concurrent process is never overwritten with a stale number.
  db.exec('BEGIN IMMEDIATE')
  try {
    const count = (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n
    const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (count !== version) db.exec(`PRAGMA user_version = ${count}`)
    db.exec('COMMIT')
  } catch (err) {
    rollback()
    throw err
  }
}

export const BUSY_MS = 5000
// While migrating, a second process (two containers on one volume) waits for the first one's migrations instead of dying.
const MIGRATION_BUSY_MS = 60_000

// Converting a file that is not in WAL yet returns BUSY at once whatever busy_timeout says (another process may be writing): retry
// that one pragma, with the same patience as the migration phase (50 ms apart, about a minute at most).
const WAL_RETRIES = Math.floor(MIGRATION_BUSY_MS / 50)
function enableWal(db: DatabaseSync, path: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      const mode = (db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string }).journal_mode
      // Some filesystems (network volumes, some Docker bind mounts) answer 'delete' without an error: the app still works, but
      // readers block writers and two containers contend much more, so say it loudly instead of running that way silently.
      if (path !== ':memory:' && mode.toLowerCase() !== 'wal') console.warn(`[db] ${path}: WAL is not available here (journal mode is "${mode}"); concurrent access will be slower and writers will block readers`)
      return
    } catch (err) {
      if (attempt >= WAL_RETRIES || !/locked|busy/i.test((err as Error).message)) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
}

// Opens (or, unless `create` is false, creates) a database with the usual PRAGMAs and leaves it migrated.
export const openDatabase = (path: string, migrations: Migration[], { create = true } = {}): DatabaseSync => markFailures(() => openAndMigrate(path, migrations, create))

function openAndMigrate(path: string, migrations: Migration[], create: boolean): DatabaseSync {
  if (create && path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  // `mode=rw` opens an existing file only, so one removed after the caller's check is an error and not a new empty database.
  const db = new ServerDatabase(create ? path : new URL('?mode=rw', pathToFileURL(path)))
  db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`) // first: every statement below can meet another process
  try {
    enableWal(db, path)
    db.exec('PRAGMA foreign_keys = ON')
    db.exec(`PRAGMA busy_timeout = ${MIGRATION_BUSY_MS}`)
    migrate(db, migrations)
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`)
    return db
  } catch (err) {
    try {
      db.close() // the connection is not returned: do not leave it open (and holding file handles) on a failed start
    } catch {
      // already closed: nothing to do, and it must not hide the original error
    }
    throw err
  }
}
