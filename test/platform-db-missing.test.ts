import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { DatabaseSync } from 'node:sqlite'
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import startupPlugin from '../server/plugins/startup.ts'
import { loadMigrations, openDatabase } from '../src/server/migrate.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { insertUser } from '../src/server/tenant-users.ts'
import { closeTenantDb } from '../src/server/tenants.ts'

// The start-up without a platform database: it creates one only when the disk holds no restaurant databases.

const startup = startupPlugin as unknown as () => void
const g = globalThis as unknown as { __platform?: DatabaseSync }

type Disk = { dir: string; platform: string; app: string; tenants: string }

// Runs the real startup plugin, production-like with a complete configuration, on a temp folder that `prepare` fills.
function boot(prepare: (disk: Disk) => void, check: (disk: Disk, start: () => Error | undefined) => void, tenantsDir = 'tenants') {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  const disk = { dir, platform: join(dir, 'platform.db'), app: join(dir, 'app.db'), tenants: join(dir, tenantsDir) }
  const saved = { ...process.env }
  const prevDb = g.__platform
  const consoleError = console.error // the start-up wraps it (installErrorLog)
  try {
    g.__platform = undefined // the start-up opens the file itself
    for (const k of Object.keys(process.env)) if (k.startsWith('MAIL_') || k.startsWith('APP_URL')) delete process.env[k]
    Object.assign(process.env, {
      NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(32), TRUST_PROXY: '0', PLATFORM_ADMIN_EMAIL: 'root@example.com', PLATFORM_ADMIN_PASSWORD: 'fake-password-1',
      DATABASE_PATH: disk.app, PLATFORM_DB_PATH: disk.platform, TENANTS_DIR: disk.tenants,
    })
    mock.method(console, 'warn', () => {})
    mock.method(console, 'log', () => {})
    prepare(disk)
    check(disk, () => {
      try {
        startup()
      } catch (err) {
        return err as Error
      }
    })
  } finally {
    mock.restoreAll()
    syncBuiltinESMExports() // gives the named imports of node:fs their real functions back
    console.error = consoleError
    g.__platform?.close()
    g.__platform = prevDb
    closeTenantDb(disk.app)
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    rmSync(dir, { recursive: true, force: true })
  }
}

const files = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort()

function legacyDatabase(path: string) {
  const db = openDatabase(path, loadMigrations('tenant'))
  insertUser(db, { email: 'host@example.com', password: 'fake-password-1', role: 'admin' })
  db.close()
}

for (const legacy of [false, true]) {
  test(`a missing platform database with restaurant databases on disk${legacy ? ' and an app.db' : ''} stops the start-up, naming the paths and creating nothing`, () => {
    boot(
      (disk) => {
        mkdirSync(disk.tenants)
        writeFileSync(join(disk.tenants, 'casa-demo.db'), '')
        writeFileSync(join(disk.tenants, 'bar-demo.db'), '')
        if (legacy) legacyDatabase(disk.app)
      },
      (disk, start) => {
        const before = files(disk.dir)
        const error = start()
        assert.equal(existsSync(disk.platform), false, 'the start-up created the missing platform database')
        assert.deepEqual(files(disk.dir), before)
        for (const path of [disk.platform, join(disk.tenants, 'bar-demo.db'), join(disk.tenants, 'casa-demo.db')]) assert.ok(error?.message.includes(path), `the start-up must stop and name ${path}, got: ${error?.message}`)
      },
    )
  })
}

test('a new installation with no restaurant databases and no app.db starts empty', () => {
  boot(
    (disk) => {
      mkdirSync(disk.tenants)
      writeFileSync(join(disk.tenants, 'notes.txt'), 'not a database')
    },
    (disk, start) => {
      assert.equal(start(), undefined)
      assert.equal(existsSync(disk.platform), true)
      assert.equal((g.__platform!.prepare('SELECT COUNT(*) AS n FROM tenants').get() as { n: number }).n, 0)
    },
  )
})

// The second folder is TENANTS_DIR set to the data folder itself: app.db is the database being upgraded, not a restaurant left behind.
for (const tenantsDir of ['tenants', '.']) {
  test(`a single-restaurant app.db is still upgraded (TENANTS_DIR "${tenantsDir}")`, () => {
    boot(
      (disk) => legacyDatabase(disk.app),
      (disk, start) => {
        assert.equal(start(), undefined)
        const tenant = g.__platform!.prepare('SELECT db_path AS path FROM tenants').get() as { path: string }
        assert.equal(tenant.path, disk.app)
        assert.ok(g.__platform!.prepare("SELECT 1 FROM user_emails WHERE email = 'host@example.com'").get())
      },
      tenantsDir,
    )
  })
}

test('a restart with the platform database and restaurant databases on disk goes on', () => {
  boot(
    (disk) => {
      openPlatform(disk.platform).close()
      mkdirSync(disk.tenants)
      openDatabase(join(disk.tenants, 'casa-demo.db'), loadMigrations('tenant')).close()
    },
    (_disk, start) => assert.equal(start(), undefined),
  )
})

