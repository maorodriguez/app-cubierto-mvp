import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DatabaseSync } from 'node:sqlite'
import { freshDb } from './helpers.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

const block = (db: DatabaseSync, table: string, by = 1) =>
  db.prepare('INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by) VALUES (?, ?, 1, ?)').run(table, 'Pata rota', by)

test('only one active block per table, but other tables can', () => {
  const db = freshDb()
  block(db, '5S')
  assert.throws(() => block(db, '5S'), /UNIQUE/)
  block(db, '6S')
})

test('after unblocking it can be blocked again and both records remain', () => {
  const db = freshDb()
  block(db, '5S')
  db.exec('UPDATE table_blocks SET unblocked_at = 2, unblocked_by = 2')
  block(db, '5S')
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM table_blocks WHERE table_id = '5S'").get() as { n: number }).n, 2)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM table_blocks WHERE unblocked_at IS NULL").get() as { n: number }).n, 1)
})

test('unblocked_at and unblocked_by go together', () => {
  const db = freshDb()
  block(db, '5S')
  assert.throws(() => db.exec('UPDATE table_blocks SET unblocked_at = 2'), /CHECK/)
  assert.throws(() => db.exec('UPDATE table_blocks SET unblocked_by = 2'), /CHECK/)
})

test('nonexistent table and user are rejected', () => {
  const db = freshDb()
  assert.throws(() => block(db, 'ZZ'), /FOREIGN/)
  assert.throws(() => block(db, '5S', 999), /FOREIGN/)
})

test('bookings accepts updated_at and updated_by (and they are optional)', () => {
  const db = freshDb()
  db.exec(`INSERT INTO bookings (type, table_id, pax, status, seated_at, created_by, created_at) VALUES ('${BookingType.walkIn}', '1S', 2, '${BookingStatus.seated}', 1, 1, 1)`)
  const row = db.prepare('SELECT updated_at, updated_by FROM bookings').get() as { updated_at: number | null; updated_by: number | null }
  assert.deepEqual({ ...row }, { updated_at: null, updated_by: null })
  db.exec('UPDATE bookings SET updated_at = 5, updated_by = 2')
  assert.equal((db.prepare('SELECT updated_by AS u FROM bookings').get() as { u: number }).u, 2)
  assert.throws(() => db.exec('UPDATE bookings SET updated_by = 999'), /FOREIGN/)
})
