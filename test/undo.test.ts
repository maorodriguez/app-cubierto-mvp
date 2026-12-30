import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb, es, release, seatedAt } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { blockTable } from '../src/server/blocks.ts'
import { ERR_NOT_UNDOABLE, ERR_UNDO_EXPIRED, undoBooking } from '../src/server/undo.ts'
import { cancelReservation, createReservation, seatReservation, updateReservation } from '../src/server/reservations.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { getBooking } from '../src/server/bookings.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 20, 0, 30) // Monday Oct 19, 2026 19:30 in Bogotá
const MIN = 60_000

const reserve = (db: Db, over: Record<string, unknown> = {}) => {
  const res = createReservation(db, { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: '2026-10-19', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}
const seat = (db: Db, id: number, at = NOW) => assert.ok(seatReservation(db, { id, userId: 1 }, at, TZ).ok)
const row = (db: Db, id: number) => db.prepare('SELECT status, seated_at, finished_at, finished_by, table_id, date, time, pax, origin, customer_id FROM bookings WHERE id = ?').get(id) as Record<string, unknown> | undefined
const free = (db: Db, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE table_id = ? AND status = '${BookingStatus.seated}'`).get(t) as { n: number }).n === 0

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

// What a screen showing the row as it is now would send.
const offered = (db: Db, id: number) => {
  const b = getBooking(db, id)
  return b?.status === BookingStatus.seated ? (b.type === 'walkin' ? 'walkin' : 'seat') : 'release'
}
const undo = (db: Db, id: number, now: number) => undoBooking(db, { id, seatedAt: seatedAt(db, id), action: offered(db, id), userId: 1 }, now)
const undoErr = (r: { ok: boolean }) => (r.ok ? r : { ...r, error: es((r as unknown as { error: never }).error) })

test('undo seating: the booking goes back to upcoming with its data, no arrival time, and the table is left free', () => {
  const db = freshDb()
  const id = reserve(db, { notes: 'ventana' })
  const before = row(db, id)!
  seat(db, id)
  assert.equal(free(db, '5S'), false)
  const res = undo(db, id, NOW + MIN)
  assert.deepEqual([res.ok, res.ok && res.action], [true, 'seat'])
  assert.deepEqual(row(db, id), before) // exactly as before seating it
  assert.equal(free(db, '5S'), true)
  assert.equal(getBooking(db, id)!.status, BookingStatus.upcoming)
  assert.equal(getBooking(db, id)!.notes, 'ventana')
})

test('after undoing seating it can be seated again, at another table after editing it', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  undo(db, id, NOW + MIN)
  const edit = updateReservation(db, id, { date: '2026-10-19', time: '20:00', pax: 2, tableId: '6S', origin: 'telefono' }, 1, NOW + 2 * MIN, TZ)
  assert.ok(edit.ok, JSON.stringify(edit))
  assert.ok(seatReservation(db, { id, userId: 1 }, NOW + 3 * MIN, TZ).ok)
  assert.equal(free(db, '6S'), false)
})

test('undoing a seated walk-in deletes it and leaves the table free', () => {
  const db = freshDb()
  const seated = seatWalkIn(db, { tableId: '1S', pax: 3, userId: 1 }, NOW, TZ)
  assert.ok(seated.ok)
  const id = seated.ok ? seated.occupation.bookingId : 0
  const res = undo(db, id, NOW + 5 * MIN)
  assert.deepEqual([res.ok, res.ok && res.action, res.ok && res.reservation], [true, 'walkin', undefined])
  assert.equal(row(db, id), undefined)
  assert.equal(free(db, '1S'), true)
  assert.equal(seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW + 6 * MIN, TZ).ok, true) // the table can be used again
})

test('an already released walk-in is not deleted: the release is undone', () => {
  const db = freshDb()
  const seated = seatWalkIn(db, { tableId: '1S', pax: 3, userId: 1 }, NOW, TZ)
  const id = seated.ok ? seated.occupation.bookingId : 0
  release(db, '1S', 1, NOW + 20 * MIN)
  const res = undo(db, id, NOW + 22 * MIN)
  assert.deepEqual([res.ok, res.ok && res.action], [true, 'release'])
  assert.equal(row(db, id)!.status, BookingStatus.seated)
})

test('undoing the release at 3 minutes and at exactly 10: goes back to seated with the same seated_at', () => {
  for (const wait of [3 * MIN, 10 * MIN]) {
    const db = freshDb()
    const id = reserve(db)
    seat(db, id, NOW)
    release(db, '5S', 2, NOW + 60 * MIN)
    assert.equal(row(db, id)!.finished_by, 2)
    const res = undo(db, id, NOW + 60 * MIN + wait)
    assert.deepEqual([res.ok, res.ok && res.action], [true, 'release'])
    assert.deepEqual([row(db, id)!.status, row(db, id)!.seated_at, row(db, id)!.finished_at, row(db, id)!.finished_by], [BookingStatus.seated, NOW, null, null])
    assert.equal(free(db, '5S'), false)
  }
})

test('undoing the release outside the window is rejected without changing anything', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  release(db, '5S', 1, NOW + 60 * MIN)
  const before = row(db, id)
  assert.deepEqual(undo(db, id, NOW + 60 * MIN + 10 * MIN + 1), { ok: false, error: ERR_UNDO_EXPIRED })
  assert.deepEqual(row(db, id), before)
})

test('undoing the release with the table occupied by another party or blocked is rejected without changes', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  release(db, '5S', 1, NOW + 60 * MIN)
  const before = row(db, id)
  assert.ok(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW + 61 * MIN, TZ).ok)
  assert.deepEqual(undoErr(undo(db, id, NOW + 62 * MIN)), { ok: false, error: 'La mesa ya está ocupada' })
  assert.deepEqual(row(db, id), before)

  const db2 = freshDb()
  const id2 = reserve(db2)
  seat(db2, id2)
  release(db2, '5S', 1, NOW + 60 * MIN)
  assert.ok(blockTable(db2, { tableId: '5S', reason: 'derrame', userId: 1 }, NOW + 61 * MIN).ok)
  assert.deepEqual(undoErr(undo(db2, id2, NOW + 62 * MIN)), { ok: false, error: 'La mesa está bloqueada' })
  assert.equal(row(db2, id2)!.status, BookingStatus.finished)
})

test('upcoming, cancelled and nonexistent are rejected', () => {
  const db = freshDb()
  const next = reserve(db)
  assert.deepEqual(undo(db, next, NOW), { ok: false, error: ERR_NOT_UNDOABLE })
  const cancelled = reserve(db, { time: '21:00', tableId: '6S' })
  cancelReservation(db, { id: cancelled, userId: 1 }, NOW)
  assert.deepEqual(undo(db, cancelled, NOW), { ok: false, error: ERR_NOT_UNDOABLE })
  assert.deepEqual(undoErr(undo(db, 9999, NOW)), { ok: false, error: 'Reserva no existe' })
  assert.deepEqual(undoErr(undoBooking(db, { id: 'x' as unknown as number, seatedAt: null, action: 'seat', userId: 1 }, NOW)), { ok: false, error: 'Reserva no existe' })
  assert.equal(row(db, next)!.status, BookingStatus.upcoming)
})

test('a second time cannot be undone (another device already did it)', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  assert.equal(undo(db, id, NOW + MIN).ok, true)
  assert.deepEqual(undo(db, id, NOW + 2 * MIN), { ok: false, error: ERR_NOT_UNDOABLE }) // it is already upcoming
})

test('events: table.changed and booking.changed when undoing seating and the release; booking.removed when deleting a walk-in', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  const cap = capture(db)
  try {
    undo(db, id, NOW + MIN) // undo seating
    seat(db, id, NOW + 2 * MIN)
    release(db, '5S', 1, NOW + 3 * MIN)
    cap.events.length = 0
    undo(db, id, NOW + 4 * MIN) // undo release
    const afterRelease = cap.events.map((e) => e.type)
    cap.events.length = 0
    const w = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, NOW, TZ)
    cap.events.length = 0
    undo(db, w.ok ? w.occupation.bookingId : 0, NOW + MIN)
    assert.deepEqual(afterRelease, ['table.changed', 'booking.changed'])
    assert.deepEqual(cap.events.map((e) => e.type), ['table.changed', 'booking.removed'])
    const removed = cap.events[1]
    assert.deepEqual(removed.type === 'booking.removed' && removed.date, '2026-10-19')
    const table = cap.events[0]
    assert.deepEqual(table.type === 'table.changed' && table.occupation, null)
  } finally {
    cap.stop()
  }
})

test('the undo-release event carries the table\'s occupancy', () => {
  const db = freshDb()
  const id = reserve(db)
  seat(db, id)
  release(db, '5S', 1, NOW + MIN)
  const cap = capture(db)
  try {
    undo(db, id, NOW + 2 * MIN)
  } finally {
    cap.stop()
  }
  const t = cap.events.find((e) => e.type === 'table.changed')
  assert.equal(t?.type === 'table.changed' && t.occupation?.bookingId, id)
})
