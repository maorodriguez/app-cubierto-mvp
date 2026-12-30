import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freshDb, tenantDb } from './helpers.ts'
import { ROUTE_OPERATIONS } from '../src/server/access.ts'
import { MODULES, can } from '../src/lib/permissions.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { createCustomer } from '../src/server/customers.ts'
import { createReservation, cancelReservation } from '../src/server/reservations.ts'
import { EXPORT_MAX_ROWS, exportCustomersCsv, exportMetricsCsv, exportReservationsCsv, searchFromQuery } from '../src/server/export.ts'
import { csvResponse, exportContext, exportResponse } from '../src/server/export-http.ts'
import { listCustomers } from '../src/server/customers.ts'
import { toCustomerFilters } from '../src/lib/customers.ts'
import { getMetricRows } from '../src/server/metrics.ts'
import { resolvePeriod, summary } from '../src/lib/metrics.ts'
import { BookingStatus, BookingType, TenantStatus } from '../src/lib/stored-values.ts'
import { setTenantStatus } from '../src/server/tenants.ts'
import { setUserActive } from '../src/server/tenant-users.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 20, 0, 30) // Monday Oct 19, 2026 19:30 in Bogotá
const BOM = '﻿'
const lines = (csv: string) => csv.replace(BOM, '').trimEnd().split('\r\n')

