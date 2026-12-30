import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb, release } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import {
  cancelReservation,
  createReservation,
  ERR_CAPACITY,
  ERR_INVALID,
  ERR_NO_RESERVATION,
  ERR_NO_TABLE,
  ERR_NOT_TODAY,
  ERR_NOT_UPCOMING,
  ERR_PAST,
  errTableBusy,
  listReservations,
  seatReservation,
} from '../src/server/reservations.ts'
import { getOccupation, getPlan } from '../src/server/floor-plan.ts'
import { ERR_OCCUPIED, seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus, BookingType, NotificationType } from '../src/lib/stored-values.ts'

const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'

const input = (over: Record<string, unknown> = {}) => ({
  customer: { name: 'Ana Pétest', countryCode: '+57', phone: '300 123-4567' },
  date: '2026-10-20',
  time: '20:00',
  pax: 3,
  tableId: '5S',
  origin: 'telefono',
  ...over,
})

const create = (db: ReturnType<typeof freshDb>, over: Record<string, unknown> = {}) => createReservation(db, input(over), 1, NOW, TZ)
const count = (db: ReturnType<typeof freshDb>, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('a valid booking is left upcoming, with its customer, and returns the summary', () => {
  const db = freshDb()
  const res = create(db, { notes: ' mesa tranquila ' })
  assert.ok(res.ok)
  const r = res.reservation
  assert.deepEqual(
    { type: r.type, status: r.status, tableId: r.tableId, pax: r.pax, date: r.date, time: r.time, origin: r.origin, notes: r.notes },
    { type: BookingType.reservation, status: BookingStatus.upcoming, tableId: '5S', pax: 3, date: '2026-10-20', time: '20:00', origin: 'telefono', notes: 'mesa tranquila' },
  )
  assert.equal(r.customer?.name, 'Ana Pétest')
  assert.equal(r.customer?.phone, '3001234567')
  assert.equal(r.zoneName, 'Salón Principal')
  assert.equal(r.seatedAt, null)
  assert.equal((db.prepare('SELECT created_by FROM bookings').get() as { created_by: number }).created_by, 1)
})

test('invalid data returns one message per field and saves nothing', () => {
  const db = freshDb()
  const res = createReservation(db, input({ customer: { name: '', phone: '12' }, time: '25:00', origin: 'paloma', notes: 'x'.repeat(501) }), 1, NOW, TZ)
  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.error, ERR_INVALID)
  assert.deepEqual(Object.keys(res.fields!).sort(), ['customer.name', 'customer.phone', 'notes', 'origin', 'time'])
  assert.equal(count(db, 'bookings'), 0)
  assert.equal(count(db, 'customers'), 0)
  assert.equal(count(db, 'notifications'), 0)
})

test('an input that is not an object is rejected without throwing', () => {
  const db = freshDb()
  assert.equal(createReservation(db, null, 1, NOW, TZ).ok, false)
  assert.equal(createReservation(db, 'hola', 1, NOW, TZ).ok, false)
})

test('exceeded capacity, nonexistent table and past date are rejected', () => {
  const db = freshDb()
  assert.deepEqual(create(db, { pax: 5 }), { ok: false, error: ERR_CAPACITY, fields: { pax: ERR_CAPACITY } }) // 5S seats 4
  assert.deepEqual(create(db, { tableId: 'ZZ' }), { ok: false, error: ERR_NO_TABLE, fields: { tableId: ERR_NO_TABLE } })
  assert.deepEqual(create(db, { date: '2026-10-18' }), { ok: false, error: ERR_PAST, fields: { date: ERR_PAST } })
  assert.equal(create(db, { pax: 4 }).ok, true) // the exact maximum is fine
  assert.equal(create(db, { date: '2026-10-19', time: '23:00', tableId: '6S' }).ok, true) // today is fine
})

