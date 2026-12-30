import type { DatabaseSync } from 'node:sqlite'
import type { Msg } from '../i18n/core.ts'
import type { ChangeLogKind } from '../lib/stored-values.ts'
import { loadMsg } from './messages.ts'

export const TRACKING_LIMIT = 200

// `action` is the Spanish text stored with the row; `message` (key + parameters) lets each viewer read it in their language (null for old rows).
export type ConfigChange = { id: number; kind: ChangeLogKind; action: string; message: Msg | null; at: number; user: string }

// `active` is "blocking right now". `state`: active, scheduled (not started), ended (its end time passed by itself) or closed (someone
// unblocked it or cancelled it). `startsAt` is the scheduled start (null = started when it was made); `endsAt` null = until unblocked.
export type BlockState = 'active' | 'scheduled' | 'ended' | 'closed'

export type BlockEntry = {
  id: number
  tableId: string
  reason: string | null
  blockedAt: number
  blockedBy: string
  startsAt: number | null
  endsAt: number | null
  unblockedAt: number | null
  unblockedBy: string | null
  active: boolean
  state: BlockState
}

// Changes to schedules and rules, from newest to oldest.
export function listConfigLog(db: DatabaseSync): ConfigChange[] {
  const rows = db
    .prepare(
      `SELECT l.id, l.kind, l.action, l.key, l.params, l.created_at, u.email
       FROM config_log l JOIN users u ON u.id = l.user_id
       ORDER BY l.created_at DESC, l.id DESC LIMIT ?`,
    )
    .all(TRACKING_LIMIT) as { id: number; kind: ChangeLogKind; action: string; key: string | null; params: string | null; created_at: number; email: string }[]
  return rows.map((r) => ({ id: r.id, kind: r.kind, action: r.action, message: loadMsg(r.key, r.params), at: r.created_at, user: r.email }))
}

// History of table blocks (active and closed), from newest to oldest.
export function listBlockTracking(db: DatabaseSync, now = Date.now()): BlockEntry[] {
  const rows = db
    .prepare(
      `SELECT b.id, b.table_id, b.reason, b.blocked_at, ub.email AS blocked_by, b.starts_at, b.ends_at, b.unblocked_at, uu.email AS unblocked_by
       FROM table_blocks b
       JOIN users ub ON ub.id = b.blocked_by
       LEFT JOIN users uu ON uu.id = b.unblocked_by
       ORDER BY b.blocked_at DESC, b.id DESC LIMIT ?`,
    )
    .all(TRACKING_LIMIT) as {
    id: number
    table_id: string
    reason: string | null
    blocked_at: number
    blocked_by: string
    starts_at: number | null
    ends_at: number | null
    unblocked_at: number | null
    unblocked_by: string | null
  }[]
  return rows.map((r) => {
    const state: BlockState =
      r.unblocked_at !== null ? 'closed' : r.ends_at !== null && r.ends_at <= now ? 'ended' : (r.starts_at ?? r.blocked_at) > now ? 'scheduled' : 'active'
    return {
      id: r.id,
      tableId: r.table_id,
      reason: r.reason,
      blockedAt: r.blocked_at,
      blockedBy: r.blocked_by,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      unblockedAt: r.unblocked_at,
      unblockedBy: r.unblocked_by,
      active: state === 'active',
      state,
    }
  })
}
