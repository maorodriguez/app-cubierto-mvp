import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb, es, esFields, release, seatedAt } from './helpers.ts'
import { zonedToEpoch } from '../src/lib/block-range.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { ERR_BLOCKED, ERR_BLOCK_OCCUPIED, blockTable, getBlock, isBlocked, listBlocks, unblockTable } from '../src/server/blocks.ts'
import { getPlan } from '../src/server/floor-plan.ts'
import { createReservation, moveBooking, seatReservation, updateReservation } from '../src/server/reservations.ts'
import { undoBooking } from '../src/server/undo.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { listBlockTracking } from '../src/server/tracking.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const at = (date: string, time: string) => zonedToEpoch(date, time, TZ)
const NOW = at('2026-10-19', '10:00') // Monday
const SAT = '2026-10-24'
const FRI = '2026-10-23'

const block = (db: Db, input: Record<string, unknown> = {}, now = NOW, tableId = '5S') => blockTable(db, { tableId, userId: 1, ...input }, now, TZ)
const saturdayWindow = { startDate: SAT, startTime: '12:00', endDate: SAT, endTime: '16:00' }
const book = (db: Db, over: Record<string, unknown> = {}, now = NOW) =>
  createReservation(
    db,
    { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: SAT, time: '13:00', pax: 2, tableId: '5S', origin: 'telefono', ...over },
    1,
    now,
    TZ,
  )
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
const rows = (db: Db) => db.prepare('SELECT id, table_id, reason, blocked_at, starts_at, ends_at, unblocked_at, unblocked_by FROM table_blocks ORDER BY id').all().map((r) => ({ ...r }))

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

// --- Active window ---


test('block until a time: blocked now, free from the end instant, never unblocked by anyone', () => {
  const db = freshDb()
  const end = at('2026-10-19', '16:00')
  const r = block(db, { endDate: '2026-10-19', endTime: '16:00' })
  assert.ok(r.ok)
  assert.deepEqual(r.block, { id: 1, reason: null, since: NOW, endsAt: end })
  assert.equal(isBlocked(db, '5S', NOW), true)
  assert.equal(isBlocked(db, '5S', end - 1), true)
  assert.equal(isBlocked(db, '5S', end), false) // end excluded
  assert.equal(isBlocked(db, '5S', end + 1), false)
  assert.deepEqual(rows(db)[0].unblocked_at, null) // nothing closed it: it simply is not active
})

test('scheduled block: free before, blocked from the exact start, free from the exact end', () => {
  const db = freshDb()
  const start = at(SAT, '12:00')
  const end = at(SAT, '16:00')
  assert.equal(block(db, saturdayWindow).ok, true)
  assert.deepEqual(rows(db)[0].starts_at, start)
  assert.deepEqual([NOW, start - 1, start, end - 1, end].map((n) => isBlocked(db, '5S', n)), [false, false, true, true, false])
})

test('range across midnight', () => {
  const db = freshDb()
  assert.equal(block(db, { startDate: '2026-10-24', startTime: '18:00', endDate: '2026-10-25', endTime: '02:00' }).ok, true)
  assert.equal(isBlocked(db, '5S', at('2026-10-25', '01:59')), true)
  assert.equal(isBlocked(db, '5S', at('2026-10-25', '02:00')), false)
  assert.equal(isBlocked(db, '5S', at('2026-10-24', '17:59')), false)
})

test('a start that is not in the future behaves as a block that starts now', () => {
  const db = freshDb()
  const r = block(db, { startDate: '2026-10-19', startTime: '09:00', endDate: '2026-10-19', endTime: '12:00' })
  assert.ok(r.ok)
  assert.equal(r.block.since, NOW)
  assert.equal(rows(db)[0].starts_at, null)
})

test('a block without range is open-ended: still blocked a year later', () => {
  const db = freshDb()
  block(db)
  assert.equal(isBlocked(db, '5S', NOW + 400 * 86_400_000), true)
})

