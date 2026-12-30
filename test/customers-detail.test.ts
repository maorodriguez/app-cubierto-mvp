import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { HISTORY_LIMIT, createCustomer, getCustomerDetail } from '../src/server/customers.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TODAY = '2026-10-19'

const make = (db: Db, name: string, phone: string) => {
  const res = createCustomer(db, { name, countryCode: '+57', phone, email: 'x@y.co', birthday: '03-14', notes: 'Alérgica', vip: true }, 1, 1000)
  assert.ok(res.ok)
  return res.customer.id
}
const book = (db: Db, customerId: number, status: string, date: string, time = '20:00', tableId = '5S') =>
  db
    .prepare(
      `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, cancelled_at, created_by, created_at)
       VALUES ('${BookingType.reservation}', ?, 3, ?, ?, ?, 'instagram', ?, ?, ?, ?, 1, 1)`,
    )
    .run(tableId, status, date, time, customerId, ([BookingStatus.seated, BookingStatus.finished] as BookingStatus[]).includes(status as BookingStatus) ? 1 : null, status === BookingStatus.finished ? 2 : null, status === BookingStatus.cancelled ? 2 : null)

test('customer data and figures', () => {
  const db = freshDb()
  const id = make(db, 'Ana Pétest', '3001111111')
  book(db, id, BookingStatus.finished, '2026-10-01')
  book(db, id, BookingStatus.upcoming, '2026-10-25')
  const d = getCustomerDetail(db, id, TODAY)
  assert.ok(d)
  assert.deepEqual(
    { name: d.customer.name, vip: d.customer.vip, birthday: d.customer.birthday, notes: d.customer.notes, email: d.customer.email, r: d.customer.bookings, l: d.customer.arrived, u: d.customer.last, p: d.customer.next },
    { name: 'Ana Pétest', vip: true, birthday: '03-14', notes: 'Alérgica', email: 'x@y.co', r: 2, l: 1, u: '2026-10-01', p: '2026-10-25' },
  )
})

test('history: cancelled, finished and upcoming, from the most recent date and time to the oldest', () => {
  const db = freshDb()
  const id = make(db, 'Ana Pétest', '3001111111')
  book(db, id, BookingStatus.finished, '2026-09-01', '13:00', '1S')
  book(db, id, BookingStatus.cancelled, '2026-10-10', '20:00', '2S')
  book(db, id, BookingStatus.upcoming, '2026-10-25', '21:00', '3S')
  book(db, id, BookingStatus.finished, '2026-10-10', '22:00', '6S')
  const { history } = getCustomerDetail(db, id, TODAY)!
  assert.deepEqual(history.map((h) => [h.date, h.time, h.status]), [
    ['2026-10-25', '21:00', BookingStatus.upcoming],
    ['2026-10-10', '22:00', BookingStatus.finished],
    ['2026-10-10', '20:00', BookingStatus.cancelled],
    ['2026-09-01', '13:00', BookingStatus.finished],
  ])
  assert.deepEqual({ ...history[0] }.tableId, '3S')
  assert.equal(history[0].zoneName, 'Salón Principal')
  assert.equal(history[0].origin, 'instagram')
})

test('customer with no bookings: empty history', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  const d = getCustomerDetail(db, id, TODAY)
  assert.ok(d)
  assert.deepEqual(d.history, [])
  assert.deepEqual({ r: d.customer.bookings, l: d.customer.arrived, u: d.customer.last, p: d.customer.next }, { r: 0, l: 0, u: null, p: null })
})

test('the history is limited to the latest 100', () => {
  const db = freshDb()
  const id = make(db, 'Ana', '3001111111')
  for (let i = 1; i <= HISTORY_LIMIT + 5; i++) book(db, id, BookingStatus.finished, `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, '12:00', '5S')
  const d = getCustomerDetail(db, id, TODAY)!
  assert.equal(d.history.length, HISTORY_LIMIT)
  assert.equal(d.customer.bookings, HISTORY_LIMIT + 5) // the figures count all of them, the history shows the latest
  const dates = d.history.map((h) => h.date!)
  assert.deepEqual(dates, [...dates].sort().reverse())
})

test('nonexistent customer', () => {
  assert.equal(getCustomerDetail(freshDb(), 999, TODAY), null)
})

test('does not include bookings from other customers or walk-ins', () => {
  const db = freshDb()
  const a = make(db, 'Ana', '3001111111')
  const b = make(db, 'Beto', '3002222222')
  book(db, a, BookingStatus.finished, '2026-10-01')
  book(db, b, BookingStatus.finished, '2026-10-02', '12:00', '6S')
  seatWalkIn(db, { tableId: '7S', pax: 2, userId: 1 }, Date.UTC(2026, 9, 19, 15, 0), 'America/Bogota')
  const { history } = getCustomerDetail(db, a, TODAY)!
  assert.deepEqual(history.map((h) => h.customer?.name), ['Ana'])
})
