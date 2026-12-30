import './api-harness.ts'
import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadMigrations, migrate, openDatabase } from '../src/server/migrate.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { surveyRestaurant } from '../src/server/public-page.ts'
import { countScan, isScan, recordScan } from '../src/server/qr-scans.ts'
import { closeTenantDb, createTenant, setTenantStatus, tenantsConfig, type Tenant } from '../src/server/tenants.ts'

const root = mkdtempSync(join(tmpdir(), 'cubierto-qr-'))
after(() => rmSync(root, { recursive: true, force: true }))

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const request = (path = '/r/casa?src=qr', headers: Record<string, string> = {}, method = 'GET') => new Request(`http://localhost${path}`, { method, headers: { 'user-agent': PHONE, ...headers } })

test('only the load of the page with the marker is a scan', () => {
  assert.ok(isScan(request(), 'casa'))
  assert.ok(isScan(request('/r/casa?src=qr&x=1'), 'casa'))
  for (const path of ['/r/casa', '/r/casa?src=other', '/r/casa/?src=qr', '/r/Casa?src=qr', '/r/otra?src=qr', '/r/casa/survey/tok?src=qr', '/_serverFn/abc?src=qr']) assert.ok(!isScan(request(path), 'casa'), path)
  for (const method of ['HEAD', 'POST']) assert.ok(!isScan(request(undefined, {}, method), 'casa'), method)
})

test('robots, previews, prefetches and embeds are left out, in any letter case', () => {
  const android = 'Mozilla/5.0 (Linux; Android 14; CUBOT P80) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
  for (const headers of [{ 'user-agent': android }, { 'sec-fetch-dest': 'document' }, { 'sec-fetch-dest': 'Document' }] as Record<string, string>[]) assert.ok(isScan(request(undefined, headers), 'casa'), JSON.stringify(headers))
  const robots = ['', 'Googlebot/2.1', 'AdsBot-Google', 'WhatsApp/2.24', 'whatsapp', 'facebookexternalhit/1.1', 'SomeCrawler', 'Baiduspider', 'LinkPreview', 'curl/8.7.1', 'Wget/1.21', 'python-requests/2.32']
  for (const agent of robots) assert.ok(!isScan(request(undefined, { 'user-agent': agent }), 'casa'), agent || 'empty')
  assert.ok(!isScan(new Request('http://localhost/r/casa?src=qr'), 'casa'), 'no user agent')
  const rest: Record<string, string>[] = [{ 'sec-purpose': 'prefetch' }, { 'Sec-Purpose': 'Prefetch;prerender' }, { purpose: 'PREFETCH' }, { 'sec-fetch-dest': 'image' }, { 'sec-fetch-dest': 'iframe' }]
  for (const headers of rest) assert.ok(!isScan(request(undefined, headers), 'casa'), JSON.stringify(headers))
})

const tenantDb = () => {
  const db = new DatabaseSync(':memory:')
  migrate(db, loadMigrations('tenant'))
  return db
}
const counters = (db: DatabaseSync) => db.prepare('SELECT date, hour, count FROM qr_scans ORDER BY date, hour').all().map((r) => [r.date, r.hour, r.count])

test('one number per local date and hour of the restaurant', () => {
  const db = tenantDb()
  const at = Date.parse('2026-10-21T01:30:00Z')
  for (const now of [at, at + 1, at + 60_000, Date.parse('2026-10-21T05:00:00Z')]) recordScan(db, 'America/Bogota', now)
  assert.deepEqual(counters(db), [['2026-10-20', 20, 3], ['2026-10-21', 0, 1]])
})

test('a counter that cannot be written throws to the caller', () => {
  const db = tenantDb()
  db.exec('DROP TABLE qr_scans')
  assert.throws(() => recordScan(db, 'America/Bogota'), /qr_scans/)
})

const platform = openPlatform(':memory:')
platform.exec("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'root@x.co', 'x', 0)")
const cfg = tenantsConfig({ NODE_ENV: 'test', TENANTS_DIR: root })
function restaurant(slug: string, on = true): Tenant {
  const r = createTenant(platform, { name: `Casa ${slug}`, slug, adminEmail: `${slug}@x.co`, adminPassword: 'password-1234' }, cfg)
  assert.ok(r.ok)
  if (on) switchPage(r.tenant, true)
  return r.tenant
}
const switchPage = (t: Tenant, on: boolean) => platform.prepare('UPDATE tenants SET public_page = ? WHERE id = ?').run(on ? 1 : 0, t.id)
const scans = (t: Tenant) => counters(surveyRestaurant(platform, t.slug)!.db).reduce((sum, [, , n]) => sum + Number(n), 0)
const opened = (t: Tenant) => (globalThis as unknown as { __tenantDbs: Map<string, DatabaseSync> }).__tenantDbs.has(t.dbPath)

// The server function as the page load reaches it, from a client address of its own for the request limit.
async function pageCall(slug: string, ip: string) {
  const g = globalThis as unknown as { __platform: DatabaseSync; __request?: Request; __ip?: string }
  const { getPublicPage } = (await import('../src/server/api.ts')) as unknown as { getPublicPage: (o: { data: unknown }) => Promise<{ state: string }> }
  Object.assign(g, { __platform: platform, __request: request(`/r/${slug}?src=qr`), __ip: ip })
  try {
    return (await getPublicPage({ data: { slug } })).state
  } finally {
    g.__request = undefined
    g.__ip = undefined
  }
}

