import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb, seatedAt } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { ERR_BLOCKED, blockTable } from '../src/server/blocks.ts'
import { getOccupation } from '../src/server/floor-plan.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import {
  ERR_CAPACITY,
  ERR_NOT_SEATED,
  ERR_NO_RESERVATION,
  ERR_NO_TABLE,
  ERR_SAME_TABLE,
  createReservation,
  errTableBusy,
  moveBooking,
  seatReservation,
} from '../src/server/reservations.ts'
import { ERR_OCCUPIED, seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus, NotificationType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'

function seatedReservation(db: Db, over: Record<string, unknown> = {}, seatAt = NOW + 1000) {
  const res = createReservation(
    db,
    { customer: { name: 'Ana Pétest', phone: '3001234567' }, date: '2026-10-19', time: '20:00', pax: 3, tableId: '5S', origin: 'telefono', ...over },
    1,
    NOW,
    TZ,
  )
  assert.ok(res.ok, JSON.stringify(res))
  const seated = seatReservation(db, { id: res.reservation.id, userId: 1 }, seatAt, TZ)
  assert.ok(seated.ok)
  return res.reservation.id
}
const seatedWalkin = (db: Db, tableId = '1S', pax = 2, at = NOW + 500) => {
  const res = seatWalkIn(db, { tableId, pax, userId: 1 }, at, TZ)
  assert.ok(res.ok)
  return res.occupation.bookingId
}
const move = (db: Db, id: number, tableId: string, userId = 2, now = NOW + 9000) => moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId, userId }, now)
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('moving a walk-in frees the origin, occupies the destination and keeps the start time', () => {
  const db = freshDb()
  const id = seatedWalkin(db, '1S', 2, 5000)
  const res = move(db, id, '2S', 2, NOW)
  assert.ok(res.ok)
  assert.equal(res.reservation.tableId, '2S')
  assert.equal(getOccupation(db, '1S'), null)
  const occ = getOccupation(db, '2S')
  assert.deepEqual({ pax: occ?.pax, seatedAt: occ?.seatedAt, bookingId: occ?.bookingId }, { pax: 2, seatedAt: 5000, bookingId: id })
  assert.deepEqual({ at: (db.prepare('SELECT updated_at, updated_by FROM bookings').get() as Record<string, number>).updated_at }, { at: NOW })
})

test('moving a seated booking keeps customer, scheduled time and timer', () => {
  const db = freshDb()
  const id = seatedReservation(db, {}, NOW + 7000)
  const res = move(db, id, '6S')
  assert.ok(res.ok)
  assert.equal(res.reservation.status, BookingStatus.seated)
  assert.equal(res.reservation.customer?.name, 'Ana Pétest')
  assert.equal(res.reservation.time, '20:00')
  assert.equal(res.reservation.seatedAt, NOW + 7000)
  assert.equal(getOccupation(db, '6S')?.customerName, 'Ana Pétest')
  assert.equal(getOccupation(db, '5S'), null)
})

test('invalid destinations: occupied, blocked, nonexistent, no capacity or the same table', () => {
  const db = freshDb()
  const id = seatedReservation(db) // 3 people at 5S
  seatedWalkin(db, '6S')
  blockTable(db, { tableId: '7S', userId: 1 }, NOW)
  assert.deepEqual(move(db, id, '6S'), { ok: false, error: ERR_OCCUPIED })
  assert.deepEqual(move(db, id, '7S'), { ok: false, error: ERR_BLOCKED })
  assert.deepEqual(move(db, id, 'ZZ'), { ok: false, error: ERR_NO_TABLE })
  assert.deepEqual(move(db, id, '5S'), { ok: false, error: ERR_SAME_TABLE })
  assert.deepEqual(move(db, id, '5B'), { ok: false, error: ERR_CAPACITY }) // 5B seats 2
  assert.equal(getOccupation(db, '5S')?.pax, 3)
})

test('only something seated and existing can be moved', () => {
  const db = freshDb()
  const upcoming = createReservation(db, { customer: { name: 'Ana', phone: '3001234567' }, date: '2026-10-19', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono' }, 1, NOW, TZ)
  assert.ok(upcoming.ok)
  assert.deepEqual(move(db, upcoming.reservation.id, '6S'), { ok: false, error: ERR_NOT_SEATED })
  assert.deepEqual(move(db, 9999, '6S'), { ok: false, error: ERR_NO_RESERVATION })
})

test('overlap: a seated booking is not moved to a table with another booking less than 120 minutes away', () => {
  const db = freshDb()
  const id = seatedReservation(db, { time: '20:00' })
  createReservation(db, { customer: { name: 'Luis', phone: '3109876543' }, date: '2026-10-19', time: '21:00', pax: 2, tableId: '6S', origin: 'telefono' }, 1, NOW, TZ)
  assert.deepEqual(move(db, id, '6S'), { ok: false, error: errTableBusy('21:00') })
  assert.equal(move(db, id, '7S').ok, true)
})

test('a walk-in is moved even if the destination table has upcoming bookings', () => {
  const db = freshDb()
  createReservation(db, { customer: { name: 'Luis', phone: '3109876543' }, date: '2026-10-19', time: '20:00', pax: 2, tableId: '6S', origin: 'telefono' }, 1, NOW, TZ)
  const id = seatedWalkin(db)
  assert.equal(move(db, id, '6S').ok, true)
})

test('publishes table.changed for the origin and the destination, and booking.changed', () => {
  const db = freshDb()
  const id = seatedWalkin(db)
  const cap = capture(db)
  try {
    move(db, id, '2S')
    move(db, id, '2S') // rejection: does not publish
  } finally {
    cap.stop()
  }
  assert.deepEqual(
    cap.events.flatMap((e) => (e.type === 'table.changed' ? [[e.tableId, e.occupation?.pax ?? null]] : [])),
    [['1S', null], ['2S', 2]],
  )
  assert.equal(cap.events.filter((e) => e.type === 'booking.changed').length, 1)
})

test('notifies only when a booking is moved, with the new table; walk-ins and rejections do not', () => {
  const db = freshDb()
  const walkin = seatedWalkin(db)
  move(db, walkin, '2S')
  assert.equal(count(db, 'notifications'), 0)
  const id = seatedReservation(db)
  const before = count(db, 'notifications') // the creation already notified
  move(db, id, 'ZZ')
  assert.equal(count(db, 'notifications'), before)
  move(db, id, '6S')
  const [n] = listNotifications(db)
  assert.deepEqual({ type: n.type, title: n.title, body: n.body }, {
    type: NotificationType.updated,
    title: 'Reserva actualizada',
    body: 'Reserva de Ana Pétest actualizada: 19/10 - 20:00, mesa 6S',
  })
})
