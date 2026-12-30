import type { DatabaseSync } from 'node:sqlite'
import type { Occupation, Plan, PlanTable, Shape } from '../lib/floor-plan.ts'
import { activeBlock } from '../lib/block-range.ts'
import { weekdayOf } from '../lib/availability.ts'
import { todayIn } from '../lib/dates.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { getRules } from './availability.ts'
import { liveBlocksByTable } from './blocks.ts'
import { DEFAULT_TIMEZONE } from './env.ts'

type TableRow = {
  id: string
  zone_id: number
  shape: Shape
  x: number
  y: number
  w: number
  h: number
  rotation: number
  min_pax: number
  max_pax: number
}

type OccupationRow = {
  id: number
  type: BookingType
  pax: number
  seated_at: number
  time: string | null
  customer_name: string | null
}

const toOccupation = (r: OccupationRow): Occupation => ({
  bookingId: r.id,
  type: r.type,
  pax: r.pax,
  seatedAt: r.seated_at,
  customerName: r.customer_name,
  scheduledTime: r.type === BookingType.reservation ? r.time : null,
})

const OCCUPATION_SELECT = `
  SELECT b.id, b.type, b.pax, b.seated_at, b.time, c.name AS customer_name
  FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
  WHERE b.status = '${BookingStatus.seated}'`

// Occupancy comes only from the table's active booking (`seated`): there are no duplicate counters.
export function getOccupation(db: DatabaseSync, tableId: string): Occupation | null {
  const row = db.prepare(`${OCCUPATION_SELECT} AND b.table_id = ?`).get(tableId) as OccupationRow | undefined
  return row ? toOccupation(row) : null
}

// Closing time of today's service (the date's exception, else the weekday's hours), for the "until the end of today" quick choice.
function closingTime(db: DatabaseSync, today: string): string | null {
  const rules = getRules(db, today)
  const day = rules.exceptions[today] ?? rules.service[weekdayOf(today)]
  return day?.open ? day.end : null
}

export function getPlan(db: DatabaseSync, now = Date.now(), tz = DEFAULT_TIMEZONE): Plan {
  const zones = db.prepare('SELECT id, name FROM zones ORDER BY position, id').all() as { id: number; name: string }[]
  const tableRows = db
    .prepare('SELECT id, zone_id, shape, x, y, w, h, rotation, min_pax, max_pax FROM tables ORDER BY zone_id, y, x')
    .all() as TableRow[]
  const active = new Map(
    (db.prepare(`${OCCUPATION_SELECT.replace('SELECT b.id,', 'SELECT b.table_id, b.id,')}`).all() as (OccupationRow & { table_id: string })[]).map(
      (r) => [r.table_id, toOccupation(r)] as const,
    ),
  )
  const blocks = liveBlocksByTable(db, now)
  const tables: PlanTable[] = tableRows.map((t) => ({
    id: t.id,
    zoneId: t.zone_id,
    shape: t.shape,
    x: t.x,
    y: t.y,
    w: t.w,
    h: t.h,
    rotation: t.rotation,
    minPax: t.min_pax,
    maxPax: t.max_pax,
    occupation: active.get(t.id) ?? null,
    block: activeBlock(blocks.get(t.id) ?? [], now),
    blocks: blocks.get(t.id) ?? [],
  }))
  return { zones, tables, serverNow: now, timezone: tz, todayClose: closingTime(db, todayIn(tz, now)) }
}
