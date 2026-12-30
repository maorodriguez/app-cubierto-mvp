import './api-harness.ts'
import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootPlatform } from '../src/server/boot.ts'
import { TenantUnavailableError } from '../src/server/context.ts'
import { publicThrottle, tenantThrottle } from '../src/server/login-throttle.ts'
import { loadMigrations, migrate } from '../src/server/migrate.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { publicPage, publicRestaurant, surveyRestaurant } from '../src/server/public-page.ts'
import { closeTenantDb, createTenant, deleteTenant, restoreTenant, setTenantStatus, tenantsConfig, updateTenant, type Tenant } from '../src/server/tenants.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'

const root = mkdtempSync(join(tmpdir(), 'cubierto-public-'))
after(() => rmSync(root, { recursive: true, force: true }))

const platform = openPlatform(':memory:')
platform.exec("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'root@x.co', 'x', 0)")
const cfg = tenantsConfig({ NODE_ENV: 'test', TENANTS_DIR: root })
function restaurant(slug: string, on = true): Tenant {
  const r = createTenant(platform, { name: `Casa ${slug}`, slug, adminEmail: `${slug}@x.co`, adminPassword: 'password-1234' }, cfg)
  assert.ok(r.ok)
  if (on) switchPage(r.tenant, true)
  return r.tenant
}
// There is no control yet: the switch is set in the platform row, as task 2 will.
const switchPage = (t: Tenant, on: boolean) => platform.prepare('UPDATE tenants SET public_page = ? WHERE id = ?').run(on ? 1 : 0, t.id)
const opened = (t: Tenant) => (globalThis as unknown as { __tenantDbs: Map<string, DatabaseSync> }).__tenantDbs.has(t.dbPath)
const gone = (t: Tenant) => {
  closeTenantDb(t.dbPath)
  for (const f of [t.dbPath, `${t.dbPath}-wal`, `${t.dbPath}-shm`]) rmSync(f, { force: true })
}
const corrupt = (t: Tenant) => {
  gone(t)
  writeFileSync(t.dbPath, 'this is not a database, not at all, and long enough to have a header'.repeat(4))
}
// The server log lines of `run`.
const logged = (run: () => void): string[] => {
  const log = mock.method(console, 'error', () => {})
  try {
    run()
    return log.mock.calls.map((c) => String(c.arguments[0]))
  } finally {
    log.mock.restore()
  }
}
const hours = (t: Tenant, kind: 'atencion' | 'reservas', weekday: number, start: string | null) => {
  const db = publicRestaurantDb(t)
  db.prepare('INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, 0, 1)').run(kind, weekday, start ? 1 : 0, start, start ? '22:00' : null)
}
const contact = (t: Tenant, address: string | null, phone: string | null, email: string | null) =>
  publicRestaurantDb(t).prepare('INSERT INTO public_contact (id, address, phone, email, updated_at, updated_by) VALUES (1, ?, ?, ?, 0, 1)').run(address, phone, email)
const publicRestaurantDb = (t: Tenant) => surveyRestaurant(platform, t.slug)!.db

test('the page data has exactly the public fields, each slug only its own', () => {
  const a = restaurant('casa-a')
  const b = restaurant('casa-b')
  contact(a, 'Calle 1 # 2-3', '+57 (1) 234-5678', 'hola@example.com')
  hours(a, 'atencion', 1, '12:00')
  hours(a, 'atencion', 2, null)
  contact(b, 'Carrera 9', null, null)
  const page = publicPage(platform, 'casa-a')!
  assert.deepEqual(Object.keys(page).sort(), ['address', 'email', 'hours', 'name', 'phone'])
  assert.deepEqual([page.name, page.address, page.phone, page.email], ['Casa casa-a', 'Calle 1 # 2-3', '+57 (1) 234-5678', 'hola@example.com'])
  assert.deepEqual(page.hours!.map((h) => h.weekday), [1, 2, 3, 4, 5, 6, 0])
  assert.deepEqual(page.hours!.slice(0, 3).map((h) => h.day), [{ open: true, start: '12:00', end: '22:00' }, { open: false }, null])
  assert.deepEqual(publicPage(platform, 'casa-b'), { name: 'Casa casa-b', address: 'Carrera 9', phone: null, email: null, hours: null })
})

