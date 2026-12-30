import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

const insertBooking = (db: ReturnType<typeof freshDb>, table: string, status: string, type = 'walkin') =>
  db
    .prepare(
      'INSERT INTO bookings (type, table_id, pax, status, seated_at, finished_at, created_by, created_at) VALUES (?, ?, 2, ?, 1, ?, 1, 1)',
    )
    .run(type, table, status, status === BookingStatus.finished ? 2 : null)

test('the sample plan has the three zones with their tables', () => {
  const db = freshDb()
  const zones = db
    .prepare('SELECT z.name, COUNT(t.id) AS n FROM zones z JOIN tables t ON t.zone_id = z.id GROUP BY z.id ORDER BY z.position')
    .all() as { name: string; n: number }[]
  assert.deepEqual(zones.map((z) => z.name), ['Salón Principal', 'Segundo Piso', 'Terraza'])
  assert.ok(zones.every((z) => z.n > 0))
  assert.ok(db.prepare("SELECT 1 FROM tables WHERE id = '3S'").get())
})

test('all sample tables fit inside the canvas', () => {
  const db = freshDb()
  const bad = db
    .prepare('SELECT id FROM tables WHERE x - w / 2 < 0 OR x + w / 2 > 100 OR y - h / 2 < 0 OR y + h / 2 > 62.5')
    .all()
  assert.deepEqual(bad, [])
})

test('a duplicate table identifier is rejected', () => {
  const db = freshDb()
  assert.throws(() =>
    db.exec("INSERT INTO tables (id, zone_id, shape, x, y, w, h, min_pax, max_pax) VALUES ('1S', 1, 'square', 5, 5, 9, 9, 2, 4)"),
  )
})

test('min_pax greater than max_pax is rejected', () => {
  const db = freshDb()
  assert.throws(() =>
    db.exec("INSERT INTO tables (id, zone_id, shape, x, y, w, h, min_pax, max_pax) VALUES ('X1', 1, 'square', 5, 5, 9, 9, 5, 4)"),
  )
})

test('shape, type and status outside the set are rejected', () => {
  const db = freshDb()
  assert.throws(() =>
    db.exec("INSERT INTO tables (id, zone_id, shape, x, y, w, h, min_pax, max_pax) VALUES ('X2', 1, 'hexagon', 5, 5, 9, 9, 2, 4)"),
  )
  assert.throws(() => insertBooking(db, '1S', BookingStatus.seated, 'otro'))
  assert.throws(() => insertBooking(db, '1S', 'dormida'))
})

test('the index prevents two seated on the same table but allows several finished', () => {
  const db = freshDb()
  insertBooking(db, '1S', BookingStatus.seated)
  assert.throws(() => insertBooking(db, '1S', BookingStatus.seated), /UNIQUE/)
  insertBooking(db, '2S', BookingStatus.seated) // another table: no problem
  insertBooking(db, '1S', BookingStatus.finished)
  insertBooking(db, '1S', BookingStatus.finished)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE table_id = '1S'").get() as { n: number }).n, 3)
})

test('a seated one requires a start time and a finished one an end time', () => {
  const db = freshDb()
  assert.throws(() =>
    db.exec(`INSERT INTO bookings (type, table_id, pax, status, created_by, created_at) VALUES ('${BookingType.walkIn}', '1S', 2, '${BookingStatus.seated}', 1, 1)`),
  )
  assert.throws(() =>
    db.exec(`INSERT INTO bookings (type, table_id, pax, status, seated_at, created_by, created_at) VALUES ('${BookingType.walkIn}', '1S', 2, '${BookingStatus.finished}', 1, 1, 1)`),
  )
})