test('"today" depends on the restaurant\'s time zone', () => {
  const db = freshDb()
  const instant = Date.UTC(2026, 9, 20, 3, 0) // Oct 20 03:00 UTC = Oct 19 22:00 in Bogotá
  assert.equal(createReservation(db, input({ date: '2026-10-19', time: '22:30' }), 1, instant, 'America/Bogota').ok, true)
  assert.equal(createReservation(db, input({ date: '2026-10-19', time: '22:30', tableId: '6S' }), 1, instant, 'UTC').ok, false)
})

test('overlap: at 90 min it is rejected with the existing booking\'s time; at 119 too', () => {
  const db = freshDb()
  create(db)
  assert.deepEqual(create(db, { time: '21:30', customer: { name: 'Luis', phone: '3109876543' } }), { ok: false, error: errTableBusy('20:00') })
  assert.equal(create(db, { time: '21:59', customer: { name: 'Luis', phone: '3109876543' } }).ok, false)
  assert.equal(create(db, { time: '18:30', customer: { name: 'Luis', phone: '3109876543' } }).ok, false)
})

test('at 120 min or more it is accepted, before or after', () => {
  const db = freshDb()
  create(db)
  assert.equal(create(db, { time: '22:00', customer: { name: 'Luis', phone: '3109876543' } }).ok, true)
  assert.equal(create(db, { time: '18:00', customer: { name: 'Marta', phone: '3205550000' } }).ok, true)
})

test('cancelled and finished do not block the table; seated ones do', () => {
  const db = freshDb()
  const first = create(db)
  assert.ok(first.ok)
  const other = { customer: { name: 'Luis', phone: '3109876543' }, time: '20:30' }
  db.prepare(`UPDATE bookings SET status = '${BookingStatus.cancelled}', cancelled_at = 1 WHERE id = ?`).run(first.reservation.id)
  assert.equal(create(db, other).ok, true)
  db.exec(`UPDATE bookings SET status = '${BookingStatus.finished}', seated_at = 1, finished_at = 2 WHERE status = '${BookingStatus.upcoming}'`)
  assert.equal(create(db, { ...other, time: '20:15', customer: { name: 'Marta', phone: '3205550000' } }).ok, true)
  db.exec(`UPDATE bookings SET status = '${BookingStatus.seated}', seated_at = 1 WHERE time = '20:15'`)
  assert.equal(create(db, { time: '20:20', customer: { name: 'Pedro', phone: '3115550000' } }).ok, false)
})

test('another day or another table do not collide, and walk-ins do not count', () => {
  const db = freshDb()
  create(db)
  assert.equal(create(db, { date: '2026-10-21', customer: { name: 'Luis', phone: '3109876543' } }).ok, true)
  assert.equal(create(db, { tableId: '6S', customer: { name: 'Marta', phone: '3205550000' } }).ok, true)
  db.exec(`INSERT INTO bookings (type, table_id, pax, status, seated_at, finished_at, date, time, created_by, created_at) VALUES ('${BookingType.walkIn}', '7S', 2, '${BookingStatus.seated}', 1, NULL, '2026-10-20', '20:00', 1, 1)`)
  assert.equal(create(db, { tableId: '7S', customer: { name: 'Pedro', phone: '3115550000' } }).ok, true)
})

test('a rejection leaves no orphan customer or notification', () => {
  const db = freshDb()
  create(db)
  const customers = count(db, 'customers')
  const notifications = count(db, 'notifications')
  assert.equal(create(db, { time: '20:30', customer: { name: 'Nuevo Cliente', phone: '3999999999' } }).ok, false)
  assert.equal(create(db, { pax: 9, customer: { name: 'Otro Cliente', phone: '3888888888' } }).ok, false)
  assert.equal(count(db, 'customers'), customers)
  assert.equal(count(db, 'notifications'), notifications)
})

test('the same phone reuses the customer across different bookings', () => {
  const db = freshDb()
  create(db)
  const second = create(db, { time: '23:00', customer: { name: 'Ana P.', countryCode: '+57', phone: '3001234567' } })
  assert.ok(second.ok)
  assert.equal(second.reservation.customer?.name, 'Ana Pétest')
  assert.equal(count(db, 'customers'), 1)
})

