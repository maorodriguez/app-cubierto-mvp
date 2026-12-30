import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields, tenantDb } from './helpers.ts'
import { ERR_FORBIDDEN, OPERATIONS, authorizedContext } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { can } from '../src/lib/permissions.ts'
import { DEFAULT_CUSTOMER_FILTERS, toCustomerFilters, hasCustomerFilters } from '../src/lib/customers.ts'
import { customersSearchSchema } from '../src/lib/route-search.ts'
import { createCustomer, getCustomer, listCustomers, searchCustomers, setCustomerBlocked, ERR_NO_CUSTOMER } from '../src/server/customers.ts'
import { createReservation, seatReservation, cancelReservation, updateReservation } from '../src/server/reservations.ts'
import { getBooking, listBookingsByDate } from '../src/server/bookings.ts'
import { listReservationRecords } from '../src/server/reservation-database.ts'
import { normalizeRecordFilters } from '../src/lib/reservation-database.ts'
import { exportCustomersCsv, exportReservationsCsv, searchFromQuery } from '../src/server/export.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19, 2026 10:00 in Bogotá
const BOM = '﻿'
const lines = (csv: string) => csv.replace(BOM, '').trimEnd().split('\r\n')

const make = (db: Db, name: string, phone: string, code = '+57') => {
  const res = createCustomer(db, { name, countryCode: code, phone }, 1, 1000)
  assert.ok(res.ok, JSON.stringify(res))
  return res.customer.id
}
const mark = (db: Db, id: number, reason?: string, userId = 1, now = 5000) => setCustomerBlocked(db, id, { blocked: true, reason }, userId, now)
const unmark = (db: Db, id: number, userId = 1, now = 6000) => setCustomerBlocked(db, id, { blocked: false }, userId, now)
const reserve = (db: Db, customer: Record<string, unknown>, tableId = '5S', over: Record<string, unknown> = {}) =>
  createReservation(db, { customer, date: '2026-10-21', time: '20:00', pax: 2, tableId, origin: 'telefono', ...over }, 1, NOW, TZ)
const row = (db: Db, id: number) => db.prepare('SELECT blocked, blocked_reason AS reason, blocked_at AS at, blocked_by AS by FROM customers WHERE id = ?').get(id) as { blocked: number; reason: string | null; at: number | null; by: number | null }
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

// --- schema ---

test('migration: customers start not blacklisted, the columns reject values outside the constraints', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  assert.deepEqual({ ...row(db, id) }, { blocked: 0, reason: null, at: null, by: null })
  assert.throws(() => db.prepare('UPDATE customers SET blocked = 2 WHERE id = ?').run(id), /CHECK/)
  assert.throws(() => db.prepare('UPDATE customers SET blocked_reason = ? WHERE id = ?').run('x'.repeat(201), id), /CHECK/)
  db.prepare('UPDATE customers SET blocked_reason = ? WHERE id = ?').run('x'.repeat(200), id)
})

// --- the mark ---

test('mark with a reason records who and when and touches nothing else; unmark clears the reason', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  const before = getCustomer(db, id)!
  const on = mark(db, id, '  No se presentó 3 veces ', 2, 5000)
  assert.ok(on.ok)
  assert.deepEqual({ ...row(db, id) }, { blocked: 1, reason: 'No se presentó 3 veces', at: 5000, by: 2 })
  assert.deepEqual({ ...on.customer, blocked: false, blockedReason: null, blockedAt: null, blockedBy: null }, before)
  assert.equal(on.customer.blocked, true)
  assert.equal(on.customer.blockedReason, 'No se presentó 3 veces')
  const off = unmark(db, id, 1, 6000)
  assert.ok(off.ok)
  assert.deepEqual({ ...row(db, id) }, { blocked: 0, reason: null, at: 6000, by: 1 })
})

test('mark without a reason stores none', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  assert.ok(mark(db, id).ok)
  assert.deepEqual({ ...row(db, id) }, { blocked: 1, reason: null, at: 5000, by: 1 })
  assert.ok(mark(db, make(db, 'Luis', '3002222222'), '   ').ok)
  assert.equal((db.prepare("SELECT blocked_reason AS r FROM customers WHERE name = 'Luis'").get() as { r: string | null }).r, null)
})