test('a scheduled block can be made over a seated party, a block starting now cannot', () => {
  const db = freshDb()
  seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ)
  assert.deepEqual(block(db), { ok: false, error: ERR_BLOCK_OCCUPIED })
  assert.deepEqual(block(db, { endDate: '2026-10-19', endTime: '16:00' }), { ok: false, error: ERR_BLOCK_OCCUPIED })
  assert.equal(block(db, saturdayWindow).ok, true)
  assert.equal(count(db, 'table_blocks'), 1)
})

// --- Rules by operation ---

test('a walk-in is seated when the block is scheduled, expired, or ended', () => {
  const db = freshDb()
  block(db, { startDate: '2026-10-19', startTime: '12:00', endDate: '2026-10-19', endTime: '14:00' }) // starts in two hours
  assert.equal(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
  release(db, '5S')
  const during = at('2026-10-19', '13:00')
  assert.deepEqual(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, during, TZ), { ok: false, error: ERR_BLOCKED })
  assert.equal(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, at('2026-10-19', '14:00'), TZ).ok, true) // exactly at the end
})

test('seating an upcoming booking of today follows the active window', () => {
  const db = freshDb()
  const res = book(db, { date: '2026-10-19', time: '20:00' })
  assert.ok(res.ok)
  block(db, { startDate: '2026-10-19', startTime: '12:00', endDate: '2026-10-19', endTime: '14:00' })
  assert.equal(seatReservation(db, { id: res.reservation.id, userId: 1 }, at('2026-10-19', '13:00'), TZ).ok, false)
  assert.equal(seatReservation(db, { id: res.reservation.id, userId: 1 }, at('2026-10-19', '14:00'), TZ).ok, true)
})

test('moving a seated party and restoring a finished booking use the active window', () => {
  const db = freshDb()
  block(db, { startDate: '2026-10-19', startTime: '12:00' }, NOW, '6S') // 6S blocked from 12:00 with no end
  seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ)
  const id = (db.prepare('SELECT id FROM bookings').get() as { id: number }).id
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW).ok, true) // not active yet
  const noon = at('2026-10-19', '12:00')
  assert.deepEqual(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '5S', userId: 1 }, noon).ok, true) // back to a free table
  assert.deepEqual(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, noon), { ok: false, error: ERR_BLOCKED }) // active from 12:00
})

test('restoring a recently finished booking is rejected while a block is active', () => {
  const db = freshDb()
  const res = book(db, { date: '2026-10-19', time: '10:00' })
  assert.ok(res.ok)
  seatReservation(db, { id: res.reservation.id, userId: 1 }, NOW, TZ)
  release(db, '5S', 1, NOW + 60_000)
  block(db, {}, NOW + 120_000)
  assert.deepEqual(undoBooking(db, { id: res.reservation.id, seatedAt: seatedAt(db, res.reservation.id), action: 'release', userId: 1 }, NOW + 180_000), { ok: false, error: ERR_BLOCKED })
})

// --- Booking windows ---

test('create: a booking inside the window is rejected, with no trace', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  const cap = capture(db)
  try {
    const r = book(db, { time: '13:00' })
    assert.ok(!r.ok)
    assert.equal(es(r.error), 'La mesa está bloqueada')
    assert.deepEqual(esFields(r.fields), { tableId: 'La mesa está bloqueada' })
  } finally {
    cap.stop()
  }
  assert.equal(count(db, 'bookings'), 0)
  assert.deepEqual(cap.events, [])
})

test('create: the rotation of the booking counts (default 120 minutes)', () => {
  const db = freshDb()
  block(db, saturdayWindow) // 12:00-16:00
  assert.equal(book(db, { time: '10:30' }).ok, false) // 10:30-12:30 reaches the block
  assert.equal(book(db, { time: '10:00' }).ok, true) // 10:00-12:00 only touches it
  assert.equal(book(db, { time: '16:00', customer: { name: 'Luis', countryCode: '+57', phone: '3109876543' } }).ok, true) // starts when it ends
})