test('missing details stay null, and booking hours are never shown', () => {
  const empty = restaurant('vacia')
  assert.deepEqual(publicPage(platform, 'vacia'), { name: 'Casa vacia', address: null, phone: null, email: null, hours: null })
  hours(empty, 'reservas', 1, '18:00')
  assert.equal(publicPage(platform, 'vacia')!.hours, null)
})

test('off, suspended, deleted, unknown and malformed are all null: nothing opened, nothing logged', () => {
  const off = restaurant('apagada', false)
  const suspended = restaurant('suspendida')
  const deleted = restaurant('borrada')
  setTenantStatus(platform, suspended.id, TenantStatus.suspended)
  assert.ok(deleteTenant(platform, deleted.id, 1, { confirmName: deleted.name }).ok)
  for (const t of [off, suspended, deleted]) closeTenantDb(t.dbPath)
  const lines = logged(() => {
    for (const slug of ['apagada', 'suspendida', 'borrada', 'nope', 'Casa-A', 'casa_a', 'ab', 'x'.repeat(5000), undefined, null, 7, ['casa-a'], { slug: 'casa-a' }]) {
      assert.equal(publicRestaurant(platform, slug), null, String(slug).slice(0, 40))
      assert.equal(publicPage(platform, slug), null)
    }
  })
  assert.deepEqual(lines, [])
  assert.deepEqual([off, suspended, deleted].map(opened), [false, false, false])
  corrupt(off)
  assert.equal(publicRestaurant(platform, 'apagada'), null)
  gone(off)
  assert.equal(publicRestaurant(platform, 'apagada'), null)
  assert.ok(!existsSync(off.dbPath))
})

test('a restaurant comes back with the switch as it was; renaming keeps it', () => {
  const t = restaurant('vuelve')
  setTenantStatus(platform, t.id, TenantStatus.suspended)
  setTenantStatus(platform, t.id, TenantStatus.active)
  updateTenant(platform, t.id, { name: 'Otro nombre', timezone: t.timezone })
  assert.equal(publicPage(platform, 'vuelve')!.name, 'Otro nombre')
  assert.ok(deleteTenant(platform, t.id, 1, { confirmName: 'Otro nombre' }).ok)
  assert.equal(publicPage(platform, 'vuelve'), null)
  assert.ok(restoreTenant(platform, t.id).ok)
  assert.equal(publicPage(platform, 'vuelve')!.name, 'Otro nombre')
})

test('a database that is gone or corrupt with the page on is unavailable, and no file or folder is created', () => {
  const before = restaurant('sin-abrir') // gone before its first opening
  gone(before)
  const cached = restaurant('ya-abierta') // gone while open
  publicPage(platform, 'ya-abierta')
  for (const f of [cached.dbPath, `${cached.dbPath}-wal`, `${cached.dbPath}-shm`]) rmSync(f, { force: true })
  const broken = restaurant('rota')
  corrupt(broken)
  const nowhere = restaurant('sin-carpeta')
  gone(nowhere)
  platform.prepare('UPDATE tenants SET db_path = ? WHERE id = ?').run(join(root, 'no-such-folder', 'x.db'), nowhere.id)
  const lines = logged(() => {
    for (const slug of ['sin-abrir', 'ya-abierta', 'rota', 'sin-carpeta']) assert.throws(() => publicRestaurant(platform, slug), TenantUnavailableError)
  })
  assert.equal(lines.length, 4)
  assert.deepEqual([before.dbPath, cached.dbPath, join(root, 'no-such-folder')].map((p) => existsSync(p)), [false, false, false])
  closeTenantDb(cached.dbPath)
})

