import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { customersSearchSchema, eventsSearchSchema, metricsSearchSchema, reservationsSearchSchema, settingsSearchSchema } from '../src/lib/route-search.ts'

// `.catch(undefined)` leaves the key with an undefined value; compare what would actually reach the URL.
const defined = (o: object) => JSON.parse(JSON.stringify(o))

test('reservations: zone, date and view in English; invalid or unknown values are ignored', () => {
  assert.deepEqual(reservationsSearchSchema.parse({ zone: 2, date: '2026-10-21', view: 'timeline' }), { zone: 2, date: '2026-10-21', view: 'timeline' })
  for (const view of ['map', 'list', 'timeline']) assert.equal(reservationsSearchSchema.parse({ view }).view, view)
  assert.deepEqual(defined(reservationsSearchSchema.parse({ zone: 'x', date: '2026-02-30', view: 'grid' })), {})
})

test('reservations: only `collapsed` folds the panel; any other value is ignored', () => {
  assert.equal(reservationsSearchSchema.parse({ panel: 'collapsed' }).panel, 'collapsed')
  for (const panel of ['open', 'closed', '', true, 1]) assert.equal(reservationsSearchSchema.parse({ panel }).panel, undefined)
})

test('reservations: former Spanish parameters and values are ignored', () => {
  assert.deepEqual(defined(reservationsSearchSchema.parse({ zona: 2, fecha: '2026-10-21', vista: 'lista' })), {})
  assert.equal(reservationsSearchSchema.parse({ view: 'lista' }).view, undefined)
  assert.equal(reservationsSearchSchema.parse({ view: 'cronologia' }).view, undefined)
})

test('customers: every parameter in English and its valid values', () => {
  const ok = { q: 'ana', vip: 'vip', email: 'without', birthday: true, sort: 'last', page: 2, customer: 7 }
  assert.deepEqual(customersSearchSchema.parse(ok), ok)
  for (const email of ['with', 'without']) assert.equal(customersSearchSchema.parse({ email }).email, email)
  for (const sort of ['bookings', 'last']) assert.equal(customersSearchSchema.parse({ sort }).sort, sort)
  const records = { view: 'bookings', from: '2026-10-01', to: '2026-10-15', status: 'seated', zone: 1, table: 'T1', origin: 'phone', min: 2, max: 4 }
  assert.deepEqual(customersSearchSchema.parse(records), records)
})

test('customers: invalid values and former Spanish names are ignored', () => {
  assert.deepEqual(defined(customersSearchSchema.parse({ vip: 'maybe', email: 'con', sort: 'ultima', page: 0, birthday: false, view: 'reservas' })), {})
  assert.deepEqual(defined(customersSearchSchema.parse({ correo: 'con', cumple: true, orden: 'ultima', pagina: 2, cliente: 7, vista: 'reservas', desde: '2026-10-01', hasta: '2026-10-02', estado: 'sentada', zona: 1, mesa: 'T1', origen: 'web' })), {})
})

test('metrics: year, range, segment, unit and status in English', () => {
  const ok = { year: 2026, from: '2026-01-01', to: '2026-03-01', segment: 'walkin', unit: 'people', status: 'noShow' }
  assert.deepEqual(metricsSearchSchema.parse(ok), ok)
  for (const status of ['total', 'effective', 'cancelled', 'noShow', 'pending']) assert.equal(metricsSearchSchema.parse({ status }).status, status)
  for (const segment of ['bookings', 'walkin', 'general']) assert.equal(metricsSearchSchema.parse({ segment }).segment, segment)
  for (const unit of ['bookings', 'people']) assert.equal(metricsSearchSchema.parse({ unit }).unit, unit)
})

test('metrics: invalid values and former Spanish names are ignored', () => {
  assert.deepEqual(defined(metricsSearchSchema.parse({ segment: 'reservas', unit: 'personas', status: 'noLlegaron', year: 'x' })), {})
  assert.deepEqual(defined(metricsSearchSchema.parse({ anio: 2026, desde: '2026-01-01', hasta: '2026-02-01', segmento: 'walkin', unidad: 'personas', estado: 'totales' })), {})
})

test('routes: only the English paths exist and the former Spanish ones are gone', () => {
  const tree = readFileSync('src/routeTree.gen.ts', 'utf8')
  const paths = new Set([...tree.matchAll(/^\s+path: '([^']+)'/gm)].map((m) => m[1]))
  for (const p of ['/reservations', '/customers', '/events', '/metrics', '/surveys', '/settings', '/updates', '/platform', '/platform/login', '/platform/restaurants/$id'])
    assert.ok(paths.has(p) || tree.includes(`'${p}'`), p)
  for (const old of ['reservas', 'usuarios', 'eventos', 'metricas', 'encuestas', 'configuracion', 'novedades', 'plataforma', 'restaurantes'])
    assert.ok(!new RegExp(`['/.]${old}\\b`).test(tree), `old route ${old}`)
  const files = readdirSync('src/routes')
  assert.ok(files.every((f) => !/reservas|usuarios|eventos|metricas|encuestas|configuracion|novedades|plataforma/.test(f)), files.join(', '))
})

test('settings: tab in English; the former Spanish values and name are ignored', () => {
  for (const tab of ['information', 'tracking', 'sessions']) assert.equal(settingsSearchSchema.parse({ tab }).tab, tab)
  assert.equal(settingsSearchSchema.parse({ tab: 'seguimiento' }).tab, undefined)
  assert.equal(settingsSearchSchema.parse({ tab: 'informacion' }).tab, undefined)
})

test('events: day, search, filter and page; invalid values and Spanish names are ignored', () => {
  const ok = { date: '2028-02-29', q: 'cena', status: 'inactive', page: 2 }
  assert.deepEqual(eventsSearchSchema.parse(ok), ok)
  assert.equal(eventsSearchSchema.parse({ status: 'active' }).status, 'active')
  assert.deepEqual(defined(eventsSearchSchema.parse({ date: '2027-02-29', q: 'x'.repeat(101), status: 'all', page: 0 })), {})
  assert.deepEqual(defined(eventsSearchSchema.parse({ fecha: '2026-10-21', buscar: 'a', estado: 'activos', pagina: 2 })), {})
})

test('events: the selected day is between the years 2000 and 2100', () => {
  for (const date of ['2000-01-01', '2100-12-31']) assert.equal(eventsSearchSchema.parse({ date }).date, date)
  for (const date of ['1999-12-31', '2101-01-01', '9999-12-01', '9999-12-31', '0000-01-01']) assert.equal(eventsSearchSchema.parse({ date }).date, undefined, date)
})
