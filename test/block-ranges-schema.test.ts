import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb } from './helpers.ts'
import { blockTable, getBlock, isBlocked, unblockTable } from '../src/server/blocks.ts'
import { getPlan } from '../src/server/floor-plan.ts'
import { listBlockTracking } from '../src/server/tracking.ts'

const FILE = '020_block_ranges.sql'

// A restaurant database as it was before this change (every migration but this one) with an open block in it.
function legacyDb() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) if (f < FILE) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x'), (2, 'b@x.co', 'x')")
  db.exec("INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by) VALUES ('5S', 'Pata rota', 1000, 1)")
  db.exec("INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by, unblocked_at, unblocked_by) VALUES ('6S', 'vieja', 500, 1, 900, 2)")
  return db
}
const migrate = (db: DatabaseSync) => db.exec(readFileSync(`migrations/${FILE}`, 'utf8'))
const insert = (db: DatabaseSync, table: string, startsAt: number | null, endsAt: number | null, closed = false) =>
  db
    .prepare(`INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by, starts_at, ends_at${closed ? ', unblocked_at, unblocked_by' : ''}) VALUES (?, NULL, 100, 1, ?, ?${closed ? ', 200, 1' : ''})`)
    .run(table, startsAt, endsAt)

test('the migration applies over a database with an open block and keeps it blocked with no end', () => {
  const db = legacyDb()
  migrate(db)
  const row = db.prepare("SELECT starts_at, ends_at, unblocked_at FROM table_blocks WHERE table_id = '5S'").get() as Record<string, number | null>
  assert.deepEqual({ ...row }, { starts_at: null, ends_at: null, unblocked_at: null })
  assert.equal(isBlocked(db, '5S', 2000), true)
  assert.equal(isBlocked(db, '5S', 10 ** 13), true) // nothing ends it
  assert.deepEqual(getBlock(db, '5S', 2000), { id: 1, reason: 'Pata rota', since: 1000, endsAt: null })
  assert.equal(isBlocked(db, '6S', 2000), false) // the closed one stays closed
})

test('the existing block can still be unblocked and the table blocked again after the migration', () => {
  const db = legacyDb()
  migrate(db)
  assert.deepEqual(unblockTable(db, { tableId: '5S', userId: 2 }, 3000), { ok: true, unblocked: true, blocks: [] })
  assert.equal(blockTable(db, { tableId: '5S', userId: 1 }, 4000).ok, true)
  assert.equal(listBlockTracking(db, 5000).length, 3)
  assert.equal(listBlockTracking(db, 5000).find((b) => b.reason === 'Pata rota')?.state, 'closed')
})

test('the plan and the tracking read the pre-migration rows', () => {
  const db = legacyDb()
  migrate(db)
  const plan = getPlan(db, 2000)
  assert.deepEqual(plan.tables.find((t) => t.id === '5S')?.blocks, [{ id: 1, reason: 'Pata rota', since: 1000, endsAt: null }])
  const entry = listBlockTracking(db, 2000).find((b) => b.tableId === '5S')!
  assert.deepEqual([entry.state, entry.startsAt, entry.endsAt, entry.active], ['active', null, null, true])
})

test('a table can have several blocks that are not closed, but only one open-ended immediate one', () => {
  const db = freshDb()
  insert(db, '5S', 1000, 2000)
  insert(db, '5S', 3000, 4000)
  insert(db, '5S', 5000, null) // scheduled with no end is not the legacy shape
  insert(db, '5S', null, 9000)
  insert(db, '5S', null, null)
  assert.throws(() => insert(db, '5S', null, null), /UNIQUE/)
  insert(db, '6S', null, null)
})

test('a closed open-ended block does not stop a new one', () => {
  const db = freshDb()
  insert(db, '5S', null, null, true)
  insert(db, '5S', null, null)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM table_blocks WHERE table_id = '5S'").get() as { n: number }).n, 2)
})

test('the end must be after the effective start', () => {
  const db = freshDb()
  assert.throws(() => insert(db, '5S', 2000, 2000), /CHECK/)
  assert.throws(() => insert(db, '5S', 2000, 1500), /CHECK/)
  assert.throws(() => insert(db, '5S', null, 100), /CHECK/) // blocked_at is 100: it must end after it
  insert(db, '5S', null, 101)
})