test('create: a booking with a longer rotation reaches the block (rotation by party size)', () => {
  const db = freshDb()
  db.prepare("INSERT INTO rotation_rules (zone_id, pax_min, pax_max, minutes, updated_at, updated_by) VALUES (NULL, 5, NULL, 180, 1, 1)").run()
  block(db, saturdayWindow)
  assert.equal(book(db, { time: '09:30', pax: 4 }).ok, true) // 120 min: ends at 11:30
  assert.equal(book(db, { time: '09:30', pax: 6, tableId: '5S', customer: { name: 'Luis', countryCode: '+57', phone: '3109876543' } }).ok, false) // 180 min: ends at 12:30
})

test('create: outside the window, on another day or on another table', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  assert.equal(book(db, { time: '17:00' }).ok, true)
  assert.equal(book(db, { date: FRI, time: '13:00', customer: { name: 'Luis', countryCode: '+57', phone: '3109876543' } }).ok, true)
  assert.equal(book(db, { time: '13:00', tableId: '6S', customer: { name: 'Eva', countryCode: '+57', phone: '3111111111' } }).ok, true)
})

test('create: a booking on any later date is rejected by an open-ended block, even one that starts later', () => {
  const db = freshDb()
  block(db, {})
  assert.equal(book(db, { date: '2026-12-31', time: '13:00' }).ok, false)
  const other = freshDb()
  block(other, { startDate: SAT, startTime: '12:00' }) // from Saturday 12:00, no end
  assert.equal(book(other, { date: FRI, time: '13:00' }).ok, true)
  assert.equal(book(other, { date: '2026-12-31', time: '13:00' }).ok, false)
})

test('an expired or unblocked block does not stop bookings', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '16:00' })
  assert.equal(book(db, { date: '2026-10-20', time: '13:00' }).ok, true)
  const late = at('2026-10-19', '17:00')
  assert.equal(book(db, { date: '2026-10-19', time: '20:00', customer: { name: 'Luis', countryCode: '+57', phone: '3109876543' } }, late).ok, true)
  const other = freshDb()
  block(other, saturdayWindow)
  unblockTable(other, { tableId: '5S', userId: 1, blockId: 1 }, NOW)
  assert.equal(book(other, { time: '13:00' }).ok, true)
})