test('a reason of more than 200 characters is a field error and nothing changes', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  const res = mark(db, id, 'x'.repeat(201))
  assert.ok(!res.ok)
  assert.deepEqual(esFields(res.fields), { reason: 'Máximo 200 caracteres' })
  assert.equal(row(db, id).blocked, 0)
  assert.ok(mark(db, id, 'x'.repeat(200)).ok)
})

test('idempotent: same reason or no reason writes nothing; another reason replaces it; unmarking a clean customer writes nothing', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  assert.ok(unmark(db, id, 1, 4000).ok)
  assert.deepEqual({ ...row(db, id) }, { blocked: 0, reason: null, at: null, by: null })
  mark(db, id, 'Abuso', 1, 5000)
  mark(db, id, 'Abuso', 2, 9000)
  mark(db, id, undefined, 2, 9100)
  assert.deepEqual({ ...row(db, id) }, { blocked: 1, reason: 'Abuso', at: 5000, by: 1 })
  mark(db, id, 'Otro motivo', 2, 9200)
  assert.deepEqual({ ...row(db, id) }, { blocked: 1, reason: 'Otro motivo', at: 9200, by: 2 })
})

test('a customer that does not exist, and a malformed request', () => {
  const db = freshDb()
  assert.deepEqual(mark(db, 999), { ok: false, error: ERR_NO_CUSTOMER })
  const bad = setCustomerBlocked(db, 1, { blocked: 'yes' }, 1)
  assert.ok(!bad.ok)
})

test('the permission is customers: a host cannot change the mark', () => {
  assert.equal(OPERATIONS.setCustomerBlocked, 'customers')
  assert.equal(can('host', OPERATIONS.setCustomerBlocked), false)
  assert.equal(can('admin', OPERATIONS.setCustomerBlocked), true)
})

// --- reservations ---

test('a blacklisted phone cannot book: message with the reason on the phone field, nothing is created', () => {
  const db = freshDb()
  const id = make(db, 'Ana Pétest', '3001111111')
  mark(db, id, 'Maltrato al personal')
  const res = reserve(db, { name: 'Ana Pétest', phone: '300 111 1111' })
  assert.ok(!res.ok)
  assert.equal(es(res.error), 'El cliente está en la lista negra: Maltrato al personal')
  assert.deepEqual(esFields(res.fields), { 'customer.phone': 'El cliente está en la lista negra: Maltrato al personal' })
  assert.equal(count(db, 'bookings'), 0)
  assert.equal(count(db, 'customers'), 1)
})

test('without a reason the message has no reason part', () => {
  const db = freshDb()
  mark(db, make(db, 'Ana', '3001111111'))
  const res = reserve(db, { name: 'Ana', phone: '3001111111' })
  assert.ok(!res.ok)
  assert.equal(es(res.error), 'El cliente está en la lista negra')
})

test('another name with the same dialing code and phone is rejected too; another dialing code is another customer', () => {
  const db = freshDb()
  mark(db, make(db, 'Ana', '3001111111'), 'Abuso')
  const other = reserve(db, { name: 'Pedro Otro', phone: '3001111111' })
  assert.ok(!other.ok)
  assert.equal(es(other.fields?.['customer.phone']), 'El cliente está en la lista negra: Abuso')
  const abroad = reserve(db, { name: 'Ana', countryCode: '+52', phone: '3001111111' })
  assert.ok(abroad.ok)
})

test('removing the mark lets the customer book again', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  mark(db, id, 'Abuso')
  assert.ok(!reserve(db, { name: 'Ana', phone: '3001111111' }).ok)
  unmark(db, id)
  assert.ok(reserve(db, { name: 'Ana', phone: '3001111111' }).ok)
})

test('walk-ins are not affected', () => {
  const db = freshDb()
  mark(db, make(db, 'Ana', '3001111111'))
  const res = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, TZ)
  assert.ok(res.ok)
})

