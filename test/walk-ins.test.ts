import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb, release } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { getOccupation } from '../src/server/floor-plan.ts'
import { ERR_CAPACITY, ERR_NO_TABLE, ERR_OCCUPIED, ERR_PAX, ERR_RELEASE_STALE, seatWalkIn } from '../src/server/walk-ins.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const seat = (db: ReturnType<typeof freshDb>, tableId: string, pax: number, now = 1000) =>
  seatWalkIn(db, { tableId, pax, userId: 1 }, now)

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('seating at a free table leaves it occupied with the start time', () => {
  const db = freshDb()
  const res = seat(db, '1S', 3, 5000)
  assert.deepEqual(res.ok && res.occupation.pax, 3)
  assert.equal(getOccupation(db, '1S')?.seatedAt, 5000)
})

test('invalid people or over capacity are rejected and the table stays free', () => {
  const db = freshDb()
  for (const pax of [0, -1, 1.5, Number.NaN]) assert.deepEqual(seat(db, '1S', pax), { ok: false, error: ERR_PAX })
  assert.deepEqual(seat(db, '1S', 5), { ok: false, error: ERR_CAPACITY }) // 1S seats 4
  assert.equal(getOccupation(db, '1S'), null)
  assert.equal(seat(db, '1S', 4).ok, true) // the exact maximum is fine
})

test('nonexistent table', () => {
  const db = freshDb()
  assert.deepEqual(seat(db, 'ZZ', 2), { ok: false, error: ERR_NO_TABLE })
  assert.deepEqual(release(db, 'ZZ'), { ok: false, error: ERR_NO_TABLE })
})

test('an occupied table rejects another walk-in without touching the first', () => {
  const db = freshDb()
  seat(db, '1S', 2, 1000)
  assert.deepEqual(seat(db, '1S', 3, 2000), { ok: false, error: ERR_OCCUPIED })
  assert.equal(getOccupation(db, '1S')?.pax, 2)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE table_id = '1S'").get() as { n: number }).n, 1)
})

test('releasing finishes the walk-in, saves the end time and keeps the record', () => {
  const db = freshDb()
  seat(db, '1S', 2, 1000)
  const res = release(db, '1S', 2, 61_000)
  assert.deepEqual(res, { ok: true, released: true })
  assert.equal(getOccupation(db, '1S'), null)
  const row = db.prepare("SELECT status, seated_at, finished_at, finished_by FROM bookings WHERE table_id = '1S'").get() as Record<string, number | string>
  assert.deepEqual({ ...row }, { status: BookingStatus.finished, seated_at: 1000, finished_at: 61_000, finished_by: 2 })
  assert.equal(seat(db, '1S', 2, 70_000).ok, true) // the table can be used again
})

test('releasing an already free table is refused and changes nothing', () => {
  const db = freshDb()
  assert.deepEqual(release(db, '1S'), { ok: false, error: ERR_RELEASE_STALE })
  seat(db, '1S', 2)
  release(db, '1S')
  assert.deepEqual(release(db, '1S'), { ok: false, error: ERR_RELEASE_STALE })
})

test('saves the user who seated', () => {
  const db = freshDb()
  seatWalkIn(db, { tableId: '1S', pax: 2, userId: 2 }, 1)
  assert.equal((db.prepare("SELECT created_by FROM bookings WHERE table_id = '1S'").get() as { created_by: number }).created_by, 2)
})

test('seating and releasing publish table.changed; rejections do not publish', () => {
  const db = freshDb()
  const cap = capture(db)
  try {
    seat(db, '1S', 2)
    seat(db, '1S', 3) // rejected
    release(db, '1S')
    release(db, '1S') // already free
  } finally {
    cap.stop()
  }
  const tableEvents = cap.events.flatMap((e) => (e.type === 'table.changed' ? [[e.tableId, e.occupation?.pax ?? null]] : []))
  assert.deepEqual(tableEvents, [['1S', 2], ['1S', null]])
  const bookingEvents = cap.events.flatMap((e) => (e.type === 'booking.changed' ? [[e.booking.type, e.booking.status]] : []))
  assert.deepEqual(bookingEvents, [['walkin', BookingStatus.seated], ['walkin', BookingStatus.finished]])
})

test('the walk-in saves the restaurant\'s local date and time and appears in the summary', () => {
  const db = freshDb()
  const instant = Date.UTC(2026, 9, 20, 2, 30) // Oct 19 21:30 in Bogotá
  seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, instant, 'America/Bogota')
  const row = db.prepare("SELECT date, time FROM bookings WHERE table_id = '1S'").get() as { date: string; time: string }
  assert.deepEqual({ ...row }, { date: '2026-10-19', time: '21:30' })
})

test('a walk-in\'s occupancy carries no customer or scheduled time', () => {
  const db = freshDb()
  seat(db, '1S', 2)
  const occ = getOccupation(db, '1S')
  assert.equal(occ?.type, 'walkin')
  assert.equal(occ?.customerName, null)
  assert.equal(occ?.scheduledTime, null)
})
