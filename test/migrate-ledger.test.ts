import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { migrate, loadMigrations, openDatabase, type Migration } from '../src/server/migrate.ts'

const mig = (name: string, sql: string, dir = '/migrations'): Migration => ({ path: `${dir}/${name}`, sql })
const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
const names = (db: DatabaseSync) => (db.prepare('SELECT name FROM schema_migrations ORDER BY name').all() as { name: string }[]).map((r) => r.name)
const tables = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name").all() as { name: string }[]).map((r) => r.name)

const set = [mig('001_a.sql', 'CREATE TABLE a (id INTEGER)'), mig('002_b.sql', 'CREATE TABLE b (id INTEGER)'), mig('004_d.sql', 'CREATE TABLE d (id INTEGER)')]

function captureWarnings<T>(run: () => T): { result: T; warnings: string[] } {
  const original = console.warn
  const warnings: string[] = []
  console.warn = (m: unknown) => void warnings.push(String(m))
  try {
    return { result: run(), warnings }
  } finally {
    console.warn = original
  }
}

test('fresh database: every file runs, recorded by base name, version equals the count', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '004_d.sql'])
  assert.deepEqual(tables(db), ['a', 'b', 'd'])
  assert.equal(version(db), 3)
})

test('nothing pending: no SQL runs and nothing changes', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set)
  const before = db.prepare('SELECT name, applied_at FROM schema_migrations ORDER BY name').all().map((r) => ({ ...r }))
  migrate(db, [...set.slice(0, 2), mig('004_d.sql', 'THIS IS NOT SQL')]) // would fail if it ran
  assert.deepEqual(db.prepare('SELECT name, applied_at FROM schema_migrations ORDER BY name').all().map((r) => ({ ...r })), before)
  assert.equal(version(db), 3)
})

test('a failing migration is rolled back with its record, earlier ones stay, the error names the file', () => {
  const db = new DatabaseSync(':memory:')
  const broken = [set[0], mig('002_b.sql', 'CREATE TABLE b (id INTEGER); INSERT INTO nope VALUES (1)')]
  assert.throws(() => migrate(db, broken), /Migration \/migrations\/002_b\.sql failed/)
  assert.deepEqual(names(db), ['001_a.sql'])
  assert.deepEqual(tables(db), ['a']) // b was rolled back
  assert.equal(version(db), 1)
  migrate(db, set) // fixed: it runs now
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '004_d.sql'])
})

test('the same files from the bundle or the folder record the same names', () => {
  const a = new DatabaseSync(':memory:')
  const b = new DatabaseSync(':memory:')
  migrate(a, set.map((m) => mig(m.path.split('/').pop()!, m.sql, '/migrations')))
  migrate(b, set.map((m) => mig(m.path.split('/').pop()!, m.sql, '/some/where/else/migrations')))
  assert.deepEqual(names(a), names(b))
})

test('a late-numbered file runs once, the later ones are not run again, and a warning names it', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set) // 001, 002, 004 applied
  db.exec('CREATE TABLE d_counter (n INTEGER); INSERT INTO d_counter VALUES (0)')
  const withLate = [set[0], set[1], mig('003_c.sql', 'CREATE TABLE c (id INTEGER)'), mig('004_d.sql', 'UPDATE d_counter SET n = n + 1')]
  const { warnings } = captureWarnings(() => migrate(db, withLate))
  assert.deepEqual(tables(db).filter((t) => t === 'c'), ['c'])
  assert.equal((db.prepare('SELECT n FROM d_counter').get() as { n: number }).n, 0) // 004 did not run again
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '003_c.sql', '004_d.sql'])
  assert.equal(version(db), 4)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /003_c\.sql.*out of order/)
  captureWarnings(() => migrate(db, withLate))
  assert.equal(captureWarnings(() => migrate(db, withLate)).warnings.length, 0)
})

test('a name in the ledger whose file is gone is ignored', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set)
  migrate(db, [set[0], set[2]]) // 002 removed
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '004_d.sql'])
  assert.equal(version(db), 3)
})