test('edit: moving a booking into a window is rejected; notes keep working', () => {
  const db = freshDb()
  const ok = book(db, { time: '17:00' })
  assert.ok(ok.ok)
  block(db, saturdayWindow)
  const edit = (over: Record<string, unknown>) =>
    updateReservation(db, ok.reservation.id, { date: SAT, time: '17:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
  const r = edit({ time: '13:00' })
  assert.ok(!r.ok)
  assert.equal(es(r.error), 'La mesa está bloqueada')
  assert.equal(edit({ notes: 'ventana' }).ok, true)
  assert.equal(edit({ time: '17:30' }).ok, true)
  assert.equal(edit({ time: '13:00', tableId: '6S' }).ok, true) // another table
})

test('edit: from one block into another block of the same table is rejected, staying in the first one is allowed', () => {
  const db = freshDb()
  const ok = book(db, { time: '13:00' })
  assert.ok(ok.ok)
  block(db, { startDate: SAT, startTime: '12:00', endDate: SAT, endTime: '16:00' }) // A
  block(db, { startDate: SAT, startTime: '18:00', endDate: SAT, endTime: '22:00' }) // B
  const edit = (over: Record<string, unknown>) => updateReservation(db, ok.reservation.id, { date: SAT, time: '13:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
  assert.equal(edit({ time: '14:00' }).ok, true) // inside A, as before
  assert.equal(edit({ time: '19:00' }).ok, false) // A to B
  assert.equal(edit({ time: '15:00' }).ok, true)
  assert.equal(edit({ time: '15:30', pax: 2 }).ok, true)
  assert.equal(edit({ time: '17:00' }).ok, false) // 17:00-19:00 reaches B
  assert.equal(edit({ time: '16:00' }).ok, true) // out of A, touching it, clear of B
})

test('an immediate block that overlaps a later one gives the general message when no end was typed', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  const r = block(db, {})
  assert.ok(!r.ok)
  assert.equal(es(r.error), 'La mesa ya tiene un bloqueo en ese rango')
  assert.equal('fields' in r, false)
  const withEnd = block(db, { endDate: '2026-10-25', endTime: '10:00' })
  assert.ok(!withEnd.ok && withEnd.fields !== undefined)
})

test('edit: a booking that already lies inside a window can be adjusted, not moved onto another table or into a new block', () => {
  const db = freshDb()
  const ok = book(db, { time: '13:00' })
  assert.ok(ok.ok)
  block(db, saturdayWindow) // the booking is already inside the window
  const edit = (over: Record<string, unknown>) => updateReservation(db, ok.reservation.id, { date: SAT, time: '13:00', pax: 3, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
  assert.equal(edit({ notes: 'n' }).ok, true) // nothing about its place changes
  assert.equal(edit({ time: '13:30' }).ok, true) // still inside the same window: it was there first
  assert.equal(edit({ date: FRI, time: '13:00' }).ok, true) // out of the window
  assert.equal(edit({ date: SAT, time: '14:00', tableId: '6S' }).ok, true) // another table
  block(db, saturdayWindow, NOW, '7S')
  assert.equal(edit({ date: SAT, time: '14:00', tableId: '7S' }).ok, false) // onto a table whose window it would enter
})

// --- Unblock and cancel ---

test('unblocking before the scheduled end closes the block with who and when', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '16:00' })
  const r = unblockTable(db, { tableId: '5S', userId: 2 }, at('2026-10-19', '14:00'))
  assert.ok(r.ok && r.unblocked)
  assert.deepEqual(r.blocks, [])
  assert.equal(isBlocked(db, '5S', at('2026-10-19', '14:00')), false)
  assert.deepEqual([rows(db)[0].unblocked_at, rows(db)[0].unblocked_by], [at('2026-10-19', '14:00'), 2])
})

test('cancelling a scheduled block by id: it never becomes active and the active one stays', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  const active = block(db, { endDate: '2026-10-19', endTime: '12:00' })
  assert.ok(active.ok)
  const cancel = unblockTable(db, { tableId: '5S', userId: 2, blockId: 1 }, NOW)
  assert.ok(cancel.ok && cancel.unblocked)
  assert.deepEqual(listBlocks(db, '5S', NOW).map((b) => b.id), [2])
  assert.equal(isBlocked(db, '5S', at(SAT, '13:00')), false)
  assert.equal(isBlocked(db, '5S', NOW), true)
  assert.deepEqual(rows(db)[0].unblocked_by, 2)
})

test('unblock without an id ends only the active block and does not touch scheduled ones', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  assert.deepEqual(unblockTable(db, { tableId: '5S', userId: 1 }, NOW), { ok: true, unblocked: false, blocks: listBlocks(db, '5S', NOW) }) // nothing active
  block(db, { endDate: '2026-10-19', endTime: '12:00' })
  const r = unblockTable(db, { tableId: '5S', userId: 1 }, NOW)
  assert.ok(r.ok && r.unblocked)
  assert.deepEqual(r.blocks.map((b) => b.id), [1])
})

test('unblocking or cancelling twice, an expired block or another table block changes nothing', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  block(db, saturdayWindow, NOW, '6S')
  assert.equal((unblockTable(db, { tableId: '5S', userId: 1, blockId: 2 }, NOW) as { unblocked: boolean }).unblocked, false) // block 2 is of 6S
  assert.equal((unblockTable(db, { tableId: '5S', userId: 1, blockId: 1 }, NOW) as { unblocked: boolean }).unblocked, true)
  assert.equal((unblockTable(db, { tableId: '5S', userId: 1, blockId: 1 }, NOW) as { unblocked: boolean }).unblocked, false)
  assert.equal((unblockTable(db, { tableId: '6S', userId: 1, blockId: 2 }, at('2026-10-25', '00:00')) as { unblocked: boolean }).unblocked, false) // already ended
})