const customer = (db: ReturnType<typeof freshDb>, name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const res = createCustomer(db, { name, countryCode: '+57', phone, ...extra }, 1, 1000)
  assert.ok(res.ok, JSON.stringify(res))
}
const book = (db: ReturnType<typeof freshDb>, over: Record<string, unknown> = {}) => {
  const res = createReservation(db, { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: '2026-10-23', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}

// --- customers ---

test('formula protection: the apostrophe is only in the file, never in the stored notes or on the screen', () => {
  const db = freshDb()
  const notes = 'sin gluten, =1+1\n-2'
  customer(db, 'Ana', '3000000001', { notes })
  assert.ok(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv.includes("\"sin gluten,' =1+1\n'-2\""))
  assert.equal((db.prepare('SELECT notes FROM customers').get() as { notes: string }).notes, notes)
  assert.equal(listCustomers(db, toCustomerFilters({}), '2026-10-19').items[0].notes, notes)
})

test('customers: header, rows and all pages, in the order of the screen', () => {
  const db = freshDb()
  for (let i = 0; i < 30; i++) customer(db, `Cliente ${String(i).padStart(2, '0')}`, `30000000${String(i).padStart(2, '0')}`, { vip: i % 2 === 0 })
  const all = exportCustomersCsv(db, {}, TZ, 'es', NOW)
  assert.equal(all.filename, 'customers-2026-10-19.csv')
  assert.equal(all.truncated, false)
  assert.equal(all.csv.startsWith(BOM), true)
  assert.equal(lines(all.csv).length, 31) // header + 30 customers (more than a page of 25)
  assert.equal(lines(all.csv)[0], 'Nombre;Código de país;Teléfono;Correo;Mes de cumpleaños;Día de cumpleaños;VIP;Notas;Reservas;Llegó;Última;Próxima;Lista negra;Motivo de lista negra;Etiquetas')
  const vip = exportCustomersCsv(db, { vip: 'vip' }, TZ, 'es', NOW)
  assert.equal(lines(vip.csv).length, 16) // header + 15 VIP, not just the first page
  assert.ok(lines(vip.csv).slice(1).every((l) => l.includes(';Sí;')))
})

test('customers: the criteria of the request narrow the file, invalid ones are ignored', () => {
  const db = freshDb()
  customer(db, 'María Mótest', '3000000001', { email: 'm@x.co' })
  customer(db, 'Pedro Test', '3000000002')
  const q = exportCustomersCsv(db, searchFromQuery(new URLSearchParams('q=maria')), TZ, 'es', NOW)
  assert.equal(lines(q.csv).length, 2)
  assert.match(lines(q.csv)[1], /^María Mótest;/)
  const withEmail = exportCustomersCsv(db, searchFromQuery(new URLSearchParams('email=with')), TZ, 'es', NOW)
  assert.equal(lines(withEmail.csv).length, 2)
  const garbage = exportCustomersCsv(db, searchFromQuery(new URLSearchParams('vip=zzz&sort=nope&page=abc&email=x')), TZ, 'es', NOW)
  assert.equal(lines(garbage.csv).length, 3) // everything
})

test('customers: language of the user for header and yes/no, birthday as month and day numbers', () => {
  const db = freshDb()
  customer(db, 'Ana', '3000000001', { vip: true, birthday: '03-14' })
  const en = exportCustomersCsv(db, {}, TZ, 'en', NOW)
  assert.equal(lines(en.csv)[0], 'Name;Country code;Phone;Email;Birthday month;Birthday day;VIP;Notes;Bookings;Arrived;Last;Next;Blacklist;Blacklist reason;Tags')
  assert.equal(lines(en.csv)[1], 'Ana;57;3000000001;;3;14;Yes;;0;0;;;No;;')
  assert.equal(lines(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv)[1], 'Ana;57;3000000001;;3;14;Sí;;0;0;;;No;;')
})

test('customers: special characters and a formula-like name', () => {
  const db = freshDb()
  customer(db, '=HYPERLINK("http://x","click")', '3000000001')
  customer(db, 'Ñandú, "el" Grande', '3000000002', { notes: 'línea 1' })
  const csv = exportCustomersCsv(db, {}, TZ, 'es', NOW).csv
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"",""click"")"`))
  assert.ok(csv.includes('"Ñandú, ""el"" Grande"'))
})

test('the cap truncates and says so', () => {
  const db = freshDb()
  for (let i = 0; i < 5; i++) customer(db, `Cliente ${i}`, `300000000${i}`)
  const capped = exportCustomersCsv(db, {}, TZ, 'es', NOW, 3)
  assert.equal(capped.truncated, true)
  assert.equal(lines(capped.csv).length, 4)
  assert.equal(exportCustomersCsv(db, {}, TZ, 'es', NOW, 5).truncated, false)
  assert.equal(EXPORT_MAX_ROWS, 50_000)
})

// --- reservations ---

test('reservations: columns, most recent first and every page', () => {
  const db = freshDb()
  const tables = ['1S', '2S', '3S', '5S', '6S', '7S', '11S', '12S']
  const first = book(db, { date: '2026-10-23', time: '20:00', tableId: '5S', notes: 'Ventana, por favor' })
  for (let i = 0; i < 29; i++) book(db, { customer: { name: `Cliente ${i}`, countryCode: '+57', phone: `31000000${String(i).padStart(2, '0')}` }, date: '2026-10-2' + (4 + (i % 5)), time: '1' + (i % 8) + ':00', tableId: tables[i % 8] })
  const file = exportReservationsCsv(db, {}, TZ, 'es', NOW)
  assert.equal(file.filename, 'reservations-2026-10-19.csv')
  assert.equal(lines(file.csv).length, 31) // header + 30
  assert.equal(lines(file.csv)[0], 'Fecha;Hora;Personas;Mesa;Zona;Estado;Origen;Cliente;Código de país;Teléfono;Correo;Mes de cumpleaños;Día de cumpleaños;Notas;Creada;Creada por;Cliente en lista negra')
  const dates = lines(file.csv).slice(1).map((l) => l.slice(0, 10))
  assert.deepEqual(dates, [...dates].sort().reverse())
  const mine = lines(file.csv).find((l) => l.includes('Ventana'))!
  assert.match(mine, /^2026-10-23;20:00;2;5S;Salón Principal;Próxima;teléfono;Ana Pétest;57;3001234567;;;;Ventana, por favor;2026-10-19 19:30;a@x\.co;No$/)
  assert.ok(first > 0)
})

test('reservations: filters (status, zone, dates, people) and language', () => {
  const db = freshDb()
  const a = book(db, { tableId: '5S', pax: 2 })
  book(db, { tableId: '1J', pax: 2, time: '12:00' })
  book(db, { tableId: '11S', pax: 6, time: '14:00' })
  assert.ok(cancelReservation(db, { id: a, userId: 1 }, NOW).ok)
  const rows = (query: string, locale: 'es' | 'en' = 'es') => lines(exportReservationsCsv(db, searchFromQuery(new URLSearchParams(query)), TZ, locale, NOW).csv).length - 1
  assert.equal(rows(''), 3)
  assert.equal(rows('status=cancelled'), 1)
  assert.equal(rows('zone=3'), 1) // terrace
  assert.equal(rows('min=4'), 1)
  assert.equal(rows('from=2026-10-24'), 0)
  assert.equal(rows('from=2026-10-30&to=2026-10-01'), 3) // incoherent pair ignored
  const en = lines(exportReservationsCsv(db, searchFromQuery(new URLSearchParams('status=cancelled')), TZ, 'en', NOW).csv)
  assert.equal(en[0].split(';')[5], 'Status')
  assert.match(en[1], /;Cancelled;phone;/)
})

test('customers and reservations: a formula after a comma in a name or a note stays text', () => {
  const db = freshDb()
  book(db, { customer: { name: 'Ana,=1+1,x', countryCode: '+57', phone: '3009999999' }, notes: 'ok,=2+2' })
  for (const csv of [exportCustomersCsv(db, {}, TZ, 'es', NOW).csv, exportReservationsCsv(db, {}, TZ, 'es', NOW).csv]) assert.doesNotMatch(csv, /,=/)
  assert.ok(exportReservationsCsv(db, {}, TZ, 'es', NOW).csv.includes(";Ana,'=1+1,x;"))
})

test('reservations: a formula-like customer name and a note with a line break', () => {
  const db = freshDb()
  book(db, { customer: { name: '@cmd|calc', countryCode: '+57', phone: '3009999999' }, notes: 'a\nb' })
  const csv = exportReservationsCsv(db, {}, TZ, 'es', NOW).csv
  assert.ok(csv.includes(";'@cmd|calc;"))
  assert.ok(csv.includes('"a\nb"'))
})

// --- permissions and routes ---

const dirs: string[] = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

function twoTenants() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  dirs.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: TZ }
  const a = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, cfg)
  const b = createTenant(platform, { name: 'Beta', adminEmail: 'admin@beta.co', adminPassword: 'secreto123' }, cfg)
  assert.ok(a.ok && b.ok)
  if (!a.ok || !b.ok) throw new Error('unreachable')
  const dbA = tenantDb(platform, a.tenant.id)!
  const dbB = tenantDb(platform, b.tenant.id)!
  const idOf = (db: typeof dbA, email: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number }).id
  const h = createUser(platform, a.tenant.id, dbA, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(h.ok)
  createCustomer(dbA, { name: 'Cliente de Alfa', countryCode: '+57', phone: '3000000001' }, idOf(dbA, 'admin@alfa.co'), 1)
  createCustomer(dbB, { name: 'Cliente de Beta', countryCode: '+57', phone: '3000000002' }, idOf(dbB, 'admin@beta.co'), 1)
  const req = (token?: string) => new Request('http://x/api/export/customers', { headers: token ? { cookie: `session=${token}` } : {} })
  return {
    platform,
    req,
    dbA,
    tenantA: a.tenant.id,
    adminA: createSessionToken(idOf(dbA, 'admin@alfa.co'), a.tenant.id),
    adminB: createSessionToken(idOf(dbB, 'admin@beta.co'), b.tenant.id),
    hostA: createSessionToken(h.ok ? h.user.id : 0, a.tenant.id),
  }
}

