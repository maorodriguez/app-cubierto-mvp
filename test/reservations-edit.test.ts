import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { ERR_BLOCKED, blockTable } from '../src/server/blocks.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import {
  ERR_CAPACITY,
  ERR_INVALID,
  ERR_NO_RESERVATION,
  ERR_NO_TABLE,
  ERR_NOT_UPCOMING,
  ERR_PAST,
  cancelReservation,
  createReservation,
  errTableBusy,
  seatReservation,
  updateReservation,
} from '../src/server/reservations.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus, BookingType, NotificationType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'

const base = { date: '2026-10-20', time: '20:00', pax: 3, tableId: '5S', origin: 'telefono' }
const create = (db: Db, over: Record<string, unknown> = {}) => {
  const res = createReservation(db, { customer: { name: 'Ana Pétest', phone: '3001234567' }, ...base, ...over }, 1, NOW, TZ)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation
}
const edit = (db: Db, id: number, over: Record<string, unknown> = {}, userId = 2, now = NOW + 1000) =>
  updateReservation(db, id, { ...base, ...over }, userId, now, TZ)
const row = (db: Db, id: number) => db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as Record<string, unknown>
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('changing the time leaves the booking upcoming, with its customer, and records who and when', () => {
  const db = freshDb()
  const r = create(db)
  const res = edit(db, r.id, { time: '21:00' }, 2, NOW + 5000)
  assert.ok(res.ok)
  assert.equal(res.reservation.time, '21:00')
  assert.equal(res.reservation.status, BookingStatus.upcoming)
  assert.equal(res.reservation.customer?.name, 'Ana Pétest')
  assert.deepEqual({ at: row(db, r.id).updated_at, by: row(db, r.id).updated_by }, { at: NOW + 5000, by: 2 })
})

test('all six fields can be changed at once', () => {
  const db = freshDb()
  const r = create(db)
  const res = edit(db, r.id, { date: '2026-10-22', time: '19:00', pax: 4, tableId: '6S', origin: 'instagram', notes: 'Ventana' })
  assert.ok(res.ok)
  assert.deepEqual(
    { d: res.reservation.date, t: res.reservation.time, p: res.reservation.pax, m: res.reservation.tableId, o: res.reservation.origin, n: res.reservation.notes },
    { d: '2026-10-22', t: '19:00', p: 4, m: '6S', o: 'instagram', n: 'Ventana' },
  )
})

test('the booking does not collide with itself: move 30 minutes or change only the notes', () => {
  const db = freshDb()
  const r = create(db)
  assert.equal(edit(db, r.id, { time: '20:30' }).ok, true)
  assert.equal(edit(db, r.id, { time: '20:30', notes: 'x' }).ok, true)
})

test('overlap with another booking is rejected with that booking\'s time and nothing changes', () => {
  const db = freshDb()
  create(db, { time: '20:00', customer: { name: 'Luis', phone: '3109876543' } })
  const r = create(db, { time: '23:00', customer: { name: 'Marta', phone: '3205550000' } })
  assert.deepEqual(edit(db, r.id, { time: '21:00' }), { ok: false, error: errTableBusy('20:00') })
  assert.equal(row(db, r.id).time, '23:00')
  assert.equal(row(db, r.id).updated_at, null)
  assert.equal(edit(db, r.id, { time: '22:00' }).ok, true) // exactly 120 min is fine
})

test('moving to another table overlaps against that table\'s bookings, not the old one\'s', () => {
  const db = freshDb()
  create(db, { time: '20:00', tableId: '6S', customer: { name: 'Luis', phone: '3109876543' } })
  const r = create(db)
  assert.deepEqual(edit(db, r.id, { tableId: '6S' }), { ok: false, error: errTableBusy('20:00') })
  assert.equal(edit(db, r.id, { tableId: '7S' }).ok, true)
})

test('capacity, past date, nonexistent table and invalid data', () => {
  const db = freshDb()
  const r = create(db)
  assert.deepEqual(edit(db, r.id, { pax: 5 }), { ok: false, error: ERR_CAPACITY, fields: { pax: ERR_CAPACITY } }) // 5S seats 4
  assert.deepEqual(edit(db, r.id, { date: '2026-10-18' }), { ok: false, error: ERR_PAST, fields: { date: ERR_PAST } })
  assert.deepEqual(edit(db, r.id, { tableId: 'ZZ' }), { ok: false, error: ERR_NO_TABLE, fields: { tableId: ERR_NO_TABLE } })
  const bad = edit(db, r.id, { time: '25:00', pax: 0 })
  assert.ok(!bad.ok && bad.error === ERR_INVALID && Object.keys(bad.fields!).sort().join() === 'pax,time')
  assert.equal(row(db, r.id).pax, 3)
})

test('changing to the table\'s exact capacity is fine', () => {
  const db = freshDb()
  const r = create(db)
  assert.equal(edit(db, r.id, { pax: 4 }).ok, true)
})

