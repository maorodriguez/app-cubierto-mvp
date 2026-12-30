import type { DatabaseSync } from 'node:sqlite'
import type { Block } from '../lib/floor-plan.ts'
import { activeBlock, overlapsAny, validateRange, type RangeInput } from '../lib/block-range.ts'
import { BLOCK_REASON_MAX } from '../lib/reservations.ts'
import { DEFAULT_TIMEZONE } from './env.ts'
import { publish } from './events.ts'
import type { Result } from './walk-ins.ts'
import type { Msg } from '../i18n/core.ts'
import { BookingStatus } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'

export const ERR_BLOCKED = msg('error.table.blocked')
export const ERR_BLOCK_OCCUPIED = msg('error.table.blockOccupied')
export const ERR_BLOCK_NO_TABLE = msg('error.table.missing')
export const ERR_BLOCK_REASON = msg('error.block.reasonMax', { max: BLOCK_REASON_MAX })
export const ERR_BLOCK_RANGE = msg('error.block.range')
export const ERR_BLOCK_OVERLAP = msg('error.block.overlap')

type BlockResult<T> = ({ ok: true } & T) | { ok: false; error: Msg; fields?: Record<string, Msg> }

type Row = { id: number; table_id: string; reason: string | null; blocked_at: number; starts_at: number | null; ends_at: number | null }

// `since` is the effective start: the scheduled start, else the moment the block was made.
const toBlock = (r: Row): Block => ({ id: r.id, reason: r.reason, since: r.starts_at ?? r.blocked_at, endsAt: r.ends_at })

// Every block of the tables that has not been unblocked and has not ended at `now` (active ones and scheduled ones),
// grouped by table and ordered by start. Expired rows stay in the database as history and are never returned.
export function liveBlocksByTable(db: DatabaseSync, now = Date.now(), tableId?: string): Map<string, Block[]> {
  const rows = db
    .prepare(
      `SELECT id, table_id, reason, blocked_at, starts_at, ends_at FROM table_blocks
       WHERE unblocked_at IS NULL AND (ends_at IS NULL OR ends_at > ?) AND (? IS NULL OR table_id = ?)
       ORDER BY COALESCE(starts_at, blocked_at), id`,
    )
    .all(now, tableId ?? null, tableId ?? null) as Row[]
  const byTable = new Map<string, Block[]>()
  for (const r of rows) byTable.set(r.table_id, [...(byTable.get(r.table_id) ?? []), toBlock(r)])
  return byTable
}

export function listBlocks(db: DatabaseSync, tableId: string, now = Date.now()): Block[] {
  return liveBlocksByTable(db, now, tableId).get(tableId) ?? []
}

// The block that is active at `now`: started and not ended.
export const getBlock = (db: DatabaseSync, tableId: string, now = Date.now()): Block | null => activeBlock(listBlocks(db, tableId, now), now)

export const isBlocked = (db: DatabaseSync, tableId: string, now = Date.now()): boolean => getBlock(db, tableId, now) !== null

// Does a block of the table overlap [start, end)? Used for bookings, which hold a table for their rotation.
export const isBlockedDuring = (db: DatabaseSync, tableId: string, start: number, end: number, now = Date.now()): boolean =>
  overlapsAny(listBlocks(db, tableId, now), start, end)

// The ids of the live blocks of the table that overlap [start, end).
export const blocksDuring = (db: DatabaseSync, tableId: string, start: number, end: number, now = Date.now()): number[] =>
  listBlocks(db, tableId, now).filter((b) => overlapsAny([b], start, end)).map((b) => b.id)

// Blocking an already blocked table neither fails nor duplicates; an occupied table is rejected when the block starts now.
// The range is wall-clock in the restaurant's time zone; a block overlapping another one of the table is rejected.
export function blockTable(
  db: DatabaseSync,
  input: { tableId: string; reason?: string | null; userId: number } & RangeInput,
  now = Date.now(),
  tz = DEFAULT_TIMEZONE,
): BlockResult<{ block: Block; blocks: Block[] }> {
  const { tableId, userId } = input
  if (!db.prepare('SELECT 1 FROM tables WHERE id = ?').get(tableId)) return { ok: false, error: ERR_BLOCK_NO_TABLE }
  const reason = input.reason?.trim() || null
  if (reason && reason.length > BLOCK_REASON_MAX) return { ok: false, error: ERR_BLOCK_REASON }
  const range = validateRange(input, now, tz)
  if (!range.ok) return { ok: false, error: ERR_BLOCK_RANGE, fields: range.fields }

  const live = listBlocks(db, tableId, now)
  const immediate = range.startsAt === null
  const start = range.startsAt ?? now
  const end = range.endsAt ?? Infinity
  const clash = live.filter((b) => b.since < end && start < (b.endsAt ?? Infinity))
  if (clash.length > 0) {
    // Another device already blocked the table right now: nothing to add (the old idempotent behavior).
    const current = activeBlock(clash, now)
    if (immediate && current) return { ok: true, block: current, blocks: live }
    // The field error only goes where the user typed something; otherwise the general message is shown.
    const field = immediate ? 'end' : 'start'
    const typed = immediate ? input.endDate || input.endTime : true
    return { ok: false, error: ERR_BLOCK_OVERLAP, ...(typed ? { fields: { [field]: ERR_BLOCK_OVERLAP } } : {}) }
  }
  if (immediate && db.prepare(`SELECT 1 FROM bookings WHERE table_id = ? AND status = '${BookingStatus.seated}'`).get(tableId)) {
    return { ok: false, error: ERR_BLOCK_OCCUPIED }
  }
  const res = db
    .prepare('INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(tableId, reason, now, userId, range.startsAt, range.endsAt)
  const block: Block = { id: Number(res.lastInsertRowid), reason, since: range.startsAt ?? now, endsAt: range.endsAt }
  const blocks = listBlocks(db, tableId, now)
  publish(db, { type: 'table.block', tableId, block: activeBlock(blocks, now), blocks })
  return { ok: true, block, blocks }
}

// Idempotent: unblocking a table that is not blocked is not an error and changes nothing. Without `blockId` it ends the
// table's active block; with it, that block of the table (active, or scheduled to cancel it). Who and when are recorded.
export function unblockTable(
  db: DatabaseSync,
  input: { tableId: string; userId: number; blockId?: number },
  now = Date.now(),
): Result<{ unblocked: boolean; blocks: Block[] }> {
  const { tableId, userId } = input
  if (!db.prepare('SELECT 1 FROM tables WHERE id = ?').get(tableId)) return { ok: false, error: ERR_BLOCK_NO_TABLE }
  const target = input.blockId ?? getBlock(db, tableId, now)?.id
  const res =
    target === undefined
      ? { changes: 0 }
      : db
          .prepare('UPDATE table_blocks SET unblocked_at = ?, unblocked_by = ? WHERE id = ? AND table_id = ? AND unblocked_at IS NULL AND (ends_at IS NULL OR ends_at > ?)')
          .run(now, userId, target, tableId, now)
  const unblocked = Number(res.changes) > 0
  const blocks = listBlocks(db, tableId, now)
  if (unblocked) publish(db, { type: 'table.block', tableId, block: activeBlock(blocks, now), blocks })
  return { ok: true, unblocked, blocks }
}