test('without session: 401; host without the customers permission: 403; admin: allowed', () => {
  const s = twoTenants()
  const none = exportContext(s.platform, s.req(), 'exportCustomers')
  assert.ok('response' in none && none.response.status === 401)
  const host = exportContext(s.platform, s.req(s.hostA), 'exportReservations')
  assert.ok('response' in host && host.response.status === 403)
  assert.ok('ctx' in exportContext(s.platform, s.req(s.adminA), 'exportCustomers'))
  assert.equal(can('host', ROUTE_OPERATIONS.exportCustomers), false)
})

test('an export only contains the data of the restaurant of the session, whichever token asks', async () => {
  const s = twoTenants()
  const alfa = await exportResponse(s.platform, s.req(s.adminA), 'exportCustomers').text()
  const beta = await exportResponse(s.platform, s.req(s.adminB), 'exportCustomers').text()
  assert.ok(alfa.includes('Cliente de Alfa') && !alfa.includes('Cliente de Beta'))
  assert.ok(beta.includes('Cliente de Beta') && !beta.includes('Cliente de Alfa'))
  const auth = exportContext(s.platform, s.req(s.adminB), 'exportCustomers')
  assert.ok('ctx' in auth && auth.ctx.tenantId !== s.tenantA)
})

test('a suspended restaurant, a deactivated user and a tampered token get 401 from the handler', () => {
  const s = twoTenants()
  assert.equal(exportResponse(s.platform, s.req(`${s.adminA}x`), 'exportCustomers').status, 401)
  assert.equal(exportResponse(s.platform, s.req(s.adminA), 'exportCustomers').status, 200)
  setTenantStatus(s.platform, s.tenantA, TenantStatus.suspended)
  assert.equal(exportResponse(s.platform, s.req(s.adminA), 'exportReservations').status, 401)
  setTenantStatus(s.platform, s.tenantA, TenantStatus.active)
  const other = createUser(s.platform, s.tenantA, s.dbA, { email: 'otro@alfa.co', password: 'clave12345', role: 'admin' })
  assert.ok(other.ok)
  const token = createSessionToken(other.ok ? other.user.id : 0, s.tenantA)
  assert.equal(exportResponse(s.platform, s.req(token), 'exportCustomers').status, 200)
  setUserActive(s.dbA, other.ok ? other.user.id : 0, false)
  assert.equal(exportResponse(s.platform, s.req(token), 'exportCustomers').status, 401)
})