test('a booking from a past day can be edited without changing the date, but not moved to another past day', () => {
  const db = freshDb()
  const r = create(db, { date: '2026-10-19' })
  const later = Date.UTC(2026, 9, 25, 15, 0)
  assert.equal(edit(db, r.id, { date: '2026-10-19', notes: 'ok' }, 2, later).ok, true)
  assert.equal(updateReservation(db, r.id, { ...base, date: '2026-10-20', notes: 'ok' }, 2, later, TZ).ok, false)
})

test('only an upcoming booking can be edited', () => {
  const db = freshDb()
  const sat = create(db, { date: '2026-10-19', time: '12:00' })
  seatReservation(db, { id: sat.id, userId: 1 }, NOW, TZ)
  assert.deepEqual(edit(db, sat.id, { date: '2026-10-19', time: '12:00' }), { ok: false, error: ERR_NOT_UPCOMING })
  const canc = create(db, { tableId: '6S', customer: { name: 'Luis', phone: '3109876543' } })
  cancelReservation(db, { id: canc.id, userId: 1 }, NOW)
  assert.deepEqual(edit(db, canc.id, { tableId: '6S' }), { ok: false, error: ERR_NOT_UPCOMING })
  assert.deepEqual(edit(db, 9999), { ok: false, error: ERR_NO_RESERVATION })
  seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, TZ)
  const walkin = (db.prepare(`SELECT id FROM bookings WHERE type = '${BookingType.walkIn}'`).get() as { id: number }).id
  assert.deepEqual(edit(db, walkin), { ok: false, error: ERR_NO_RESERVATION })
})

test('no changes: success, no write, no event and no notification', () => {
  const db = freshDb()
  const r = create(db, { notes: 'hola' })
  const notifs = count(db, 'notifications')
  const cap = capture(db)
  let res
  try {
    res = edit(db, r.id, { notes: 'hola' })
  } finally {
    cap.stop()
  }
  assert.ok(res.ok)
  assert.equal(row(db, r.id).updated_at, null)
  assert.deepEqual(cap.events, [])
  assert.equal(count(db, 'notifications'), notifs)
})

test('notes can be cleared', () => {
  const db = freshDb()
  const r = create(db, { notes: 'hola' })
  const res = edit(db, r.id, { notes: '' })
  assert.ok(res.ok)
  assert.equal(res.reservation.notes, null)
  assert.equal(row(db, r.id).notes, null)
})

test('blocked table: changing to it is rejected, but a booking already on it can be edited', () => {
  const db = freshDb()
  const r = create(db)
  blockTable(db, { tableId: '6S', userId: 1 }, NOW)
  assert.deepEqual(edit(db, r.id, { tableId: '6S' }), { ok: false, error: ERR_BLOCKED, fields: { tableId: ERR_BLOCKED } })
  blockTable(db, { tableId: '5S', userId: 1 }, NOW)
  assert.equal(edit(db, r.id, { notes: 'sigue en la mesa bloqueada', time: '21:00' }).ok, true)
})

test('notifies only if date, time, people or table change, with its text', () => {
  const db = freshDb()
  const r = create(db)
  const before = count(db, 'notifications')
  edit(db, r.id, { notes: 'a', origin: 'web' }) // does not notify
  assert.equal(count(db, 'notifications'), before)
  edit(db, r.id, { time: '21:00', date: '2026-11-02' })
  const [n] = listNotifications(db)
  assert.deepEqual({ type: n.type, title: n.title, body: n.body, actor: n.actor }, {
    type: NotificationType.updated,
    title: 'Reserva actualizada',
    body: 'Reserva de Ana Pétest actualizada: 02/11 - 21:00, mesa 5S',
    actor: 'Restaurante',
  })
  const n2 = count(db, 'notifications')
  edit(db, r.id, { time: '21:00', date: '2026-11-02', pax: 4 })
  edit(db, r.id, { time: '21:00', date: '2026-11-02', pax: 4, tableId: '7S' })
  assert.equal(count(db, 'notifications'), n2 + 2)
})

test('a rejection neither notifies nor publishes', () => {
  const db = freshDb()
  const r = create(db)
  const before = count(db, 'notifications')
  const cap = capture(db)
  try {
    edit(db, r.id, { pax: 9 })
    edit(db, r.id, { tableId: 'ZZ' })
  } finally {
    cap.stop()
  }
  assert.equal(count(db, 'notifications'), before)
  assert.deepEqual(cap.events, [])
})

test('editing publishes booking.changed with the new summary', () => {
  const db = freshDb()
  const r = create(db)
  const cap = capture(db)
  try {
    edit(db, r.id, { time: '21:15' })
  } finally {
    cap.stop()
  }
  const e = cap.events.find((x) => x.type === 'booking.changed')
  assert.ok(e && e.type === 'booking.changed' && e.booking.time === '21:15')
})