test('no retroactive effect: an upcoming booking of a customer blacklisted later can be edited, seated and cancelled', () => {
  const db = freshDb()
  const a = reserve(db, { name: 'Ana', phone: '3001111111' }, '5S', { date: '2026-10-19', time: '20:00' })
  const b = reserve(db, { name: 'Ana', phone: '3001111111' }, '6S', { date: '2026-10-22' })
  assert.ok(a.ok && b.ok)
  const id = a.ok ? a.reservation.customer!.id : 0
  assert.equal(a.ok && a.reservation.customer?.blocked, false)
  mark(db, id, 'Abuso')
  assert.equal(getBooking(db, b.ok ? b.reservation.id : 0)?.customer?.blocked, true) // badge on reload
  assert.equal(getBooking(db, b.ok ? b.reservation.id : 0)?.status, 'proxima')
  assert.ok(updateReservation(db, b.ok ? b.reservation.id : 0, { date: '2026-10-22', time: '21:00', pax: 2, tableId: '6S', origin: 'telefono' }, 1, NOW, TZ).ok)
  assert.ok(seatReservation(db, { id: a.ok ? a.reservation.id : 0, userId: 1 }, NOW, TZ).ok)
  assert.ok(cancelReservation(db, { id: b.ok ? b.reservation.id : 0, userId: 1 }, NOW).ok)
})

test('the flag reaches the bookings of a day, the suggestions and the bookings database', () => {
  const db = freshDb()
  const ok = reserve(db, { name: 'Ana', phone: '3001111111' })
  assert.ok(ok.ok)
  const id = ok.ok ? ok.reservation.customer!.id : 0
  reserve(db, { name: 'Luis', phone: '3002222222' }, '6S')
  mark(db, id, 'Abuso')
  assert.deepEqual(listBookingsByDate(db, '2026-10-21').map((b) => b.customer?.blocked), [true, false])
  assert.deepEqual(searchCustomers(db, 'an').map((c) => [c.name, c.blocked]).sort(), [['Ana', true]])
  assert.deepEqual(searchCustomers(db, 'lu').map((c) => [c.name, c.blocked]), [['Luis', false]])
  const rec = listReservationRecords(db, normalizeRecordFilters({}), '2026-10-19')
  assert.deepEqual(rec.items.map((r) => [r.customer.name, r.customer.blocked]).sort(), [['Ana', true], ['Luis', false]])
})

// --- filter ---

test('filter: only blacklisted, not blacklisted, combined with the others; total reflects it', () => {
  const db = freshDb()
  const a = make(db, 'Ana', '3001111111')
  make(db, 'Beto', '3002222222')
  const c = make(db, 'Carla', '3003333333')
  mark(db, a)
  mark(db, c)
  setCustomerBlocked(db, c, { blocked: true }, 1)
  db.prepare('UPDATE customers SET vip = 1 WHERE id = ?').run(c)
  const names = (f: Record<string, unknown>) => {
    const page = listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, ...f } as never, '2026-10-19')
    return { names: page.items.map((x) => x.name), total: page.total }
  }
  assert.deepEqual(names({}), { names: ['Ana', 'Beto', 'Carla'], total: 3 })
  assert.deepEqual(names({ blocked: 'blocked' }), { names: ['Ana', 'Carla'], total: 2 })
  assert.deepEqual(names({ blocked: 'no' }), { names: ['Beto'], total: 1 })
  assert.deepEqual(names({ blocked: 'blocked', vip: 'vip' }), { names: ['Carla'], total: 1 })
  assert.deepEqual(names({ blocked: 'blocked', q: 'ana' }), { names: ['Ana'], total: 1 })
})

test('filter in the URL: valid values kept, invalid ignored, counts as a criterion', () => {
  assert.equal(customersSearchSchema.parse({ blocked: 'blocked' }).blocked, 'blocked')
  assert.equal(customersSearchSchema.parse({ blocked: 'no' }).blocked, 'no')
  assert.equal(customersSearchSchema.parse({ blocked: 'maybe' }).blocked, undefined)
  assert.equal(customersSearchSchema.parse({ blocked: true }).blocked, undefined)
  assert.equal(toCustomerFilters({}).blocked, 'all')
  assert.equal(toCustomerFilters({ blocked: 'blocked' }).blocked, 'blocked')
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, blocked: 'no' }), true)
  assert.equal(hasCustomerFilters(DEFAULT_CUSTOMER_FILTERS), false)
})

