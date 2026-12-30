import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installErrorLog } from '../src/server/error-log.ts'
import { ERR_UNAUTHENTICATED, TenantUnavailableError } from '../src/server/context.ts'
import { ERR_FORBIDDEN } from '../src/server/access.ts'
import { loginTenant } from '../src/server/auth.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { bootPlatform } from '../src/server/boot.ts'
import { clientMessage } from '../src/lib/client-errors.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { openDatabase } from '../src/server/migrate.ts'
import { logFailure, markFailures } from '../src/server/server-failure.ts'
import { closeTenantDb, createTenant } from '../src/server/tenants.ts'
import { startInstance } from '../src/start.ts'

function serverLog() {
  const lines: string[] = []
  const clock = { time: 0 }
  const target = { error: (...args: unknown[]) => void lines.push(args.map(String).join(' ')) }
  const kinds = new Map()
  installErrorLog(target, () => clock.time, kinds)
  const read = (line: string) => JSON.parse(line.slice('[error] '.length))
  return { lines, clock, kinds, read, error: (...args: unknown[]) => target.error(...args) }
}

// An error whose stack is what the built server gives, frames included.
function thrownAt(name: string, message: string, ...frames: string[]): Error {
  const error = new Error(message)
  error.name = name
  error.stack = [`${name}: ${message}`, ...frames.map((f) => `    at ${f}`)].join('\n')
  return error
}

test('server log: the text of an error cannot start a second line', () => {
  const log = serverLog()
  const message = 'Unexpected token \'x\', "x\n[forged] {"name":"x"}\r\u2028\u2029\u0085\u009b31m\u001b[2J\n    at forged (frame)" is not valid JSON'
  log.error(new SyntaxError(message))
  log.error('[srvx] context\n[forged]', new Error(message, { cause: new Error(message) }))
  assert.equal(log.lines.length, 2)
  for (const line of log.lines) {
    assert.match(line, /^\[error\] \{/)
    assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/)
    assert.equal(log.read(line).message, message)
    assert.doesNotMatch(log.read(line).stack, /forged/)
  }
  log.error('[mail] no error here', 1)
  assert.equal(log.lines[2], '[mail] no error here 1', 'other lines are left as they are')
})

test('server log: the framework and clientMessage log the same error once', () => {
  const log = serverLog()
  const error = new Error('once')
  log.error(error)
  log.error('[error] detail withheld from the browser:', error)
  assert.equal(log.lines.length, 1)
})

test('server log: an expected refusal has no stack, a real failure keeps it', () => {
  const log = serverLog()
  const issues = JSON.stringify([{ expected: 'object', code: 'invalid_type', path: [], message: 'Invalid input' }], undefined, 2)
  const refusals = [
    new Error(ERR_UNAUTHENTICATED),
    new Error(ERR_FORBIDDEN),
    new TenantUnavailableError(),
    new Error('tenant_unavailable'),
    new Error(issues),
    thrownAt('SyntaxError', 'Unexpected token', 'JSON.parse (<anonymous>)', 'handleServerAction (file:///srv/ssr.mjs:1:1)'),
    thrownAt('SyntaxError', 'Unexpected token', 'JSON.parse (<anonymous>)', 'file:///srv/_libs/h3.mjs:1:1', 'process.processTicksAndRejections (node:internal/process/task_queues:1:1)', 'async handleServerAction (file:///srv/ssr.mjs:1:1)'),
    thrownAt('SerovalMalformedNodeError', 'Seroval SRV008', 'assertSerovalJSON (file:///srv/ssr.mjs:1:1)', 'fromJSON (file:///srv/ssr.mjs:1:1)', 'handleServerAction (file:///srv/ssr.mjs:1:1)'),
  ]
  const failures = [
    new Error('no such table: customers'),
    new Error('[1, 2]'),
    Object.assign(new Error(issues), { name: 'ZodError' }),
    thrownAt('SyntaxError', 'bad stored value', 'JSON.parse (<anonymous>)', 'parseMsg (file:///srv/ssr.mjs:1:1)', 'async handleServerAction (file:///srv/ssr.mjs:1:1)'),
    new Error('not saved', { cause: new Error('disk full') }),
  ]
  for (const error of [...refusals, ...failures]) log.error(error)
  assert.equal(log.lines.length, refusals.length + failures.length)
  log.lines.forEach((line, i) => assert.equal(typeof log.read(line).stack, i < refusals.length ? 'undefined' : 'string', line))
  assert.match(log.read(log.lines.at(-1)!).cause, /disk full/)
})