test('creating records the notification with its text and publishes booking.changed', () => {
  const db = freshDb()
  const cap = capture(db)
  try {
    create(db, { date: '2026-11-02', time: '20:00' })
  } finally {
    cap.stop()
  }
  const [n] = listNotifications(db)
  assert.deepEqual({ type: n.type, title: n.title, body: n.body, actor: n.actor }, {
    type: NotificationType.created,
    title: 'Nueva reserva',
    body: 'Nueva reserva de Ana Pétest para 02/11 - 20:00 por teléfono',
    actor: 'Restaurante',
  })
  assert.deepEqual(cap.events.map((e) => e.type).filter((t) => t === 'booking.changed' || t === 'notification.created'), ['booking.changed', 'notification.created'])
})

// --- seat, cancel and list ---
const TODAY = '2026-10-19'
const reserve = (db: ReturnType<typeof freshDb>, over: Record<string, unknown> = {}) => {
  const res = create(db, { date: TODAY, time: '20:00', ...over })
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation
}
const seat = (db: ReturnType<typeof freshDb>, id: number, now = NOW + 1000) => seatReservation(db, { id, userId: 2 }, now, TZ)

test('seating a booking for today occupies the table and starts the timer', () => {
  const db = freshDb()
  const r = reserve(db)
  const res = seat(db, r.id, NOW + 5000)
  assert.ok(res.ok)
  assert.equal(res.reservation.status, BookingStatus.seated)
  assert.equal(res.reservation.seatedAt, NOW + 5000)
  const occ = getOccupation(db, '5S')
  assert.deepEqual({ ...occ }, { bookingId: r.id, type: BookingType.reservation, pax: 3, seatedAt: NOW + 5000, customerName: 'Ana Pétest', scheduledTime: '20:00' })
  assert.equal(getPlan(db).tables.find((t) => t.id === '5S')?.occupation?.customerName, 'Ana Pétest')
})

test('seating with the table occupied is rejected and the booking stays upcoming', () => {
  const db = freshDb()
  const r = reserve(db)
  seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ)
  assert.deepEqual(seat(db, r.id), { ok: false, error: ERR_OCCUPIED })
  assert.equal((db.prepare('SELECT status FROM bookings WHERE id = ?').get(r.id) as { status: string }).status, BookingStatus.upcoming)
})

test('seating a booking from another day is rejected', () => {
  const db = freshDb()
  const r = reserve(db, { date: '2026-10-20' })
  assert.deepEqual(seat(db, r.id), { ok: false, error: ERR_NOT_TODAY })
})

test('seating or cancelling something that is not upcoming or does not exist is rejected', () => {
  const db = freshDb()
  const r = reserve(db)
  seat(db, r.id)
  assert.deepEqual(seat(db, r.id), { ok: false, error: ERR_NOT_UPCOMING })
  assert.deepEqual(cancelReservation(db, { id: r.id, userId: 1 }, NOW), { ok: false, error: ERR_NOT_UPCOMING })
  release(db, '5S', 1, NOW + 9000)
  assert.deepEqual(seat(db, r.id), { ok: false, error: ERR_NOT_UPCOMING })
  assert.deepEqual(seat(db, 9999), { ok: false, error: ERR_NO_RESERVATION })
  assert.deepEqual(cancelReservation(db, { id: 9999, userId: 1 }, NOW), { ok: false, error: ERR_NO_RESERVATION })
  // a walk-in is not a booking
  seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, TZ)
  const walkin = (db.prepare(`SELECT id FROM bookings WHERE type = '${BookingType.walkIn}'`).get() as { id: number }).id
  assert.deepEqual(seat(db, walkin), { ok: false, error: ERR_NO_RESERVATION })
})

