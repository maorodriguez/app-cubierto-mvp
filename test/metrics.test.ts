import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getMetricRows, metricYears } from '../src/server/metrics.ts'
import { resolvePeriod, summary } from '../src/lib/metrics.ts'
import { exportMetricsCsv } from '../src/server/export.ts'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

const TZ = 'America/Bogota'

function seed() {
  const db = freshDb()
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  const ins = db.prepare(
    `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, created_by, created_at)
     VALUES (?, '5S', ?, ?, ?, '20:00', ?, ?, ?, ?, 1, 0)`,
  )
  const add = (type: string, status: string, date: string, pax: number, origin: string | null) =>
    ins.run(type, pax, status, date, origin, type === BookingType.reservation ? 1 : null, status === BookingStatus.seated || status === BookingStatus.finished ? 1 : null, status === BookingStatus.finished ? 2 : null)
  return { db, add }
}

test('groups bookings and walk-ins and sums people', () => {
  const { db, add } = seed()
  add('reserva', BookingStatus.finished, '2026-10-10', 2, 'telefono')
  add('reserva', BookingStatus.finished, '2026-10-10', 4, 'telefono')
  add('reserva', BookingStatus.cancelled, '2026-10-10', 3, 'web')
  add('walkin', BookingStatus.finished, '2026-10-10', 5, null)
  const { rows } = getMetricRows(db, { from: '2026-01-01', to: '2026-12-31' }, TZ)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.find((r) => r.type === BookingType.reservation && r.status === BookingStatus.finished), { type: BookingType.reservation, status: BookingStatus.finished, origin: 'telefono', date: '2026-10-10', count: 2, pax: 6 })
  assert.deepEqual(rows.find((r) => r.type === BookingType.walkIn), { type: BookingType.walkIn, status: BookingStatus.finished, origin: null, date: '2026-10-10', count: 1, pax: 5 })
})

test('includes the range ends and excludes what is outside', () => {
  const { db, add } = seed()
  for (const d of ['2026-09-30', '2026-10-01', '2026-10-15', '2026-10-16']) add('reserva', BookingStatus.finished, d, 2, 'web')
  const { rows } = getMetricRows(db, { from: '2026-10-01', to: '2026-10-15' }, TZ)
  assert.deepEqual(rows.map((r) => r.date), ['2026-10-01', '2026-10-15'])
})

test('years with data sorted, even if the range asks for another year', () => {
  const { db, add } = seed()
  add('reserva', BookingStatus.finished, '2026-03-01', 2, 'web')
  add('reserva', BookingStatus.finished, '2024-03-01', 2, 'web')
  add('walkin', BookingStatus.finished, '2025-03-01', 2, null)
  const r = getMetricRows(db, { from: '2026-01-01', to: '2026-12-31' }, TZ)
  assert.deepEqual(metricYears(db), [2024, 2025, 2026])
  assert.equal(r.rows.length, 1)
})

test('empty database and today in the time zone', () => {
  const { db } = seed()
  const r = getMetricRows(db, { from: '2026-01-01', to: '2026-12-31' }, TZ)
  assert.deepEqual([r.rows, metricYears(db), r.timezone], [[], [], TZ])
  assert.match(r.today, /^\d{4}-\d{2}-\d{2}$/)
})

test('rows match summary for the same period', () => {
  const { db, add } = seed()
  add('reserva', BookingStatus.finished, '2026-10-10', 2, 'telefono')
  add('reserva', BookingStatus.cancelled, '2026-10-11', 3, 'web')
  add('reserva', BookingStatus.upcoming, '2026-10-12', 4, 'google')
  add('walkin', BookingStatus.finished, '2026-10-10', 5, null)
  const { rows, today } = getMetricRows(db, resolvePeriod({}, '2026-10-19'), TZ)
  const s = summary(rows, '2026-10-19')
  assert.ok(today)
  assert.deepEqual(s.reservation.total, { bookings: 3, people: 9 })
  assert.deepEqual(s.reservation.effective, { bookings: 1, people: 2 })
  assert.deepEqual(s.walkIn.total, { bookings: 1, people: 5 })
})

test('the CSV export of a saved link with a range and no year holds that range', () => {
  const { db, add } = seed()
  add('reserva', BookingStatus.finished, '2025-03-10', 2, 'web')
  add('reserva', BookingStatus.finished, '2025-04-10', 2, 'web')
  const file = exportMetricsCsv(db, { from: '2025-03-01', to: '2025-03-31' }, TZ, 'es', Date.UTC(2026, 9, 19))
  assert.equal(file.filename, 'metrics-bookings-2025-03-01_2025-03-31.csv')
  assert.equal(file.csv.trimEnd().split('\r\n').length, 2) // the header and March
})