test('server log: a long text is cut, and a repeated error is counted, not written', () => {
  const log = serverLog()
  const flood = () => log.error(thrownAt('SyntaxError', 'x'.repeat(1_000_000), 'JSON.parse (<anonymous>)', 'handleServerAction (ssr.mjs:1:1)'))
  for (let i = 0; i < 1000; i++) flood()
  assert.equal(log.lines.length, 10)
  assert.ok(log.lines[0].length < 700, String(log.lines[0].length))
  assert.match(log.read(log.lines[0]).message, /^x{500}… \(1000000 characters\)$/)

  log.error(thrownAt('Error', 'a real failure', 'save (ssr.mjs:2:2)'))
  assert.equal(log.lines.length, 11, 'another error is still written during the flood')

  log.clock.time = 60_000
  flood()
  assert.equal(log.read(log.lines[11]).suppressed, 990)
  log.clock.time = 120_000
  flood()
  assert.equal(log.read(log.lines[12]).suppressed, undefined)

  log.error(thrownAt('Error', 'long stack', ...Array.from({ length: 100 }, (_, i) => `f${i} (file:///srv/${'p'.repeat(100)}.mjs:1:1)`)))
  assert.ok(log.lines[13].length < 2300, String(log.lines[13].length))
})

// What a request can send: the framework rebuilds an error with any value in any of its fields.
const built = (fields: object): Error => {
  const error = new Error('built by a client')
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(error, key, { value, enumerable: true })
  return error
}

test('server log: a flood of errors that are all different stays within the limits', () => {
  const log = serverLog()
  log.error(thrownAt('Error', 'known before the flood', 'save (ssr.mjs:2:2)'))
  const flood = (n: number) => {
    for (let i = 0; i < n; i++) {
      log.error(thrownAt(`Name${i}`, `message ${i}`, `f${i} (x:1:1)`, `g${i} (x:1:1)`))
      log.error(built({ name: 'Error', stack: `Error: built by a client\n    at f${i} (x:1:1)`, cause: { i } }))
      log.error(`text ${i}`)
    }
  }
  flood(1000)
  assert.ok(log.lines.length <= 510, `${log.lines.length} lines`)
  assert.equal(log.kinds.size, 51, '50 kinds and the shared one')
  log.error(thrownAt('Error', 'known before the flood', 'save (ssr.mjs:2:2)'))
  assert.match(log.lines.at(-1)!, /known before the flood/, 'a kind already in the table keeps its own lines')

  const before = log.lines.length
  log.clock.time = 60_000
  log.error(thrownAt('Error', 'after the flood', 'other (ssr.mjs:3:3)'))
  assert.equal(log.lines.length, before + 1)
  assert.equal(log.read(log.lines.at(-1)!).suppressedOther, 3002 - before, 'every error is written or counted')
  assert.equal(log.kinds.size, 1, 'old kinds are dropped')
  log.error(thrownAt('Error', 'one more', 'other (ssr.mjs:3:3)'))
  assert.equal(log.read(log.lines.at(-1)!).suppressedOther, undefined)
})

test('server log: one huge error writes a bounded line and leaves a small key', () => {
  const log = serverLog()
  const huge = 'x'.repeat(5_000_000)
  const errors = [
    built({ name: huge }),
    built({ name: huge, message: huge, code: huge, stack: `${huge}\n    at ${huge}`, cause: huge }),
    built({ stack: { a: huge } }),
    built({ cause: built({ stack: { a: huge } }) }),
    built({ stack: `Error: built by a client\n    at ${huge}\n    at ${huge}` }),
  ]
  for (const error of errors) log.error(error)
  log.error(huge)
  assert.equal(log.lines.length, errors.length + 1)
  for (const line of log.lines) assert.ok(line.length < 6000, String(line.length))
  for (const key of log.kinds.keys()) assert.ok(key.length < 700, String(key.length))
})

