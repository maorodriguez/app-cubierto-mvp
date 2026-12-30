import { platform, restaurant, booking, link, NOW, TZ } from './survey-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCustomer, listCustomers, searchCustomers } from '../src/server/customers.ts'
import { exportCustomersCsv, exportReservationsCsv, searchFromQuery } from '../src/server/export.ts'
import { listReservationRecords } from '../src/server/reservation-database.ts'
import { listSurveys } from '../src/server/survey-list.ts'
import { DEFAULT_CUSTOMER_FILTERS } from '../src/lib/customers.ts'
import { DEFAULT_RECORD_FILTERS } from '../src/lib/reservation-database.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'

const h = restaurant('indicativo')
const bookingId = booking(h)
link(h, bookingId)
h.db.prepare("UPDATE customers SET name = 'Ana Prueba', phone = '3001234567', search = 'ana prueba 3001234567' WHERE id = (SELECT customer_id FROM bookings WHERE id = ?)").run(bookingId)
// Same number under another dialing code, and an email that holds "+57".
assert.ok(createCustomer(h.db, { name: 'Bruno Prueba', countryCode: '+1', phone: '3001234567' }, h.userId).ok)
assert.ok(createCustomer(h.db, { name: 'Abel Prueba', countryCode: '+34', phone: '600000000', email: 'abel+57@example.com' }, h.userId).ok)

const places: [string, (q: string) => string[]][] = [
  ['booking form', (q) => searchCustomers(h.db, q).map((c) => c.name)],
  ['customers', (q) => listCustomers(h.db, { ...DEFAULT_CUSTOMER_FILTERS, q }, '2026-10-19').items.map((c) => c.name)],
  ['booking database', (q) => listReservationRecords(h.db, { ...DEFAULT_RECORD_FILTERS, q }, '2026-10-19').items.map((r) => r.customer.name)],
  ['surveys', (q) => listSurveys(h.db, surveysSearchSchema.parse({ q }), TZ, NOW).items.map((s) => s.customer!.name)],
]
// Only the first customer has a booking and a survey.
const everywhere = new Set(['booking database', 'surveys'])

for (const [place, search] of places) {
  test(`${place}: a phone typed with its dialing code`, () => {
    for (const q of ['+57 300 123 4567', '+573001234567', '+57 300-123-4567', ' +57 3001234567 ', '+57\u00a0300\u00a0123\u00a04567', '+57 300 12'])
      assert.deepEqual(search(q), ['Ana Prueba'], q)
    assert.deepEqual(search('+1 300 123'), everywhere.has(place) ? [] : ['Bruno Prueba'])
    // The code and the phone are matched from the start, and only with the "+".
    assert.deepEqual(search('+7 300 123'), [])
    assert.deepEqual(search('57 300 123 4567'), [])
    // Phone without code and email text keep working.
    assert.deepEqual(search('300 123').includes('Ana Prueba'), true)
    assert.deepEqual(search('+57@'), everywhere.has(place) ? [] : ['Abel Prueba'])
  })
}

test('booking form: a number match comes before an email match', () => {
  // "Abel" sorts before "Ana": only the number match puts Ana first.
  assert.deepEqual(searchCustomers(h.db, '+57').map((c) => c.name), ['Ana Prueba', 'Abel Prueba'])
  assert.deepEqual(searchCustomers(h.db, '+34 600').map((c) => c.name), ['Abel Prueba'])
})

test('the other filters still apply when searching', () => {
  // Ana is not VIP, her booking is not cancelled and her survey is new.
  for (const q of ['300 123 4567', '+57 300 123 4567']) {
    assert.deepEqual(listCustomers(h.db, { ...DEFAULT_CUSTOMER_FILTERS, q, vip: 'vip' }, '2026-10-19').items, [], q)
    assert.deepEqual(listReservationRecords(h.db, { ...DEFAULT_RECORD_FILTERS, q, status: 'cancelled' }, '2026-10-19').items, [], q)
    assert.deepEqual(listSurveys(h.db, surveysSearchSchema.parse({ q, status: 'replied' }), TZ, NOW).items, [], q)
  }
})

test('the CSV exports of customers and of the booking database take the dialing code from the address', () => {
  const query = searchFromQuery(new URLSearchParams(new URLSearchParams({ q: '+57 300 123 4567' }).toString()))
  for (const build of [exportCustomersCsv, exportReservationsCsv]) {
    const rows = build(h.db, query, TZ, 'es', NOW).csv.trimEnd().split('\r\n').slice(1)
    assert.equal(rows.length, 1, build.name)
    assert.match(rows[0], /Ana Prueba/)
  }
})

test('a lone "+" still lists every customer, and the booking form does not search with it', () => {
  for (const [place, search] of places)
    assert.deepEqual(search('+').sort(), place === 'booking form' ? [] : everywhere.has(place) ? ['Ana Prueba'] : ['Abel Prueba', 'Ana Prueba', 'Bruno Prueba'], place)
})

// Last: it renames the shared customer.
test('"+ 1" finds a name that holds it, as well as the +1 numbers', () => {
  h.db.prepare("UPDATE customers SET name = 'Ana + 1', search = 'ana + 1 3001234567' WHERE phone = '3001234567' AND country_code = '+57'").run()
  for (const [place, search] of places) assert.deepEqual(search('+ 1'), everywhere.has(place) ? ['Ana + 1'] : ['Ana + 1', 'Bruno Prueba'], place)
  // The booking form returns 8: the name written that way is not pushed out by the +1 numbers.
  for (let i = 0; i < 8; i++) assert.ok(createCustomer(h.db, { name: `Aaron ${i}`, countryCode: '+1', phone: `200000000${i}` }, h.userId).ok)
  assert.equal(searchCustomers(h.db, '+ 1')[0].name, 'Ana + 1')
})