test('after an early unblock the table can be blocked again', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '16:00' })
  unblockTable(db, { tableId: '5S', userId: 1 }, NOW + 1000)
  assert.equal(block(db, {}, NOW + 2000).ok, true)
  assert.equal(count(db, 'table_blocks'), 2)
})

// --- Validation and overlap ---

test('range errors are per field and nothing is stored', () => {
  const db = freshDb()
  const cap = capture(db)
  try {
    const r = block(db, { startDate: SAT, startTime: '16:00', endDate: SAT, endTime: '12:00' })
    assert.ok(!r.ok)
    assert.equal(es(r.error), 'Revisa el rango del bloqueo')
    assert.deepEqual(esFields(r.fields), { end: 'El fin debe ser posterior al inicio' })
    const past = block(db, { endDate: '2026-10-19', endTime: '09:00' })
    assert.ok(!past.ok)
    assert.deepEqual(esFields(past.fields), { end: 'El fin debe ser posterior a la hora actual' })
    const far = block(db, { endDate: '2027-11-01', endTime: '09:00' })
    assert.ok(!far.ok)
    assert.deepEqual(esFields(far.fields), { end: 'No puede ser a más de 365 días' })
    const half = block(db, { startDate: SAT })
    assert.ok(!half.ok)
    assert.deepEqual(esFields(half.fields), { start: 'Indica la fecha y la hora' })
    assert.equal(block(db, { startDate: '2026-02-31', startTime: '10:00' }).ok, false)
  } finally {
    cap.stop()
  }
  assert.equal(count(db, 'table_blocks'), 0)
  assert.deepEqual(cap.events, [])
})

test('a range that overlaps another block of the table is rejected; adjacent ranges are accepted', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  const clash = block(db, { startDate: SAT, startTime: '15:00', endDate: SAT, endTime: '18:00' })
  assert.ok(!clash.ok)
  assert.equal(es(clash.error), 'La mesa ya tiene un bloqueo en ese rango')
  assert.deepEqual(esFields(clash.fields), { start: 'La mesa ya tiene un bloqueo en ese rango' })
  assert.equal(block(db, { startDate: SAT, startTime: '16:00', endDate: SAT, endTime: '18:00' }).ok, true) // starts when the first one ends
  assert.equal(block(db, { startDate: SAT, startTime: '10:00', endDate: SAT, endTime: '12:00' }).ok, true) // ends when the first one starts
  assert.equal(block(db, { startDate: SAT, startTime: '12:00', endDate: SAT, endTime: '13:00' }, NOW, '6S').ok, true) // another table
  assert.equal(count(db, 'table_blocks'), 4)
})

test('an open-ended block now overlaps a later scheduled one; a past (expired) block does not overlap anything', () => {
  const db = freshDb()
  block(db, saturdayWindow)
  assert.equal(block(db, {}).ok, false)
  const late = freshDb()
  block(late, { endDate: '2026-10-19', endTime: '12:00' })
  const afterEnd = at('2026-10-19', '13:00')
  assert.equal(block(late, {}, afterEnd).ok, true) // the first one already ended
})

test('blocking right now twice, with or without a range, does not duplicate (race between devices)', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '16:00' })
  const again = block(db, {}, NOW + 1000)
  assert.ok(again.ok)
  assert.equal(again.block.id, 1)
  assert.equal(count(db, 'table_blocks'), 1)
})

// --- Plan, events, tracking ---

test('the plan carries the active block and the live list; ended and unblocked blocks are left out', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '12:00', reason: 'limpieza' })
  block(db, saturdayWindow, NOW, '6S')
  block(db, { endDate: '2026-10-19', endTime: '11:00' }, NOW, '7S')
  unblockTable(db, { tableId: '7S', userId: 1 }, NOW)
  const plan = getPlan(db, NOW, TZ)
  const t = (id: string) => plan.tables.find((x) => x.id === id)!
  assert.deepEqual(t('5S').block, { id: 1, reason: 'limpieza', since: NOW, endsAt: at('2026-10-19', '12:00') })
  assert.deepEqual(t('6S').block, null) // scheduled, not active
  assert.deepEqual(t('6S').blocks.map((b) => b.id), [2])
  assert.deepEqual(t('7S').blocks, [])
  const later = getPlan(db, at('2026-10-19', '12:00'), TZ) // the first one has just ended
  assert.deepEqual([later.tables.find((x) => x.id === '5S')!.block, later.tables.find((x) => x.id === '5S')!.blocks], [null, []])
  assert.equal(plan.timezone, TZ)
})