test('server log: an odd value in any field is written and never throws', () => {
  const log = serverLog()
  const bare = Object.assign(Object.create(null), { a: 1 })
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  let shared: unknown = 'x' // printed in full, 2^40 characters
  for (let i = 0; i < 40; i++) shared = [shared, shared]
  const throws = { get a() { throw new Error('no') } }
  const odd = [5, 5n, null, undefined, Symbol('s'), () => {}, bare, cyclic, shared, throws]
  let calls = 0
  for (const [i, value] of odd.entries()) {
    log.clock.time += 60_000
    for (const field of ['name', 'message', 'stack', 'code', 'cause']) {
      log.error(built({ stack: `at ${field} ${i}`, [field]: value }))
      calls++
    }
    log.error(built({ stack: `at cause.stack ${i}`, cause: built({ stack: value }) }))
    log.error('context', value, built({ stack: `at context ${i}` }))
    log.error('no error', value)
    calls += 3
  }
  assert.equal(log.lines.length, calls)
  assert.ok(log.lines.every((l) => l.length < 1000))
})

test('server log: the code of an error and a cause that is not an Error are in the line', () => {
  const log = serverLog()
  log.error(Object.assign(new Error('disk I/O error', { cause: 'volume detached' }), { code: 'ERR_SQLITE_ERROR' }))
  log.error(new Error('not saved', { cause: { step: 'insert', table: 'customers' } }))
  const [first, second] = log.lines.map(log.read)
  assert.equal(first.code, 'ERR_SQLITE_ERROR')
  assert.equal(first.cause, 'volume detached')
  assert.equal(second.code, undefined)
  assert.equal(second.cause, '{step: insert, table: customers}')
})

test('server log: signing in while the restaurant is down writes at most 10 lines a minute', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const platform = openPlatform(':memory:')
  const created = createTenant(platform, { name: 'Beta', adminEmail: 'b@beta.co', adminPassword: 'secreto123' }, { tenantsDir: dir, defaultTimezone: 'America/Bogota' })
  assert.ok(created.ok)
  closeTenantDb(created.tenant.dbPath)
  for (const suffix of ['-wal', '-shm']) rmSync(created.tenant.dbPath + suffix, { force: true })
  writeFileSync(created.tenant.dbPath, 'not a database '.repeat(500))
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  for (let i = 0; i < 50; i++) assert.equal(loginTenant(platform, { email: 'b@beta.co', password: 'x' }, () => false).ok, false)
  assert.equal(lines.length, 10)
  assert.match(lines[0], /^\[db\] could not open the database of restaurant beta: /)
})

// The server's console as it is once started, and a real SQLite failure of its own: a platform table is gone and someone signs in.
function startedWithBrokenPlatform(t: TestContext) {
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  const platform = openPlatform(':memory:')
  platform.exec('ALTER TABLE user_emails RENAME TO gone')
  const signInFailure = (): Error => {
    try {
      loginTenant(platform, { email: 'a@x.co', password: 'x' }, () => false)
    } catch (err) {
      return err as Error
    }
    return assert.fail('the sign-in should have failed')
  }
  return { lines, signInFailure }
}

test('server log: a real database failure is written during a flood of invented errors', (t) => {
  const { lines, signInFailure } = startedWithBrokenPlatform(t)
  for (let i = 0; i < 100; i++) clientMessage(built({ name: `Name${i}`, code: 'ERR_SQLITE_ERROR', stack: `Name${i}: x\n    at f${i} (x:1:1)` }))
  const before = lines.length
  clientMessage(signInFailure())
  assert.equal(lines.length, before + 1, `the real failure was not written after ${before} lines of invented errors`)
  assert.match(lines.at(-1)!, /no such table: user_emails.*"stack":/)
})

test('server log: invented copies of a real failure do not use up its lines', (t) => {
  const { lines, signInFailure } = startedWithBrokenPlatform(t)
  const { name, message, stack } = signInFailure() // never logged: what a client that knows the code can send
  for (let i = 0; i < 100; i++) clientMessage(built({ name, message, stack, code: 'ERR_SQLITE_ERROR' }))
  const before = lines.length
  clientMessage(signInFailure())
  assert.equal(lines.length, before + 1, `the real failure was not written after ${before} invented copies`)
})