test('cancelling records who and when, notifies and frees the overlap window', () => {
  const db = freshDb()
  const r = reserve(db, { date: '2026-10-22', time: '20:00' })
  const cap = capture(db)
  let res
  try {
    res = cancelReservation(db, { id: r.id, userId: 2 }, NOW + 1)
  } finally {
    cap.stop()
  }
  assert.ok(res.ok)
  assert.equal(res.reservation.status, BookingStatus.cancelled)
  assert.deepEqual({ ...(db.prepare('SELECT cancelled_at, cancelled_by FROM bookings WHERE id = ?').get(r.id) as object) }, { cancelled_at: NOW + 1, cancelled_by: 2 })
  const [n] = listNotifications(db)
  assert.deepEqual({ type: n.type, title: n.title, body: n.body }, { type: NotificationType.cancelled, title: 'Reserva cancelada', body: 'Reserva de Ana Pétest para 22/10 - 20:00 cancelada' })
  assert.ok(cap.events.some((e) => e.type === 'booking.changed' && e.booking.status === BookingStatus.cancelled))
  assert.equal(create(db, { date: '2026-10-22', time: '20:30', customer: { name: 'Luis', phone: '3109876543' } }).ok, true)
})

test('releasing a seated booking finishes it and leaves the table free', () => {
  const db = freshDb()
  const r = reserve(db)
  seat(db, r.id, NOW + 1000)
  const cap = capture(db)
  try {
    assert.deepEqual(release(db, '5S', 2, NOW + 61_000), { ok: true, released: true })
  } finally {
    cap.stop()
  }
  assert.equal(getOccupation(db, '5S'), null)
  const row = db.prepare('SELECT status, finished_at, finished_by FROM bookings WHERE id = ?').get(r.id) as Record<string, unknown>
  assert.deepEqual({ ...row }, { status: BookingStatus.finished, finished_at: NOW + 61_000, finished_by: 2 })
  assert.ok(cap.events.some((e) => e.type === 'booking.changed' && e.booking.id === r.id && e.booking.status === BookingStatus.finished))
})

test('seating publishes table.changed with the occupancy and booking.changed', () => {
  const db = freshDb()
  const r = reserve(db)
  const cap = capture(db)
  try {
    seat(db, r.id)
  } finally {
    cap.stop()
  }
  const t = cap.events.find((e) => e.type === 'table.changed')
  assert.ok(t && t.type === 'table.changed' && t.occupation?.type === BookingType.reservation && t.occupation.customerName === 'Ana Pétest')
  assert.ok(cap.events.some((e) => e.type === 'booking.changed' && e.booking.status === BookingStatus.seated))
})

test('listReservations: by date, ordered by time, with walk-ins and customer', () => {
  const db = freshDb()
  reserve(db, { time: '21:00', tableId: '6S', customer: { name: 'Luis Mótest', phone: '3109876543' } })
  reserve(db, { time: '19:30' })
  reserve(db, { date: '2026-10-20', time: '12:00', tableId: '7S', customer: { name: 'Marta', phone: '3205550000' } })
  seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, TZ) // today 10:00 in Bogotá
  const day = listReservations(db, TODAY, NOW, TZ)
  assert.deepEqual({ date: day.date, today: day.today }, { date: TODAY, today: TODAY })
  assert.deepEqual(day.items.map((i) => [i.time, i.type]), [['10:00', 'walkin'], ['19:30', 'reserva'], ['21:00', 'reserva']])
  assert.equal(day.items[0].customer, null)
  assert.equal(day.items[2].customer?.name, 'Luis Mótest')
  assert.deepEqual(listReservations(db, '2026-10-20', NOW, TZ).items.map((i) => i.customer?.name), ['Marta'])
  assert.deepEqual(listReservations(db, '2026-10-25', NOW, TZ).items, [])
})

test('listReservations uses today if the date is missing or invalid', () => {
  const db = freshDb()
  reserve(db)
  assert.equal(listReservations(db, undefined, NOW, TZ).date, TODAY)
  assert.equal(listReservations(db, '2026-02-30', NOW, TZ).date, TODAY)
  assert.equal(listReservations(db, 'mañana', NOW, TZ).items.length, 1)
})