test('the plan tells the closing time of today service, exception first', () => {
  const db = freshDb()
  assert.equal(getPlan(db, NOW, TZ).todayClose, null)
  db.prepare("INSERT INTO schedules (kind, weekday, open, start, end, updated_at, updated_by) VALUES ('atencion', 1, 1, '12:00', '22:30', 1, 1)").run()
  assert.equal(getPlan(db, NOW, TZ).todayClose, '22:30')
  db.prepare("INSERT INTO schedule_exceptions (date, open, start, end, updated_at, updated_by) VALUES ('2026-10-19', 1, '12:00', '18:00', 1, 1)").run()
  assert.equal(getPlan(db, NOW, TZ).todayClose, '18:00')
})

test('events carry the table blocks; a cancel publishes the remaining list', () => {
  const db = freshDb()
  const cap = capture(db)
  try {
    block(db, saturdayWindow)
    block(db, { endDate: '2026-10-19', endTime: '12:00' })
    unblockTable(db, { tableId: '5S', userId: 1, blockId: 1 }, NOW)
  } finally {
    cap.stop()
  }
  const seen = cap.events.flatMap((e) => (e.type === 'table.block' ? [[e.block?.id ?? null, e.blocks.map((b) => b.id)]] : []))
  assert.deepEqual(seen, [[null, [1]], [2, [2, 1]], [2, [2]]])
})

test('tracking: range and state of each block', () => {
  const db = freshDb()
  block(db, { endDate: '2026-10-19', endTime: '11:00' }, NOW, '5S') // ends by itself
  block(db, saturdayWindow, NOW, '6S') // scheduled
  block(db, { reason: 'abierto' }, NOW, '7S') // active, open-ended
  block(db, {}, NOW, '1S')
  unblockTable(db, { tableId: '1S', userId: 2 }, NOW + 1000) // unblocked
  block(db, saturdayWindow, NOW, '2S')
  unblockTable(db, { tableId: '2S', userId: 2, blockId: 5 }, NOW + 1000) // cancelled before starting
  const list = listBlockTracking(db, at('2026-10-19', '12:00'))
  const by = (table: string) => list.find((b) => b.tableId === table)!
  assert.deepEqual([by('5S').state, by('5S').active, by('5S').endsAt], ['ended', false, at('2026-10-19', '11:00')])
  assert.deepEqual([by('6S').state, by('6S').startsAt, by('6S').endsAt], ['scheduled', at(SAT, '12:00'), at(SAT, '16:00')])
  assert.deepEqual([by('7S').state, by('7S').active, by('7S').endsAt], ['active', true, null])
  assert.deepEqual([by('1S').state, by('1S').unblockedBy], ['closed', 'b@x.co'])
  assert.deepEqual([by('2S').state, by('2S').unblockedBy], ['closed', 'b@x.co'])
})

test('no seated booking is touched when a block starts or ends', () => {
  const db = freshDb()
  const res = book(db, { date: '2026-10-19', time: '10:00' })
  assert.ok(res.ok)
  seatReservation(db, { id: res.reservation.id, userId: 1 }, NOW, TZ)
  block(db, { startDate: '2026-10-19', startTime: '11:00', endDate: '2026-10-19', endTime: '12:00' })
  assert.equal((db.prepare('SELECT status FROM bookings WHERE id = ?').get(res.reservation.id) as { status: string }).status, BookingStatus.seated)
  assert.equal(getBlock(db, '5S', at('2026-10-19', '11:30'))?.id, 1) // active, while the party stays seated
})