test('the list rows carry the reason', () => {
  const db = freshDb()
  mark(db, make(db, 'Ana', '3001111111'), 'Abuso')
  const item = listCustomers(db, DEFAULT_CUSTOMER_FILTERS, '2026-10-19').items[0]
  assert.deepEqual({ b: item.blocked, r: item.blockedReason }, { b: true, r: 'Abuso' })
})

// --- export ---

test('customer export: two columns at the end, in both languages, reason neutralized, filter applies', () => {
  const db = freshDb()
  mark(db, make(db, 'Ana', '3001111111'), '=cmd|x')
  make(db, 'Beto', '3002222222')
  const es_ = lines(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv)
  assert.match(es_[0], /;Lista negra;Motivo de lista negra;Etiquetas$/)
  assert.match(es_[1], /^Ana;.*;0;0;;;Sí;'=cmd\|x;$/)
  assert.match(es_[2], /^Beto;.*;0;0;;;No;;$/)
  const en = lines(exportCustomersCsv(db, {}, TZ, 'en', NOW).csv)
  assert.match(en[0], /;Blacklist;Blacklist reason;Tags$/)
  assert.match(en[1], /;Yes;'=cmd\|x;$/)
  const only = lines(exportCustomersCsv(db, searchFromQuery(new URLSearchParams('blocked=blocked')), TZ, 'es', NOW).csv)
  assert.equal(only.length, 2)
  const none = lines(exportCustomersCsv(db, searchFromQuery(new URLSearchParams('blocked=no')), TZ, 'es', NOW).csv)
  assert.equal(none.length, 2)
  assert.match(none[1], /^Beto;/)
})

test('reservation export: yes/no column for a blacklisted customer', () => {
  const db = freshDb()
  const ok = reserve(db, { name: 'Ana', phone: '3001111111' })
  reserve(db, { name: 'Luis', phone: '3002222222' }, '6S')
  assert.ok(ok.ok)
  mark(db, ok.ok ? ok.reservation.customer!.id : 0, 'Abuso')
  const rows = lines(exportReservationsCsv(db, {}, TZ, 'es', NOW).csv)
  assert.match(rows[0], /;Cliente en lista negra$/)
  assert.ok(rows.find((l) => l.includes(';Ana;'))!.endsWith(';Sí'))
  assert.ok(rows.find((l) => l.includes(';Luis;'))!.endsWith(';No'))
  assert.match(lines(exportReservationsCsv(db, {}, TZ, 'en', NOW).csv)[0], /;Customer blacklisted$/)
})

test('a dialing code with leading zeros is the same customer: +057 cannot dodge the blacklist, in any entry point', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  mark(db, id, 'Abuso')
  const dodge = reserve(db, { name: 'Ana', countryCode: '+057', phone: '3001111111' })
  assert.ok(!dodge.ok)
  assert.equal(es(dodge.error), 'El cliente está en la lista negra: Abuso')
  assert.ok(!reserve(db, { name: 'Ana', countryCode: '+0057', phone: '3001111111' }).ok)
  const dup = createCustomer(db, { name: 'Otra', countryCode: '+057', phone: '3001111111' }, 1)
  assert.ok(!dup.ok) // same customer: duplicate phone
  const other = createCustomer(db, { name: 'Luis', countryCode: '+057', phone: '3002222222' }, 1)
  assert.ok(other.ok)
  assert.equal(other.customer.countryCode, '+57') // stored normalized
})

test('permissions for real: no session is "No autenticado", a host "No autorizado", an administrator passes', () => {
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  try {
    const platform = openPlatform(':memory:')
    const t = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: TZ })
    assert.ok(t.ok)
    const db = tenantDb(platform, t.tenant.id)!
    const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@alfa.co'").get() as { id: number }).id
    const h = createUser(platform, t.tenant.id, db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
    assert.ok(h.ok)
    assert.throws(() => authorizedContext(platform, undefined, 'setCustomerBlocked'), new RegExp(ERR_UNAUTHENTICATED))
    assert.throws(() => authorizedContext(platform, createSessionToken(h.user.id, t.tenant.id), 'setCustomerBlocked'), new RegExp(ERR_FORBIDDEN))
    assert.equal(authorizedContext(platform, createSessionToken(adminId, t.tenant.id), 'setCustomerBlocked').role, 'admin')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