test('the handler answers 403 to a host and does not read data', () => {
  const s = twoTenants()
  const res = exportResponse(s.platform, s.req(s.hostA), 'exportCustomers')
  assert.equal(res.status, 403)
  assert.equal(res.headers.get('Content-Type'), 'text/plain; charset=utf-8')
})

test('the response is a download with the right headers and flags truncation', async () => {
  const db = freshDb()
  customer(db, 'Ana', '3000000001')
  const ok = csvResponse(exportCustomersCsv(db, {}, TZ, 'es', NOW))
  assert.equal(ok.headers.get('Content-Type'), 'text/csv; charset=utf-8')
  assert.equal(ok.headers.get('Content-Disposition'), 'attachment; filename="customers-2026-10-19.csv"')
  assert.equal(ok.headers.get('Cache-Control'), 'no-store')
  assert.equal(ok.headers.get('X-Export-Truncated'), null)
  assert.deepEqual([...new Uint8Array(await ok.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]) // UTF-8 byte-order mark
  customer(db, 'Luis', '3000000002')
  assert.equal(csvResponse(exportCustomersCsv(db, {}, TZ, 'es', NOW, 1)).headers.get('X-Export-Truncated'), '1')
})

test('every export route declares its permission and checks it under its own name', () => {
  const dir = 'src/routes/api/export'
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'))
  assert.deepEqual(files.sort(), ['customers.ts', 'metrics.ts', 'reservations.ts', 'surveys.ts'])
  for (const f of files) {
    const body = readFileSync(`${dir}/${f}`, 'utf8')
    const name = /exportResponse\(platformDb\(\), request, '(\w+)'\)/.exec(body)?.[1]
    assert.ok(name && name in ROUTE_OPERATIONS, `${f} no declara su permiso`)
    assert.equal(name.toLowerCase(), `export${f.replace('.ts', '')}`) // or one address would serve another export's rows
    assert.ok(!/tryTenantContext/.test(body), `${f} resuelve el contexto sin permiso`)
  }
  for (const m of MODULES) assert.ok(m.capability)
  assert.deepEqual(Object.keys(ROUTE_OPERATIONS).sort(), ['exportCustomers', 'exportMetrics', 'exportReservations', 'exportSurveys'])
})

test('sort and birthday criteria give the same order and rows as the screen', () => {
  const db = freshDb()
  customer(db, 'Beto', '3000000001', { birthday: '10-05' })
  customer(db, 'Ana', '3000000002', { birthday: '03-14' })
  customer(db, 'Carla', '3000000003')
  book(db, { customer: { name: 'Carla', countryCode: '+57', phone: '3000000003' }, tableId: '5S' })
  book(db, { customer: { name: 'Carla', countryCode: '+57', phone: '3000000003' }, tableId: '6S', time: '14:00' })
  book(db, { customer: { name: 'Beto', countryCode: '+57', phone: '3000000001' }, tableId: '7S' })
  const names = (query: string) => lines(exportCustomersCsv(db, searchFromQuery(new URLSearchParams(query)), TZ, 'es', NOW).csv).slice(1).map((l) => l.split(';')[0])
  const screen = (f: Record<string, unknown>) => listCustomers(db, { q: '', vip: 'all', email: 'all', birthday: false, sort: 'name', page: 1, ...f } as never, '2026-10-19').items.map((c) => c.name)
  assert.deepEqual(names(''), screen({}))
  assert.deepEqual(names('sort=bookings'), screen({ sort: 'bookings' }))
  assert.deepEqual(names('sort=last'), screen({ sort: 'last' }))
  assert.deepEqual(names('birthday=true'), screen({ birthday: true })) // today is in October
  assert.deepEqual(names('birthday=true'), ['Beto'])
})

test('query numbers: only plain digits count, the rest is ignored like on the screen', () => {
  assert.deepEqual(searchFromQuery(new URLSearchParams('zone=3&min=0x10&max=1e1&page=-2&birthday=yes&origin=constructor')), { zone: 3, min: '0x10', max: '1e1', page: '-2', birthday: undefined, origin: 'constructor' })
  const db = freshDb()
  book(db)
  const rows = (q: string) => lines(exportReservationsCsv(db, searchFromQuery(new URLSearchParams(q)), TZ, 'es', NOW).csv).length - 1
  assert.equal(rows('min=0x10'), 1) // not read as 16 people
  assert.equal(rows('origin=constructor'), 1) // not a real origin: ignored, not an empty file
  assert.equal(rows('__proto__=x&constructor=y'), 1)
})

test('birthday is two plain numbers in both languages, empty without one', () => {
  const db = freshDb()
  customer(db, 'Ana', '3000000001', { birthday: '03-04' })
  customer(db, 'Beto', '3000000002')
  for (const locale of ['es', 'en'] as const) {
    const rows = lines(exportCustomersCsv(db, {}, TZ, locale, NOW).csv).slice(1)
    assert.match(rows[0], /^Ana;57;3000000001;;3;4;/) // never "03/04", which reads as March 4 or April 3 depending on the spreadsheet
    assert.match(rows[1], /^Beto;57;3000000002;;;;/)
  }
})

// --- metrics ---

const put = (db: ReturnType<typeof freshDb>, date: string, over: { type?: string; status?: string; origin?: string | null; pax?: number } = {}) => {
  const { type = BookingType.reservation, status = BookingStatus.upcoming, pax = 2 } = over
  const origin = over.origin !== undefined ? over.origin : type === BookingType.walkIn ? null : 'telefono'
  db.prepare("INSERT INTO bookings (type, date, time, pax, table_id, status, origin, created_at, created_by, updated_at, finished_at, seated_at) VALUES (?, ?, '20:00', ?, '5S', ?, ?, 0, 1, 0, ?, ?)").run(type, date, pax, status, origin, status === BookingStatus.finished ? 1 : null, status === BookingStatus.seated ? 1 : null)
}
const metrics = (db: ReturnType<typeof freshDb>, query = '', locale: 'es' | 'en' = 'es', now = NOW) => exportMetricsCsv(db, searchFromQuery(new URLSearchParams(query)), TZ, locale, now)
const data = (db: ReturnType<typeof freshDb>, query = '') => lines(metrics(db, query).csv).slice(1)

test('metrics: grouped rows in the order of the query, adding up to the screen, with no personal data', () => {
  const db = freshDb()
  book(db, { time: '12:00', tableId: '5S', pax: 2 })
  book(db, { time: '20:00', tableId: '6S', pax: 3 })
  db.prepare('UPDATE bookings SET status = ?, finished_at = 1').run(BookingStatus.finished)
  put(db, '2026-10-23', { status: BookingStatus.cancelled, origin: 'web', pax: 4 })
  put(db, '2026-10-23', { type: BookingType.walkIn, status: BookingStatus.seated, pax: 1 })
  const csv = metrics(db, 'segment=general').csv
  assert.deepEqual(lines(csv), [
    'Fecha;Tipo;Estado;Origen;Cantidad;Personas',
    '2026-10-23;Reserva;Cancelada;web;1;4',
    '2026-10-23;Reserva;Finalizada;teléfono;2;5',
    '2026-10-23;Walk-in;Sentada;;1;1',
  ])
  assert.ok(csv.startsWith(BOM) && csv.endsWith('\r\n'))
  assert.doesNotMatch(csv, /Ana|3001234567/)
  const period = resolvePeriod({}, '2026-10-19')
  const s = summary(getMetricRows(db, period, TZ).rows, '2026-10-19')
  const total = (col: number) => data(db, 'segment=general').reduce((n, l) => n + Number(l.split(';')[col]), 0)
  assert.equal(total(4), s.reservation.total.bookings + s.walkIn.total.bookings)
  assert.equal(total(5), s.reservation.total.people + s.walkIn.total.people)
  assert.equal(lines(metrics(db, 'segment=general', 'en').csv)[0], 'Date;Type;Status;Origin;Count;People')
  assert.equal(lines(metrics(db, 'segment=general', 'en').csv)[3], '2026-10-23;Walk-in;Seated;;1;1')
})

test('metrics: an upcoming booking before the restaurant\'s today is a no-show', () => {
  const db = freshDb()
  for (const d of ['2026-10-18', '2026-10-19', '2026-10-20']) put(db, d)
  // NOW is Oct 20 in UTC and still Oct 19 in Bogotá.
  assert.deepEqual(data(db).map((l) => l.split(';')[2]), ['No llegó', 'Próxima', 'Próxima'])
  assert.deepEqual(lines(metrics(db, '', 'en').csv).slice(1).map((l) => l.split(';')[2]), ['No-show', 'Upcoming', 'Upcoming'])
})

test('metrics: the default year and the no-show follow the restaurant\'s date across New Year', () => {
  const db = freshDb()
  put(db, '2026-12-31')
  put(db, '2027-01-02')
  const newYearUtc = Date.UTC(2027, 0, 1, 2) // still Dec 31, 2026 21:00 in Bogotá
  const file = metrics(db, '', 'es', newYearUtc)
  assert.equal(file.filename, 'metrics-bookings-2026-01-01_2026-12-31.csv')
  assert.deepEqual(lines(file.csv).slice(1), ['2026-12-31;Reserva;Próxima;teléfono;1;2'])
})

test('metrics: every value is in the user\'s language', () => {
  const db = freshDb()
  put(db, '2026-10-01', { status: BookingStatus.cancelled })
  put(db, '2026-10-02', { status: BookingStatus.finished, origin: 'restaurante' })
  put(db, '2026-10-03', { status: BookingStatus.seated, origin: 'web' })
  assert.deepEqual(lines(metrics(db, '', 'en').csv).slice(1), [
    '2026-10-01;Booking;Cancelled;phone;1;2',
    '2026-10-02;Booking;Finished;restaurant;1;2',
    '2026-10-03;Booking;Seated;web;1;2',
  ])
})

test('metrics: year, range, segment and status filter the rows; the unit and invalid values do not', () => {
  const db = freshDb()
  put(db, '2025-05-01', { status: BookingStatus.finished })
  put(db, '2026-10-01', { status: BookingStatus.finished })
  put(db, '2026-10-10', { status: BookingStatus.cancelled })
  put(db, '2026-10-12')
  put(db, '2026-10-21')
  put(db, '2026-10-15', { type: BookingType.walkIn, status: BookingStatus.seated })
  const dates = (q: string) => data(db, q).map((l) => l.slice(0, 10))
  const year = ['2026-10-01', '2026-10-10', '2026-10-12', '2026-10-21']
  assert.deepEqual(dates(''), year)
  assert.deepEqual(dates('year=2025'), ['2025-05-01'])
  assert.deepEqual(dates('from=2026-10-10&to=2026-10-12'), ['2026-10-10', '2026-10-12'])
  for (const q of ['from=2026-10-10', 'to=2026-10-10', 'from=2026-10-12&to=2026-10-10', 'from=2025-01-01&to=2026-10-10', 'year=abc&segment=x&status=y&from=zz&to=zz']) assert.deepEqual(dates(q), year, q)
  assert.deepEqual(dates('segment=walkin'), ['2026-10-15'])
  assert.deepEqual(dates('segment=general'), ['2026-10-01', '2026-10-10', '2026-10-12', '2026-10-15', '2026-10-21'])
  assert.deepEqual(dates('status=total'), year)
  assert.deepEqual(dates('status=effective'), ['2026-10-01'])
  assert.deepEqual(dates('status=cancelled'), ['2026-10-10'])
  assert.deepEqual(dates('status=noShow'), ['2026-10-12'])
  assert.deepEqual(dates('status=pending'), ['2026-10-21'])
  assert.equal(metrics(db, 'unit=people').csv, metrics(db).csv)
  assert.equal(metrics(db).filename, 'metrics-bookings-2026-01-01_2026-12-31.csv')
  assert.equal(metrics(db, 'segment=walkin&from=2026-10-01&to=2026-10-15').filename, 'metrics-walkin-2026-10-01_2026-10-15.csv')
  assert.equal(metrics(db, 'segment=general&year=2025').filename, 'metrics-general-2025-01-01_2025-12-31.csv')
  assert.equal(metrics(db, 'segment=../../x&from="x').filename, 'metrics-bookings-2026-01-01_2026-12-31.csv')
  for (const q of ['year=2024', 'segment=walkin&status=cancelled']) assert.equal(lines(metrics(db, q).csv).length, 1, q)
})

test('metrics: a large year is never cut', () => {
  const db = freshDb()
  db.exec('BEGIN')
  for (let i = 0; i < EXPORT_MAX_ROWS + 10; i++) put(db, '2026-03-01')
  db.exec('COMMIT')
  const file = metrics(db)
  assert.equal(file.truncated, false)
  assert.equal(data(db)[0], `2026-03-01;Reserva;No llegó;teléfono;${EXPORT_MAX_ROWS + 10};${2 * (EXPORT_MAX_ROWS + 10)}`)
})

test('metrics: more than 100 combinations are all written and nothing is flagged as cut', () => {
  const db = freshDb()
  for (let day = 1; day <= 28; day++) {
    const date = `2026-02-${String(day).padStart(2, '0')}`
    // finished and cancelled only: the database allows one seated booking per table
    for (const status of [BookingStatus.finished, BookingStatus.cancelled]) for (const origin of ['telefono', 'web']) put(db, date, { status, origin })
  }
  const file = metrics(db)
  assert.ok(lines(file.csv).length - 1 > 100)
  assert.equal(lines(file.csv).length - 1, getMetricRows(db, resolvePeriod({}, '2026-10-19'), TZ).rows.length)
  assert.equal(csvResponse(file).headers.get('X-Export-Truncated'), null)
})

test('metrics: the handler serves only the administrator of that restaurant', async () => {
  const s = twoTenants()
  const dbB = tenantDb(s.platform, s.tenantA + 1)!
  const year = Number(new Date().getUTCFullYear())
  put(s.dbA, `${year}-06-15`, { pax: 7 })
  put(dbB, `${year}-06-15`, { pax: 9 })
  const get = (token?: string, query = '') => exportResponse(s.platform, new Request(`http://x/api/export/metrics?year=${year}${query}`, { headers: token ? { cookie: `session=${token}` } : {} }), 'exportMetrics')
  assert.equal(get().status, 401)
  assert.equal(get(s.hostA).status, 403)
  const ok = get(s.adminA)
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('Content-Type'), 'text/csv; charset=utf-8')
  assert.equal(ok.headers.get('Content-Disposition'), `attachment; filename="metrics-bookings-${year}-01-01_${year}-12-31.csv"`)
  assert.equal(ok.headers.get('Cache-Control'), 'no-store')
  const alfa = await get(s.adminA, `&tenant=${s.tenantA + 1}`).text()
  assert.match(alfa, /;1;7\r\n$/)
  assert.match(await get(s.adminB).text(), /;1;9\r\n$/)
  setTenantStatus(s.platform, s.tenantA, TenantStatus.suspended)
  assert.equal(get(s.adminA).status, 401)
})