test('server log: the server\'s own lines and its failures at run, get, all and exec keep their lines during a flood', (t) => {
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  const db = openDatabase(':memory:', [])
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1)')
  for (let i = 0; i < 100; i++) console.error(built({ name: `Name${i}`, stack: `at f${i} (x:1:1)` }))
  const failing = [
    () => db.prepare('INSERT INTO t VALUES (1)').run(),
    () => db.prepare('SELECT abs(-9223372036854775808) FROM t').get(),
    () => db.prepare('SELECT abs(-9223372036854775808) AS n FROM t').all(),
    () => db.exec('INSERT INTO gone VALUES (1)'),
  ]
  const before = lines.length
  for (const run of failing) {
    assert.throws(run, (err) => (console.error(err), true))
    assert.match(lines.at(-1)!, /"stack":"at [^"]*error-log\.test\.ts/, `the stack starts at the caller: ${run}`)
  }
  logFailure('[db] a line of the server')
  assert.equal(lines.length, before + failing.length + 1)
  assert.equal(lines.at(-1), '[db] a line of the server')
})

test('server log: SQLite failures of different places are different kinds', (t) => {
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  const db = openDatabase(':memory:', [])
  const log = (run: () => unknown) => assert.throws(run, (err) => (console.error(err), true))
  for (let i = 0; i < 20; i++) log(() => db.prepare('SELECT 1 FROM gone'))
  assert.equal(lines.length, 10)
  log(() => db.prepare('SELECT 1 FROM gone_too'))
  log(() => db.exec('SELECT 1 FROM gone_too'))
  assert.equal(lines.length, 12, 'another place keeps its own lines')
  assert.match(lines.at(-1)!, /"stack":"at [^"]*error-log\.test\.ts/, 'the stack starts at the caller')
})

test('server log: a database that fails to open or to migrate is written during a flood', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  for (let i = 0; i < 100; i++) console.error(built({ name: `Name${i}`, stack: `at f${i} (x:1:1)` }))
  writeFileSync(join(dir, 'file'), '')
  const failing: [() => unknown, RegExp][] = [
    [() => openDatabase(dir, []), /unable to open/], // the path is a folder: the constructor fails
    [() => openDatabase(join(dir, 'file', 'a.db'), []), /ENOTDIR|EEXIST/],
    [() => openDatabase(':memory:', [{ path: '001_bad.sql', sql: 'NOT SQL' }]), /Migration 001_bad\.sql failed/],
  ]
  for (const [open, message] of failing) {
    const before = lines.length
    assert.throws(open, (err) => (console.error(err), true))
    assert.equal(lines.length, before + 1, `not written: ${message}`)
    assert.match(lines.at(-1)!, message)
  }
})

test('server log: the server\'s own budget is bounded too', (t) => {
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  for (let i = 0; i < 1100; i++) logFailure(`[db] line ${i}`)
  assert.equal(lines.length, 1010, '1,000 kinds and 10 lines for the rest')
  console.error('[mail] not the server\'s own')
  assert.equal(lines.length, 1011, 'the other budget is untouched')
})

// A call to a server function as far as the app's own middleware goes: `run` stands for the validator and the handler, `data` is what came.
async function serverFunction(data: unknown, run: (data: any) => unknown) {
  const { functionMiddleware = [] } = await startInstance.getOptions()
  const [own] = functionMiddleware as unknown as { options: { server: (ctx: object) => Promise<unknown> } }[]
  const next = async () => run(data)
  return own ? own.options.server({ data, next }) : next()
}

// The server's console once started, with the budget of the requests used up by invented errors.
function flooded(t: TestContext) {
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  for (let i = 0; i < 100; i++) console.error(built({ name: `Name${i}`, stack: `at f${i} (x:1:1)` }))
  const call = async (data: unknown, run: (data: any) => unknown) => {
    const before = lines.length
    await serverFunction(data, run).catch(clientMessage)
    return lines.slice(before)
  }
  return call
}

