import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { ERR_BLOCK_NO_TABLE, ERR_BLOCK_OCCUPIED, ERR_BLOCK_REASON, blockTable, getBlock, isBlocked, unblockTable } from '../src/server/blocks.ts'
import { getPlan } from '../src/server/floor-plan.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'

type Db = ReturnType<typeof freshDb>
const block = (db: Db, tableId = '5S', reason?: string | null, userId = 1, now = 1000) => blockTable(db, { tableId, reason, userId }, now)
const rows = (db: Db) => db.prepare('SELECT table_id, reason, blocked_at, blocked_by, unblocked_at, unblocked_by FROM table_blocks ORDER BY id').all().map((r) => ({ ...r }))

function capture(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('blocking with a reason stores reason, time and user', () => {
  const db = freshDb()
  assert.deepEqual(block(db, '5S', 'Pata rota', 2, 5000), { ok: true, block: { id: 1, reason: 'Pata rota', since: 5000, endsAt: null }, blocks: [{ id: 1, reason: 'Pata rota', since: 5000, endsAt: null }] })
  assert.deepEqual(rows(db), [{ table_id: '5S', reason: 'Pata rota', blocked_at: 5000, blocked_by: 2, unblocked_at: null, unblocked_by: null }])
  assert.equal(isBlocked(db, '5S'), true)
  assert.deepEqual(getBlock(db, '5S'), { id: 1, reason: 'Pata rota', since: 5000, endsAt: null })
})

test('no reason or a blank reason ends up with no reason; the reason is trimmed', () => {
  const db = freshDb()
  assert.deepEqual(block(db, '5S'), { ok: true, block: { id: 1, reason: null, since: 1000, endsAt: null }, blocks: [{ id: 1, reason: null, since: 1000, endsAt: null }] })
  assert.deepEqual(block(db, '6S', '   '), { ok: true, block: { id: 2, reason: null, since: 1000, endsAt: null }, blocks: [{ id: 2, reason: null, since: 1000, endsAt: null }] })
  assert.deepEqual(block(db, '7S', '  limpieza  '), { ok: true, block: { id: 3, reason: 'limpieza', since: 1000, endsAt: null }, blocks: [{ id: 3, reason: 'limpieza', since: 1000, endsAt: null }] })
})

test('reason of 200 characters yes, 201 no', () => {
  const db = freshDb()
  assert.equal(block(db, '5S', 'x'.repeat(200)).ok, true)
  assert.deepEqual(block(db, '6S', 'x'.repeat(201)), { ok: false, error: ERR_BLOCK_REASON })
  assert.equal(isBlocked(db, '6S'), false)
})

test('nonexistent table', () => {
  const db = freshDb()
  assert.deepEqual(block(db, 'ZZ'), { ok: false, error: ERR_BLOCK_NO_TABLE })
  assert.deepEqual(unblockTable(db, { tableId: 'ZZ', userId: 1 }), { ok: false, error: ERR_BLOCK_NO_TABLE })
})

test('an occupied table is not blocked', () => {
  const db = freshDb()
  seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 })
  assert.deepEqual(block(db, '5S'), { ok: false, error: ERR_BLOCK_OCCUPIED })
  assert.equal(isBlocked(db, '5S'), false)
})

test('blocking twice does not duplicate and keeps the first block', () => {
  const db = freshDb()
  block(db, '5S', 'primero', 1, 1000)
  assert.deepEqual(block(db, '5S', 'segundo', 2, 2000), { ok: true, block: { id: 1, reason: 'primero', since: 1000, endsAt: null }, blocks: [{ id: 1, reason: 'primero', since: 1000, endsAt: null }] })
  assert.equal(rows(db).length, 1)
})

test('unblocking closes the record, is idempotent and allows blocking again', () => {
  const db = freshDb()
  block(db, '5S', 'a', 1, 1000)
  assert.deepEqual(unblockTable(db, { tableId: '5S', userId: 2 }, 3000), { ok: true, unblocked: true, blocks: [] })
  assert.equal(isBlocked(db, '5S'), false)
  assert.deepEqual(rows(db), [{ table_id: '5S', reason: 'a', blocked_at: 1000, blocked_by: 1, unblocked_at: 3000, unblocked_by: 2 }])
  assert.deepEqual(unblockTable(db, { tableId: '5S', userId: 2 }), { ok: true, unblocked: false, blocks: [] })
  assert.deepEqual(unblockTable(db, { tableId: '6S', userId: 2 }), { ok: true, unblocked: false, blocks: [] }) // was never blocked
  block(db, '5S', 'b', 1, 4000)
  assert.equal(rows(db).length, 2)
  assert.equal(isBlocked(db, '5S'), true)
})

test('publishes table.block only when there is a change', () => {
  const db = freshDb()
  const cap = capture(db)
  try {
    block(db, '5S', 'x')
    block(db, '5S', 'otra vez') // no change
    unblockTable(db, { tableId: '5S', userId: 1 })
    unblockTable(db, { tableId: '5S', userId: 1 }) // no change
    block(db, 'ZZ') // rejection
  } finally {
    cap.stop()
  }
  assert.deepEqual(
    cap.events.flatMap((e) => (e.type === 'table.block' ? [[e.tableId, e.block?.reason ?? null]] : [])),
    [['5S', 'x'], ['5S', null]],
  )
})

test('getPlan returns the active block and only on the blocked table', () => {
  const db = freshDb()
  block(db, '5S', 'Pata rota', 1, 7000)
  block(db, '6S')
  unblockTable(db, { tableId: '6S', userId: 1 })
  const plan = getPlan(db)
  assert.deepEqual(plan.tables.find((t) => t.id === '5S')?.block, { id: 1, reason: 'Pata rota', since: 7000, endsAt: null })
  assert.equal(plan.tables.find((t) => t.id === '6S')?.block, null)
  assert.equal(plan.tables.filter((t) => t.block).length, 1)
})
