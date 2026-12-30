import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { ERR_BLOCKED, blockTable, unblockTable } from '../src/server/blocks.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import { createReservation, seatReservation } from '../src/server/reservations.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'
const input = (over: Record<string, unknown> = {}) => ({
  customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' },
  date: '2026-10-19',
  time: '20:00',
  pax: 2,
  tableId: '5S',
  origin: 'telefono',
  ...over,
})
const block = (db: Db, tableId = '5S') => blockTable(db, { tableId, userId: 1 }, NOW)
const unblock = (db: Db, tableId = '5S') => unblockTable(db, { tableId, userId: 1 }, NOW)
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('a walk-in cannot be seated at a blocked table', () => {
  const db = freshDb()
  block(db)
  assert.deepEqual(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ), { ok: false, error: ERR_BLOCKED })
  assert.equal(count(db, 'bookings'), 0)
})

test('a booking cannot be created at a blocked table, for any date, and leaves no trace', () => {
  const db = freshDb()
  block(db)
  const cap = capture(db)
  try {
    for (const date of ['2026-10-19', '2026-12-31']) {
      assert.deepEqual(createReservation(db, input({ date }), 1, NOW, TZ), { ok: false, error: ERR_BLOCKED, fields: { tableId: ERR_BLOCKED } })
    }
  } finally {
    cap.stop()
  }
  assert.equal(count(db, 'bookings'), 0)
  assert.equal(count(db, 'customers'), 0)
  assert.equal(count(db, 'notifications'), 0)
  assert.deepEqual(cap.events, [])
})

test('an earlier booking is kept when the table is blocked, but it cannot be seated', () => {
  const db = freshDb()
  const res = createReservation(db, input(), 1, NOW, TZ)
  assert.ok(res.ok)
  assert.equal(block(db).ok, true) // the table is free: it can be blocked even with upcoming bookings
  assert.equal((db.prepare('SELECT status FROM bookings WHERE id = ?').get(res.reservation.id) as { status: string }).status, BookingStatus.upcoming)
  assert.deepEqual(seatReservation(db, { id: res.reservation.id, userId: 1 }, NOW, TZ), { ok: false, error: ERR_BLOCKED })
  assert.equal((db.prepare('SELECT status FROM bookings WHERE id = ?').get(res.reservation.id) as { status: string }).status, BookingStatus.upcoming)
})

test('after unblocking everything works again', () => {
  const db = freshDb()
  const res = createReservation(db, input(), 1, NOW, TZ)
  assert.ok(res.ok)
  block(db)
  unblock(db)
  assert.equal(seatReservation(db, { id: res.reservation.id, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(createReservation(db, input({ time: '23:00', customer: { name: 'Luis', phone: '3109876543' }, tableId: '6S' }), 1, NOW, TZ).ok, true)
  unblock(db, '6S')
  block(db, '7S')
  unblock(db, '7S')
  assert.equal(seatWalkIn(db, { tableId: '7S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
})

test('a rejection due to a block creates no notifications', () => {
  const db = freshDb()
  block(db)
  createReservation(db, input(), 1, NOW, TZ)
  assert.equal(listNotifications(db).length, 0)
})

test('blocking one table does not affect the others', () => {
  const db = freshDb()
  block(db, '5S')
  assert.equal(seatWalkIn(db, { tableId: '6S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(createReservation(db, input({ tableId: '7S' }), 1, NOW, TZ).ok, true)
})