test('upgrade from the previous runner: the first N files are recorded without running, the rest run once', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE a (id INTEGER); CREATE TABLE b (id INTEGER); PRAGMA user_version = 2') // what the old runner left after 001 and 002
  const files = [mig('001_a.sql', 'THIS WOULD FAIL IF IT RAN'), mig('002_b.sql', 'THIS WOULD FAIL IF IT RAN'), mig('003_c.sql', 'CREATE TABLE c (id INTEGER)'), mig('004_d.sql', 'CREATE TABLE d (id INTEGER)')]
  migrate(db, files)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '003_c.sql', '004_d.sql'])
  assert.equal((db.prepare("SELECT applied_at FROM schema_migrations WHERE name = '001_a.sql'").get() as { applied_at: number }).applied_at, 0)
  assert.deepEqual(tables(db), ['a', 'b', 'c', 'd'])
  assert.equal(version(db), 4)
  migrate(db, files) // reopening
  assert.equal(version(db), 4)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '003_c.sql', '004_d.sql'])
})

test('a database with version 0 and no ledger runs everything (also: the real folders are covered below)', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set)
  assert.equal(names(db).length, 3)
})

test('once the ledger exists it is the only truth, whatever user_version says', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set.slice(0, 2))
  db.exec('PRAGMA user_version = 99')
  migrate(db, set)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '004_d.sql'])
  assert.equal(version(db), 3)
})

test('the real tenant and platform folders migrate from scratch and upgrade from a legacy version', () => {
  for (const kind of ['tenant', 'platform'] as const) {
    const files = loadMigrations(kind)
    const fresh = new DatabaseSync(':memory:')
    fresh.exec('PRAGMA foreign_keys = ON')
    migrate(fresh, files)
    assert.equal(names(fresh).length, files.length)
    assert.equal(version(fresh), files.length)
    // a copy of the same schema marked the old way (no ledger, version = count) is not touched again
    const legacy = new DatabaseSync(':memory:')
    legacy.exec('PRAGMA foreign_keys = ON')
    for (const f of files.slice(0, 2)) legacy.exec(f.sql)
    legacy.exec('PRAGMA user_version = 2')
    migrate(legacy, files)
    assert.equal(names(legacy).length, files.length)
    assert.deepEqual(
      (legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'schema_migrations' ORDER BY name").all() as { name: string }[]).map((r) => r.name),
      (fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'schema_migrations' ORDER BY name").all() as { name: string }[]).map((r) => r.name),
    )
  }
})

test('a crash between creating the ledger and recording the legacy files is recovered: an empty ledger with a version is bootstrapped', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE a (id INTEGER); CREATE TABLE b (id INTEGER); PRAGMA user_version = 2')
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)') // what a crash after CREATE TABLE would leave
  const files = [mig('001_a.sql', 'THIS WOULD FAIL IF IT RAN'), mig('002_b.sql', 'THIS WOULD FAIL IF IT RAN'), mig('003_c.sql', 'CREATE TABLE c (id INTEGER)')]
  migrate(db, files)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql', '003_c.sql'])
  assert.equal(version(db), 3)
})

test('the ledger and its bootstrap are one transaction: a failure while recording leaves no ledger behind', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE a (id INTEGER); PRAGMA user_version = 2')
  // two files with the same base name make the second INSERT of the bootstrap fail on the primary key
  assert.throws(() => migrate(db, [mig('001_a.sql', 'SELECT 1', '/one'), mig('001_a.sql', 'SELECT 1', '/two')]))
  assert.equal(db.isTransaction, false)
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").all(), [])
})

test('a pre-ledger version number above the number of files refuses to start and changes nothing', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA user_version = 5')
  assert.throws(() => migrate(db, set), /version 5 is above the 3 migration files/)
  assert.equal(version(db), 5)
  assert.equal(db.isTransaction, false)
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").all(), []) // the bootstrap rolled back
})

test('a database with a ledger from a newer build is safe to open: unknown names are ignored and nothing re-runs', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set)
  db.exec("INSERT INTO schema_migrations VALUES ('009_future.sql', 1)")
  migrate(db, set)
  assert.equal(names(db).length, 4)
  assert.equal(version(db), 4)
})

test('two files with the same base name are refused up front', () => {
  assert.throws(() => migrate(new DatabaseSync(':memory:'), [mig('001_a.sql', 'SELECT 1', '/one'), mig('001_a.sql', 'SELECT 1', '/two')]), /same name: 001_a\.sql/)
})