test('server log: a TypeError thrown inside a server function is written during a flood', async (t) => {
  const call = flooded(t)
  const cyclic: Record<string, unknown> = { name: 'x' }
  cyclic.self = cyclic
  for (const data of [undefined, { id: 1, list: [null, 'a', Object.create(null)] }, cyclic, { many: Array(500_000).fill(1) }]) {
    const written = await call(data, () => (null as any).id)
    assert.equal(written.length, 1)
    assert.match(written[0], /"name":"TypeError".*"stack":"at /)
  }
})

test('server log: during a flood, what a client built is not written from a server function', async (t) => {
  const call = flooded(t)
  const forged = () => built({ name: 'TypeError', stack: 'TypeError: x\n    at save (ssr.mjs:1:1)' })
  const rejected = () => {
    const promise = Promise.reject(forged())
    promise.catch(() => {})
    return promise
  }
  const iterable = { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(forged()) }) }
  const throwIt = (value: unknown) => {
    throw value
  }
  const sent: [unknown, (data: any) => unknown][] = [
    [rejected(), (data) => data], // the whole data, awaited by the validator
    [forged(), throwIt],
    [{ form: rejected() }, (data) => data.form],
    [{ list: [{ error: forged() }] }, (data) => throwIt(data.list[0].error)],
    [iterable, async (data) => { for await (const item of data) return item }],
    [new Map([['a', forged()]]), (data) => throwIt(data.get('a'))],
  ]
  for (const [data, run] of sent) assert.deepEqual(await call(data, run), [])
})

test('server log: during a flood, an expected refusal of a server function takes no line of the server', async (t) => {
  const call = flooded(t)
  const refusals = [
    new Error(ERR_UNAUTHENTICATED),
    new Error(ERR_FORBIDDEN),
    new TenantUnavailableError(),
    new Error(JSON.stringify([{ code: 'invalid_type', path: [], message: 'Invalid input' }], undefined, 2)),
  ]
  for (const refusal of refusals) {
    assert.deepEqual(await call({}, () => { throw refusal }), [], refusal.message)
  }
})

test('server log: what was dropped is written on a line of its own once the minute ends', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const log = serverLog()
  const flood = (n: number) => {
    for (let i = 0; i < n; i++) log.error(thrownAt('Error', 'again', 'save (ssr.mjs:2:2)'))
  }
  flood(25)
  t.mock.timers.tick(59_999)
  assert.equal(log.lines.length, 10)
  t.mock.timers.tick(1)
  assert.deepEqual(log.lines.slice(10), ['[error-log] 15 errors or lines over the limits were not written in the last 60 s: 15 from requests, 0 from the server'])
  t.mock.timers.tick(600_000)
  assert.equal(log.lines.length, 11, 'nothing dropped, nothing said')

  log.clock.time = 660_000
  flood(11)
  for (let i = 0; i < 12; i++) {
    assert.throws(() => markFailures(() => { throw thrownAt('Error', 'own', 'open (ssr.mjs:4:4)') }), (err) => (log.error(err), true))
  }
  t.mock.timers.tick(60_000)
  assert.equal(log.lines.at(-1), '[error-log] 3 errors or lines over the limits were not written in the last 60 s: 1 from requests, 2 from the server')
})

test('server log: the start writes a line for each restaurant that cannot be opened', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const platform = openPlatform(':memory:')
  const insert = platform.prepare('INSERT INTO tenants (slug, name, timezone, status, db_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)')
  for (let i = 0; i < 70; i++) {
    const path = join(dir, `r${i}.db`)
    writeFileSync(path, 'not a database '.repeat(500))
    insert.run(`bad-${i}`, `R${i}`, 'America/Bogota', TenantStatus.active, path)
  }
  const lines: string[] = []
  t.mock.method(console, 'error', (line: string) => void lines.push(line))
  installErrorLog(console, () => 0)
  bootPlatform(platform, { NODE_ENV: 'test', DATABASE_PATH: join(dir, 'none.db') })
  assert.equal(lines.filter((l) => l.startsWith('[boot] restaurant ')).length, 70)
})

test('server log: installed when the server starts', () => {
  assert.match(readFileSync('server/plugins/startup.ts', 'utf8'), /definePlugin\(\(\) => \{\n  installErrorLog\(\)/)
})