test('a failed export answers 500 in the user\'s language, without the database message, and logs it', async (t) => {
  const s = twoTenants()
  const log = t.mock.method(console, 'error', () => {})
  s.dbA.exec('PRAGMA foreign_keys = OFF; DROP TABLE bookings')
  for (const operation of ['exportMetrics', 'exportReservations', 'exportCustomers'] as const) {
    const res = exportResponse(s.platform, s.req(s.adminA), operation)
    assert.equal(res.status, 500, operation)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    assert.equal(res.headers.get('Content-Type'), 'text/plain; charset=utf-8')
    assert.equal(await res.text(), 'No se pudo generar el archivo. Inténtalo más tarde')
    assert.match(String(log.mock.calls.at(-1)!.arguments[0]), new RegExp(`^\\[export\\] ${operation}: .*bookings`))
  }
})

test('a failed export answers in English to an English user', async (t) => {
  const s = twoTenants()
  t.mock.method(console, 'error', () => {})
  s.dbA.exec("UPDATE users SET locale = 'en'; PRAGMA foreign_keys = OFF; DROP TABLE bookings")
  const res = exportResponse(s.platform, s.req(s.adminA), 'exportMetrics')
  assert.equal(res.status, 500)
  assert.equal(await res.text(), 'The file could not be created. Try again later')
})