test('a pending file that fails inside an already bootstrapped database rolls back and leaves the ledger intact', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, set.slice(0, 2))
  assert.throws(() => migrate(db, [...set.slice(0, 2), mig('003_c.sql', 'CREATE TABLE c (id INTEGER); BAD SQL')]), /003_c\.sql failed/)
  assert.deepEqual(names(db), ['001_a.sql', '002_b.sql'])
  assert.equal(version(db), 2)
  assert.equal(db.isTransaction, false)
})

test('a migration file that starts its own transaction fails with its own error, not a masked one', () => {
  const db = new DatabaseSync(':memory:')
  assert.throws(() => migrate(db, [mig('001_a.sql', 'BEGIN; CREATE TABLE a (id INTEGER); COMMIT')]), /001_a\.sql failed: .*transaction/i)
  assert.equal(db.isTransaction, false)
})

test('a file recorded by another connection while this one waited for the lock is skipped, not run again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  try {
    const path = join(dir, 'race.db')
    const a = new DatabaseSync(path)
    const b = new DatabaseSync(path)
    migrate(a, set.slice(0, 1))
    const files = [set[0], mig('002_b.sql', 'CREATE TABLE b (id INTEGER)')]
    // The other process commits 002 after this connection read its ledger and before its per-file BEGIN IMMEDIATE: that is the
    // SECOND BEGIN IMMEDIATE of the call (the first one is the bootstrap, which runs before the ledger is read).
    const realExec = a.exec.bind(a)
    let injected = false
    let begins = 0
    ;(a as unknown as { exec: (sql: string) => void }).exec = (sql: string) => {
      if (sql === 'BEGIN IMMEDIATE' && ++begins === 2) {
        injected = true
        b.exec("CREATE TABLE b (id INTEGER); INSERT INTO schema_migrations VALUES ('002_b.sql', 1); PRAGMA user_version = 2")
      }
      realExec(sql)
    }
    migrate(a, files) // without the re-check inside the transaction this throws "table b already exists"
    assert.equal(injected, true)
    assert.deepEqual(names(a), ['001_a.sql', '002_b.sql'])
    assert.equal(version(a), 2)
    a.close()
    b.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Real processes: four of them open the same new on-disk database at once with the real migration folders. The first version of
// `openDatabase` died with "database is locked" in about half of the rounds; what keeps this from happening is the busy timeout set
// first AND the retry of the WAL pragma (removing the retry makes this test fail most of the time; the order alone is covered by it).
function openInChild(path: string, kind: 'tenant' | 'platform'): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['test/fixtures/open-db.ts', path, kind], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', (code) => resolve({ code, out, err }))
  })
}

test('four processes opening the same new database at once all start and each file is applied exactly once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-procs-'))
  try {
    for (const kind of ['tenant', 'platform'] as const) {
      for (let round = 0; round < 6; round++) {
        const path = join(dir, `${kind}-${round}.db`)
        const results = await Promise.all([openInChild(path, kind), openInChild(path, kind), openInChild(path, kind), openInChild(path, kind)])
        for (const r of results) assert.equal(r.code, 0, `${kind} round ${round}: ${r.err.slice(0, 300)}`)
        const files = loadMigrations(kind).length
        const db = new DatabaseSync(path)
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n, files)
        assert.equal(version(db), files)
        assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal')
        db.close()
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('openDatabase returns a connection with the normal 5 s busy timeout, in WAL, migrated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-open-'))
  try {
    const db = openDatabase(join(dir, 'a.db'), set)
    assert.equal((db.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout, 5000)
    assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal')
    assert.equal((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1)
    assert.equal(version(db), 3)
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed start closes the connection it opened and reports the migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-fail-'))
  try {
    const path = join(dir, 'a.db')
    const closed: unknown[] = []
    const proto = DatabaseSync.prototype as unknown as { close: () => void }
    const realClose = proto.close
    proto.close = function (this: unknown) {
      closed.push(this)
      return realClose.call(this)
    }
    try {
      assert.throws(() => openDatabase(path, [mig('001_a.sql', 'CREATE TABLE a (id INTEGER)'), mig('002_b.sql', 'NOT SQL')]), /002_b\.sql failed/)
    } finally {
      proto.close = realClose
    }
    assert.equal(closed.length, 1)
    const again = openDatabase(path, [mig('001_a.sql', 'CREATE TABLE a (id INTEGER)'), mig('002_b.sql', 'CREATE TABLE b (id INTEGER)')]) // the file is usable and 001 stayed applied
    assert.deepEqual(names(again), ['001_a.sql', '002_b.sql'])
    again.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
