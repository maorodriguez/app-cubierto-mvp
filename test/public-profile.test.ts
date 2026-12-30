import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import './api-harness.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { publicPage } from '../src/server/public-page.ts'
import { listConfigLog } from '../src/server/tracking.ts'
import { savePublicContact, setPublicPage } from '../src/server/public-profile.ts'
import { tr } from '../src/i18n/core.ts'
import { tenantDb } from './helpers.ts'

// The "Página pública" section of Configuración, through its real server functions (docs/public-page.md).

const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o?: { data: unknown }) => Promise<any>>
const call = (name: string, data?: unknown) => api[name](data === undefined ? undefined : { data })
const g = globalThis as unknown as { __platform?: unknown; __session?: string }

function restaurants() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const platform = openPlatform(':memory:')
  g.__platform = platform
  const make = (name: string, adminEmail: string) => {
    const t = createTenant(platform, { name, adminEmail, adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Lima' }, Date.now())
    assert.ok(t.ok)
    const db = tenantDb(platform, t.tenant.id)!
    const userId = (db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail) as { id: number }).id
    return { id: t.tenant.id, slug: t.tenant.slug, db, userId, session: createSessionToken(userId, t.tenant.id) }
  }
  const a = make('Alfa', 'ana@example.com')
  const b = make('Beta', 'bea@example.com')
  g.__session = a.session
  return { platform, a, b }
}

const row = (platform: ReturnType<typeof openPlatform>, id: number) => ({ ...platform.prepare('SELECT public_page AS "on", public_page_updated_at AS at, public_page_updated_by AS by, updated_at AS tenantAt FROM tenants WHERE id = ?').get(id) }) as { on: number; at: number | null; by: number | null; tenantAt: number }

test('the switch: off with no last change, then on and off, each recorded once in Seguimiento', async () => {
  const { platform, a } = restaurants()
  const before = row(platform, a.id)
  assert.deepEqual(await call('getPublicProfile'), { slug: a.slug, page: { on: false, version: 0 }, contact: { address: null, phone: null, email: null } })

  const on = await call('setPublicPage', { on: true, seen: 0 })
  assert.deepEqual([on.ok, on.changes, on.page.on, on.page.last.by], [true, 1, true, 'ana@example.com'])
  assert.equal(publicPage(platform, a.slug)?.name, 'Alfa')
  assert.deepEqual(row(platform, a.id), { on: 1, at: on.page.version, by: a.userId, tenantAt: before.tenantAt })

  // Asking for the value it already has writes nothing.
  assert.equal((await call('setPublicPage', { on: true, seen: on.page.version })).changes, 0)
  const off = await call('setPublicPage', { on: false, seen: on.page.version })
  assert.ok(off.page.version > on.page.version)
  assert.equal(publicPage(platform, a.slug), null)
  assert.deepEqual(
    listConfigLog(a.db).map((c) => [c.kind, c.user, tr('es', c.message!), tr('en', c.message!)]),
    [
      ['regla', 'ana@example.com', 'Página pública: encendida → apagada', 'Public page: on → off'],
      ['regla', 'ana@example.com', 'Página pública: apagada → encendida', 'Public page: off → on'],
    ],
  )
})

test('a switch change over a newer one is refused, also when it asks for the value already stored', async () => {
  const { platform, a } = restaurants()
  await call('setPublicPage', { on: true, seen: 0 })
  const stored = row(platform, a.id)
  for (const on of [true, false]) {
    const res = await call('setPublicPage', { on, seen: 0 })
    assert.deepEqual([res.ok, res.stale, res.error.key], [false, true, 'error.config.changed'])
  }
  assert.deepEqual(row(platform, a.id), stored)
  assert.equal(listConfigLog(a.db).length, 1)
})