test('the date and hour are those of the clock of the restaurant that was scanned', async (t) => {
  const tokyo = restaurant('reloj-tokio')
  platform.prepare("UPDATE tenants SET timezone = 'Asia/Tokyo' WHERE id = ?").run(tokyo.id)
  t.mock.method(Date, 'now', () => Date.parse('2026-10-20T16:30:00Z'))
  assert.equal(await pageCall(tokyo.slug, '203.0.113.31'), 'ok')
  assert.deepEqual(counters(surveyRestaurant(platform, tokyo.slug)!.db), [['2026-10-21', 1, 1]])
})

test('a suspended or deleted restaurant and a call over the request limit count nothing', async () => {
  const r = restaurant('rechazado')
  const ip = '203.0.113.32'
  const deletedAt = (at: number | null) => platform.prepare('UPDATE tenants SET deleted_at = ? WHERE id = ?').run(at, r.id)

  setTenantStatus(platform, r.id, TenantStatus.suspended)
  assert.equal(await pageCall(r.slug, ip), 'not-found')
  setTenantStatus(platform, r.id, TenantStatus.active)
  deletedAt(1)
  assert.equal(await pageCall(r.slug, ip), 'not-found')
  deletedAt(null)
  assert.equal(scans(r), 0)

  let state = ''
  for (let i = 0; i < 200 && state !== 'throttled'; i++) state = await pageCall('no-existe', ip)
  assert.equal(state, 'throttled')
  assert.equal(await pageCall(r.slug, ip), 'throttled')
  assert.equal(scans(r), 0)
})

test('the server function counts the page load in its own restaurant, and nothing else', async () => {
  const g = globalThis as unknown as { __platform: DatabaseSync; __request?: Request; __response?: Record<string, unknown> }
  g.__platform = platform
  const { getPublicPage } = (await import('../src/server/api.ts')) as unknown as { getPublicPage: (o: { data: unknown }) => Promise<{ state: string }> }
  const call = async (slug: string, req?: Request, data: object = {}) => {
    g.__request = req
    g.__response = {}
    return { answer: await getPublicPage({ data: { slug, ...data } }), response: g.__response }
  }
  const load = (slug: string) => request(`/r/${slug}?src=qr`)
  const a = restaurant('escaneo-a')
  const b = restaurant('escaneo-b')

  assert.equal((await call(a.slug, load(a.slug))).answer.state, 'ok')
  await call(a.slug, load(a.slug))
  // By hand or from the retry button the request is the server function's own, whatever the data says.
  await call(a.slug, undefined, { src: 'qr' })
  await call(a.slug, request('/_serverFn/abc?src=qr'), { src: 'qr' })
  await call(a.slug, request(`/r/${a.slug}?src=qr`, {}, 'HEAD'))
  await call(a.slug, request(`/r/${a.slug}/survey/x?src=qr`))
  await call(a.slug, request(`/r/${a.slug}`))
  assert.deepEqual([scans(a), scans(b)], [2, 0])

  // Page off: the answer of an unknown slug, no database opened, nothing written or logged.
  switchPage(a, false)
  closeTenantDb(a.dbPath)
  const log = mock.method(console, 'error', () => {})
  const off = await call(a.slug, load(a.slug))
  assert.deepEqual(off, await call('no-existe', load('no-existe')))
  assert.deepEqual(off.answer, { state: 'not-found' })
  assert.equal(opened(a), false)
  assert.equal(log.mock.callCount(), 0)
  log.mock.restore()
  assert.equal(scans(a), 2)
  switchPage(a, true)
  await call(a.slug, load(a.slug))
  assert.equal(scans(a), 3)

  // A load that fails counts nothing.
  const failing = restaurant('escaneo-falla')
  surveyRestaurant(platform, failing.slug)!.db.exec('DROP TABLE public_contact')
  await assert.rejects(() => call(failing.slug, load(failing.slug)), /public_contact/)
  assert.equal(scans(failing), 0)

  // A counter that cannot be written: the page is served, with one line that has nothing of the visitor's.
  surveyRestaurant(platform, b.slug)!.db.exec('DROP TABLE qr_scans')
  const lines = mock.method(console, 'error', () => {})
  const served = await call(b.slug, load(b.slug))
  assert.equal(served.answer.state, 'ok')
  assert.deepEqual(served.response, { 'Cache-Control': 'no-store' })
  assert.deepEqual(lines.mock.calls.map((c) => c.arguments), [[`[qr] could not count a scan of ${b.slug}: no such table: qr_scans`]])
  lines.mock.restore()
  g.__request = undefined
})

test('a locked database does not hold the visitor, and the scan is not lost in silence', async (t) => {
  const path = join(root, 'locked.db')
  const db = openDatabase(path, loadMigrations('tenant')) // as the server opens it
  const other = new DatabaseSync(path)
  const lines = t.mock.method(console, 'error', () => {})
  other.exec('BEGIN IMMEDIATE')
  const started = performance.now()
  countScan(request(), 'casa', { db, tz: 'America/Bogota' })
  await new Promise((resolve) => setTimeout(resolve, 10)) // a write put off to later must not block either
  const held = Math.round(performance.now() - started)
  other.exec('ROLLBACK')
  assert.ok(held < 1000, `the visitor waited ${held} ms`)

  // Either a line in the log, or the write is tried again once the lock is gone.
  const stored = () => (db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM qr_scans').get() as { n: number }).n
  for (let i = 0; i < 100 && !lines.mock.callCount() && !stored(); i++) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.ok(lines.mock.callCount() > 0 || stored() === 1, 'the scan left no trace')
  assert.equal(db.prepare('PRAGMA busy_timeout').get()!.timeout, 5000, 'the other writes keep their patience')
  other.close()
  db.close()
})