test('surveyRestaurant ignores the switch and says where it stands (requirement 24)', () => {
  const t = restaurant('encuesta')
  const found = surveyRestaurant(platform, 'encuesta')!
  assert.deepEqual([found.tenantId, found.name, found.tz, found.pageOn], [t.id, t.name, t.timezone, true])
  switchPage(t, false)
  const off = surveyRestaurant(platform, 'encuesta')!
  assert.deepEqual([off.tenantId, off.pageOn, off.db], [t.id, false, found.db])
  assert.equal(publicRestaurant(platform, 'encuesta'), null)

  const suspended = restaurant('encuesta-susp', false)
  setTenantStatus(platform, suspended.id, TenantStatus.suspended)
  const deleted = restaurant('encuesta-borrada', false)
  deleteTenant(platform, deleted.id, 1, { confirmName: deleted.name })
  for (const s of [suspended, deleted]) closeTenantDb(s.dbPath)
  const lines = logged(() => {
    for (const slug of ['encuesta-susp', 'encuesta-borrada', 'nope', 'Encuesta', 7]) assert.equal(surveyRestaurant(platform, slug), null)
  })
  assert.deepEqual(lines, [])
  assert.deepEqual([suspended, deleted].map(opened), [false, false])
})

test('surveyRestaurant with a missing or corrupt database: page on throws, page off is null with one log line (requirement 24)', () => {
  for (const [slug, damage] of [['falta', gone], ['danada', corrupt]] as const) {
    const t = restaurant(slug)
    damage(t)
    logged(() => assert.throws(() => surveyRestaurant(platform, slug), TenantUnavailableError))
    switchPage(t, false)
    const lines = logged(() => assert.equal(surveyRestaurant(platform, slug), null))
    assert.equal(lines.length, 1)
    assert.match(lines[0], new RegExp(`restaurant ${slug}: `))
    assert.equal(existsSync(t.dbPath), damage === corrupt)
  }
})

test('the limit: 120 a minute per address, on its own counter', () => {
  const now = 1_000_000
  for (let i = 0; i < 120; i++) assert.equal(publicThrottle('203.0.113.1', now), 0)
  assert.equal(publicThrottle('203.0.113.1', now), 60)
  assert.equal(publicThrottle('203.0.113.2', now), 0)
  assert.equal(tenantThrottle.retryAfter('a@x.co', '203.0.113.1', now), 0)
  assert.equal(publicThrottle('203.0.113.1', now + 60_000), 0)
})

test('the server function counts every call before looking at what was sent', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown>; __ip?: string }
  g.__platform = platform
  const { getPublicPage } = (await import('../src/server/api.ts')) as unknown as { getPublicPage: (o: { data: unknown }) => Promise<{ state: string }> }
  const call = async (data: unknown) => {
    g.__response = {}
    return { answer: await getPublicPage({ data }), response: g.__response }
  }
  restaurant('funcion-on')
  restaurant('funcion-off', false)
  const down = restaurant('funcion-rota')
  corrupt(down)
  const lost = restaurant('funcion-falta')
  gone(lost)

  assert.equal((await call({ slug: 'funcion-on' })).answer.state, 'ok')
  assert.deepEqual(await call({ slug: 'funcion-off' }), await call({ slug: 'no-existe' }))
  const byHand = [undefined, null, {}, 5, 'funcion-on', [], { slug: 5 }, { slug: {} }, { slug: ['funcion-on'] }]
  const direct = { 'Cache-Control': 'no-store' }
  for (const data of byHand) assert.deepEqual(await call(data), { answer: { state: 'not-found' }, response: direct })
  const log = mock.method(console, 'error', () => {})
  assert.deepEqual(await call({ slug: 'funcion-rota' }), { answer: { state: 'unavailable' }, response: { ...direct, status: 503 } })
  assert.deepEqual(await call({ slug: 'funcion-falta' }), { answer: { state: 'unavailable' }, response: { ...direct, status: 503 } })
  assert.ok(!existsSync(lost.dbPath))
  log.mock.restore()

  const soFar = 3 + byHand.length + 2
  for (let i = soFar; i < 120; i++) assert.notEqual((await call({ slug: 'no-existe' })).answer.state, 'throttled', `call ${i + 1}`)
  const over = await call({ slug: 'funcion-on' })
  assert.deepEqual(over.answer, { state: 'throttled' })
  assert.equal(over.response.status, 429)
  assert.equal(over.response['Cache-Control'], 'no-store') // refused before anything is read, and still not to be kept
  assert.ok(Number(over.response['Retry-After']) > 0)

  // Refused before the slug is looked at: no database is opened for an address over the limit.
  const untouched = restaurant('funcion-sin-abrir')
  closeTenantDb(untouched.dbPath)
  assert.equal((await call({ slug: 'funcion-sin-abrir' })).answer.state, 'throttled')
  assert.equal(opened(untouched), false)

  g.__ip = '203.0.113.9'
  assert.equal((await call({ slug: 'funcion-on' })).answer.state, 'ok')
  g.__ip = undefined
})