test('a platform write that fails leaves neither a line nor a change', async () => {
  const { platform, a } = restaurants()
  platform.exec("CREATE TRIGGER no_switch BEFORE UPDATE OF public_page ON tenants BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  await assert.rejects(call('setPublicPage', { on: true, seen: 0 }), /disk full/)
  assert.equal(row(platform, a.id).on, 0)
  assert.equal(listConfigLog(a.db).length, 0)
  assert.equal(a.db.isTransaction, false)
})

test('an author that is not a user of the restaurant leaves out the last change, not the version', async () => {
  const { platform, a } = restaurants()
  platform.prepare('UPDATE tenants SET public_page = 1, public_page_updated_at = 5, public_page_updated_by = 999 WHERE id = ?').run(a.id)
  assert.deepEqual((await call('getPublicProfile')).page, { on: true, version: 5 })
})

test('contact details: saved trimmed, kept as typed, removed when emptied, and shown on the public page', async () => {
  const { platform, a } = restaurants()
  await call('setPublicPage', { on: true, seen: 0 })
  const form = { address: '  Calle 1 # 2-3  ', phone: ' +57 (601) 555-0100 ', email: ' hola@example.com ' }
  assert.deepEqual(await call('savePublicProfile', { seen: '0', form }), { ok: true, changes: 1 })
  const { contact } = await call('getPublicProfile')
  assert.deepEqual([contact.address, contact.phone, contact.email, contact.last.by], ['Calle 1 # 2-3', '+57 (601) 555-0100', 'hola@example.com', 'ana@example.com'])
  assert.equal(publicPage(platform, a.slug)?.phone, '+57 (601) 555-0100')

  const seen = String(contact.last.at)
  assert.deepEqual(await call('savePublicProfile', { seen, form }), { ok: true, changes: 0 })
  assert.deepEqual(await call('savePublicProfile', { seen, form: { ...form, phone: '' } }), { ok: true, changes: 1 })
  assert.equal(publicPage(platform, a.slug)?.phone, null)
  // Over a newer save: refused, nothing overwritten.
  const stale = await call('savePublicProfile', { seen, form: { address: 'otra', phone: '', email: '' } })
  assert.deepEqual([stale.ok, stale.stale], [false, true])
  assert.equal(publicPage(platform, a.slug)?.address, 'Calle 1 # 2-3')
})

test('contact details: the server refuses what the form would, a message per field, and stores nothing', async () => {
  const { a } = restaurants()
  const good = { address: '', phone: '', email: '' }
  const bad: [keyof typeof good, string, string][] = [
    ['email', 'sin-dominio', 'validation.emailInvalid'],
    ['email', `${'a'.repeat(250)}@x.co`, 'validation.maxChars'],
    ['phone', 'abc', 'validation.publicPhone'],
    ['phone', '12345', 'validation.publicPhone'],
    ['phone', '1234567890123456', 'validation.publicPhone'],
    ['phone', `123456${' '.repeat(34)}7`, 'validation.maxChars'], // 41 characters, 7 digits
    ['address', 'a'.repeat(201), 'validation.maxChars'],
    ['address', 'una\nlínea más', 'validation.oneLine'],
    ['address', 'una\tcolumna', 'validation.oneLine'],
    ['address', 'una\u2028línea', 'validation.oneLine'],
    ['phone', '123+4567', 'validation.publicPhone'], // + only in front
    ['phone', 'Tel 1234567', 'validation.publicPhone'],
  ]
  for (const [field, value, key] of bad) {
    const res = await call('savePublicProfile', { seen: '0', form: { ...good, [field]: value } })
    assert.deepEqual([res.ok, res.fields?.[field]?.key], [false, key], `${field}: ${value}`)
  }
  assert.equal(a.db.prepare('SELECT COUNT(*) AS n FROM public_contact').get()!.n, 0)
  // The limits themselves are accepted.
  const res = await call('savePublicProfile', { seen: '0', form: { address: 'a'.repeat(200), phone: `123456${' '.repeat(33)}7`, email: '' } })
  assert.deepEqual(res, { ok: true, changes: 1 })
})

test('only an administrator, and only on the restaurant of the session', async () => {
  const { platform, a, b } = restaurants()
  const requests = [['getPublicProfile'], ['setPublicPage', { on: true, seen: 0 }], ['savePublicProfile', { seen: '0', form: { address: 'x', phone: '', email: '' } }]] as const
  g.__session = undefined
  for (const [name, data] of requests) await assert.rejects(call(name, data), /No autenticado/, name)
  g.__session = a.session
  a.db.prepare("UPDATE users SET role = 'host' WHERE id = ?").run(a.userId)
  for (const [name, data] of requests) await assert.rejects(call(name, data), /No autorizado/, name)
  assert.equal(row(platform, a.id).on, 0)
  assert.equal(a.db.prepare('SELECT COUNT(*) AS n FROM public_contact').get()!.n, 0)

  a.db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(a.userId)
  await call('setPublicPage', { on: true, seen: 0, tenantId: b.id, slug: b.slug })
  assert.deepEqual([row(platform, a.id).on, row(platform, b.id).on], [1, 0])
})

// The time is the version a stale change is judged by: two changes in one millisecond, or a clock set back, must still move it.
test('both versions move on when the clock does not', () => {
  const { platform, a } = restaurants()
  const session = { db: a.db, tenantId: a.id, userId: a.userId }
  setPublicPage(platform, session, { on: true, seen: 0 }, 1000)
  setPublicPage(platform, session, { on: false, seen: 1000 }, 1000)
  assert.equal(row(platform, a.id).at, 1001)
  setPublicPage(platform, session, { on: true, seen: 1001 }, 5)
  assert.equal(row(platform, a.id).at, 1002)

  const at = () => a.db.prepare('SELECT updated_at AS at FROM public_contact').get()!.at
  savePublicContact(a.db, { address: 'uno', phone: '', email: '' }, a.userId, 1000)
  savePublicContact(a.db, { address: 'dos', phone: '', email: '' }, a.userId, 1000)
  assert.equal(at(), 1001)
  savePublicContact(a.db, { address: 'tres', phone: '', email: '' }, a.userId, 5)
  assert.equal(at(), 1002)
})

test('a Seguimiento line that cannot be written leaves the switch as it was', async () => {
  const { platform, a } = restaurants()
  a.db.exec("CREATE TRIGGER no_line BEFORE INSERT ON config_log BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  await assert.rejects(call('setPublicPage', { on: true, seen: 0 }), /disk full/)
  assert.equal(row(platform, a.id).on, 0)
  assert.equal(a.db.isTransaction, false)
})

test('the switch takes a yes or no and the version read, nothing else', () => {
  const { validate } = api.setPublicPage as unknown as { validate: { parse: (input: unknown) => unknown } }
  assert.deepEqual(validate.parse({ on: false, seen: 0, tenantId: 2 }), { on: false, seen: 0 })
  for (const bad of [{ on: 'false', seen: 0 }, { on: 1, seen: 0 }, { seen: 0 }, { on: true }, { on: true, seen: '0' }, { on: true, seen: 1.5 }]) {
    assert.throws(() => validate.parse(bad), JSON.stringify(bad))
  }
})