test('a start-up run here leaves console.error as it was', () => {
  const before = console.error
  boot(
    () => {},
    (_disk, start) => assert.equal(start(), undefined),
  )
  assert.equal(console.error, before)
})

test('the start-up is also stopped outside production', () => {
  boot(
    (disk) => {
      process.env.NODE_ENV = 'development'
      mkdirSync(disk.tenants)
      writeFileSync(join(disk.tenants, 'casa-demo.db'), '')
    },
    (disk, start) => {
      assert.match(start()?.message ?? '', /^Missing platform database/)
      assert.equal(existsSync(disk.platform), false)
    },
  )
})

test('a TENANTS_DIR that cannot be read stops the start-up', () => {
  boot(
    (disk) => writeFileSync(disk.tenants, 'a file where the folder should be'),
    (disk, start) => {
      assert.equal((start() as NodeJS.ErrnoException | undefined)?.code, 'ENOTDIR')
      assert.equal(existsSync(disk.platform), false)
    },
  )
})

test('a single-restaurant app.db reached through a symlinked folder is still upgraded', () => {
  boot(
    (disk) => {
      const data = join(disk.dir, 'data')
      mkdirSync(data)
      symlinkSync(data, join(disk.dir, 'link'))
      disk.app = join(disk.dir, 'link', 'app.db')
      Object.assign(process.env, { DATABASE_PATH: disk.app, TENANTS_DIR: data })
      legacyDatabase(disk.app)
    },
    (disk, start) => {
      assert.equal(start(), undefined)
      assert.equal((g.__platform!.prepare('SELECT db_path AS path FROM tenants').get() as { path: string }).path, disk.app)
    },
  )
})

// existsSync is made to see the file once it is gone: the state of one removed between the check and the open.
test('a platform database removed after the check is not replaced by an empty one', () => {
  boot(
    () => {},
    (disk, start) => {
      const real = fs.existsSync
      mock.method(fs, 'existsSync', (path: string) => path === disk.platform || real(path))
      syncBuiltinESMExports()
      const error = start()
      assert.equal(real(disk.platform), false, 'the start-up created the platform database again')
      assert.ok(error, 'the start-up must stop')
    },
  )
})

test('an empty (0-byte) platform database with restaurant databases on disk stops the start-up and is left as it is', () => {
  boot(
    (disk) => {
      writeFileSync(disk.platform, '')
      mkdirSync(disk.tenants)
      writeFileSync(join(disk.tenants, 'casa-demo.db'), '')
    },
    (disk, start) => {
      const error = start()
      assert.match(error?.message ?? '', /^Empty \(0 bytes\) platform database/)
      for (const path of [disk.platform, join(disk.tenants, 'casa-demo.db')]) assert.ok(error!.message.includes(path), error!.message)
      assert.equal(statSync(disk.platform).size, 0)
      assert.deepEqual(files(disk.dir), ['platform.db', 'tenants', join('tenants', 'casa-demo.db')])
    },
  )
})

test('an empty platform database with no restaurant database is filled as a new installation', () => {
  boot(
    (disk) => writeFileSync(disk.platform, ''),
    (disk, start) => {
      assert.equal(start(), undefined)
      assert.ok(statSync(disk.platform).size > 0)
    },
  )
})

test('an empty platform database is filled when the only .db in TENANTS_DIR is DATABASE_PATH', () => {
  boot(
    (disk) => {
      writeFileSync(disk.platform, '')
      mkdirSync(disk.tenants)
      disk.app = process.env.DATABASE_PATH = join(disk.tenants, 'app.db')
      legacyDatabase(disk.app)
    },
    (disk, start) => {
      assert.equal(start(), undefined)
      assert.equal((g.__platform!.prepare('SELECT db_path AS path FROM tenants').get() as { path: string }).path, disk.app)
    },
  )
})

// Root reads through the permissions, so there is nothing to see there.
test('a platform database that cannot be reached is reported as that, not as missing', { skip: process.getuid?.() === 0 }, () => {
  let locked = ''
  try {
    boot(
      (disk) => {
        locked = join(disk.dir, 'locked')
        mkdirSync(locked)
        disk.platform = process.env.PLATFORM_DB_PATH = join(locked, 'platform.db')
        openPlatform(disk.platform).close()
        mkdirSync(disk.tenants)
        writeFileSync(join(disk.tenants, 'casa-demo.db'), '')
        chmodSync(locked, 0o000)
      },
      (_disk, start) => {
        const error = start() as NodeJS.ErrnoException | undefined
        chmodSync(locked, 0o700) // before the folder is removed
        assert.equal(error?.code, 'EACCES', error?.message)
        assert.doesNotMatch(error!.message, /Missing platform database|backup/)
      },
    )
  } finally {
    if (existsSync(locked)) chmodSync(locked, 0o700)
  }
})