test('a rejected promise sent as data reaches the count like any other input', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown> }
  g.__platform = platform
  const api = (await import('../src/server/api.ts')) as unknown as Record<'getPublicPage' | 'getPublicSurvey' | 'submitPublicSurvey', { validate: (data: unknown) => unknown }>
  // What the framework does with the validator's answer: it awaits it.
  for (const name of ['getPublicPage', 'getPublicSurvey', 'submitPublicSurvey'] as const) assert.equal(await api[name].validate(Promise.reject(new Error('sent by hand'))), undefined, name)
})

test('the server function accepts any input, and lets an unexpected failure through as an error', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown>; __ip?: string }
  g.__platform = platform
  g.__ip = '203.0.113.20'
  g.__response = {}
  const { getPublicPage } = (await import('../src/server/api.ts')) as unknown as {
    getPublicPage: ((o: { data: unknown }) => Promise<unknown>) & { validate: (data: unknown) => unknown }
  }
  // A refusing validator would run before the count and write to the error log.
  for (const data of [undefined, null, 5, 'x', [], {}, { slug: 5 }, { slug: {} }]) assert.equal(getPublicPage.validate(data), data)

  const t = restaurant('funcion-falla')
  publicRestaurantDb(t).exec('DROP TABLE public_contact')
  await assert.rejects(() => getPublicPage({ data: { slug: 'funcion-falla' } }), (err: Error) => !(err instanceof TenantUnavailableError) && /public_contact/.test(err.message))
  assert.deepEqual(g.__response, { 'Cache-Control': 'no-store' }) // the framework answers 500 and the shared screen shows it
  g.__ip = undefined
})

// The database as it was before `name`, with whatever `seed` puts in it, then migrated to the latest.
function upgrade(kind: 'tenant' | 'platform', name: string, seed: (db: DatabaseSync) => void): DatabaseSync {
  const all = loadMigrations(kind)
  const at = all.findIndex((m) => m.path.endsWith(`/${name}`))
  assert.ok(at > 0, name)
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, all.slice(0, at))
  seed(db)
  migrate(db, all)
  return db
}

test('the switch migration leaves every existing restaurant off and otherwise unchanged', () => {
  const columns = 'id, slug, name, timezone, status, db_path, created_at, updated_at, suspended_at, deleted_at'
  let before: unknown[] = []
  const db = upgrade('platform', '007_public_page.sql', (old) => {
    const add = old.prepare("INSERT INTO tenants (slug, name, timezone, status, db_path, created_at, updated_at, deleted_at) VALUES (?, ?, 'America/Bogota', ?, ?, 1, 2, ?)")
    add.run('activa', 'Activa', TenantStatus.active, '/tmp/a.db', null)
    add.run('parada', 'Parada', TenantStatus.suspended, '/tmp/b.db', null)
    add.run('fuera', 'Fuera', TenantStatus.active, '/tmp/c.db', 9)
    before = old.prepare(`SELECT ${columns} FROM tenants ORDER BY id`).all()
  })
  assert.deepEqual(db.prepare(`SELECT ${columns} FROM tenants ORDER BY id`).all(), before)
  for (const r of db.prepare('SELECT public_page, public_page_updated_at, public_page_updated_by FROM tenants').all())
    assert.deepEqual({ ...r }, { public_page: 0, public_page_updated_at: null, public_page_updated_by: null })
  assert.throws(() => db.exec('UPDATE tenants SET public_page = 2'), /CHECK/)
})

test('the contact migration adds an empty one-row table and keeps the data', () => {
  const db = upgrade('tenant', '025_public_contact.sql', (old) => old.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')"))
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 1)
  assert.equal(db.prepare('SELECT * FROM public_contact').get(), undefined)
  const insert = (id: number, address: string | null) => db.prepare('INSERT INTO public_contact (id, address, updated_at, updated_by) VALUES (?, ?, 0, 1)').run(id, address)
  assert.throws(() => insert(2, null), /CHECK/)
  assert.throws(() => insert(1, 'x'.repeat(201)), /CHECK/)
  assert.throws(() => insert(1, ''), /CHECK/)
  insert(1, null)
  // The limits the editor of task 2 has to stay within.
  const set = (column: 'phone' | 'email', length: number) => db.prepare(`UPDATE public_contact SET ${column} = ?`).run('1'.repeat(length))
  for (const [column, min, max] of [['phone', 6, 40], ['email', 3, 254]] as const) {
    for (const n of [min, max]) set(column, n)
    for (const n of [min - 1, max + 1]) assert.throws(() => set(column, n), /CHECK/, `${column} of ${n}`)
  }
})

test('the restaurant imported on the first boot has its page off (new ones: every test above turns it on)', () => {
  const legacy = join(root, 'legacy.db')
  const old = new DatabaseSync(legacy)
  migrate(old, loadMigrations('tenant'))
  old.exec("INSERT INTO users (email, password_hash) VALUES ('dueno@x.co', 'x')")
  old.close()
  const fresh = openPlatform(':memory:')
  const booted = bootPlatform(fresh, { NODE_ENV: 'test', DATABASE_PATH: legacy } as unknown as NodeJS.ProcessEnv)
  assert.ok(booted.imported)
  assert.equal((fresh.prepare('SELECT public_page AS n FROM tenants').get() as { n: number }).n, 0)
  closeTenantDb(legacy)
})

test('behind a trusted proxy the server function limits the forwarded address, not the proxy', async (ctx) => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __response?: Record<string, unknown>; __ip?: string; __headers?: Record<string, string> }
  g.__platform = platform
  const before = process.env.TRUST_PROXY
  process.env.TRUST_PROXY = '1'
  g.__ip = '203.0.113.30' // the proxy
  ctx.after(() => {
    if (before === undefined) delete process.env.TRUST_PROXY
    else process.env.TRUST_PROXY = before
    g.__ip = g.__headers = undefined
  })
  const { getPublicPage } = (await import('../src/server/api.ts')) as unknown as { getPublicPage: (o: { data: unknown }) => Promise<{ state: string }> }
  const call = async (from: string) => {
    g.__headers = { 'x-forwarded-for': from }
    return (await getPublicPage({ data: { slug: 'no-existe' } })).state
  }
  for (let i = 0; i < 120; i++) assert.equal(await call('198.51.100.7'), 'not-found', `call ${i + 1}`)
  assert.equal(await call('198.51.100.7'), 'throttled')
  assert.equal(await call('198.51.100.8'), 'not-found')
})
