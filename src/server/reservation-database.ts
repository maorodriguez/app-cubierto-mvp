import type { DatabaseSync } from 'node:sqlite'
import { normalizePage } from '../lib/customers.ts'
import { RECORD_PAGE_SIZE, type RecordFilters } from '../lib/reservation-database.ts'
import type { ReservationStatus } from '../lib/reservations.ts'
import { customerTextMatch } from './customers.ts'
import { BookingStatus, BookingType, Origin } from '../lib/stored-values.ts'

export type RecordRow = {
  id: number
  date: string
  time: string
  status: ReservationStatus
  pax: number
  zoneName: string
  tableId: string
  origin: Origin | null
  createdAt: number
  createdBy: string // email of the restaurant user who created it
  notes: string | null
  customer: { id: number; name: string; countryCode: string; phone: string; email: string | null; birthday: string | null; vip: boolean; blocked: boolean }
}

export type RecordPage = { items: RecordRow[]; total: number; page: number; pages: number; pageSize: number }

type Row = {
  id: number
  date: string
  time: string
  status: ReservationStatus
  pax: number
  zone_name: string
  table_id: string
  origin: Origin | null
  created_at: number
  created_by_email: string
  notes: string | null
  customer_id: number
  name: string
  country_code: string
  phone: string
  email: string | null
  birthday: string | null
  vip: number
  blocked: number
}

const FROM = `
  FROM bookings b
  JOIN customers c ON c.id = b.customer_id
  JOIN tables t ON t.id = b.table_id
  JOIN zones z ON z.id = t.zone_id
  JOIN users u ON u.id = b.created_by`

function conditions(f: RecordFilters, today: string): { where: string; params: (string | number)[] } {
  const conds = [`b.type = '${BookingType.reservation}'`]
  const params: (string | number)[] = []
  const q = f.q.trim()
  if (q) {
    const match = customerTextMatch(q)
    conds.push(match.sql)
    params.push(...match.params)
  }
  if (f.from) (conds.push('b.date >= ?'), params.push(f.from))
  if (f.to) (conds.push('b.date <= ?'), params.push(f.to))
  if (f.status !== 'all') (conds.push('b.status = ?'), params.push(BookingStatus[f.status]))
  if (f.zone !== null) (conds.push('z.id = ?'), params.push(f.zone))
  if (f.table) (conds.push('b.table_id = ?'), params.push(f.table))
  if (f.origin !== 'all') (conds.push('b.origin = ?'), params.push(Origin[f.origin]))
  if (f.min !== null) (conds.push('b.pax >= ?'), params.push(f.min))
  if (f.max !== null) (conds.push('b.pax <= ?'), params.push(f.max))
  if (f.birthday) (conds.push('c.birthday LIKE ?'), params.push(`${today.slice(5, 7)}-%`))
  return { where: `WHERE ${conds.join(' AND ')}`, params }
}

// All bookings (not walk-ins), from most recent date and time to oldest, with server-side filters and pagination.
export function listReservationRecords(db: DatabaseSync, filters: RecordFilters, today: string): RecordPage {
  const { where, params } = conditions(filters, today)
  const total = (db.prepare(`SELECT COUNT(*) AS n ${FROM} ${where}`).get(...params) as { n: number }).n
  const pages = Math.max(1, Math.ceil(total / RECORD_PAGE_SIZE))
  const page = Math.min(normalizePage(filters.page), pages)
  const rows = db
    .prepare(
      `SELECT b.id, b.date, b.time, b.status, b.pax, z.name AS zone_name, b.table_id, b.origin, b.created_at, u.email AS created_by_email, b.notes,
              c.id AS customer_id, c.name, c.country_code, c.phone, c.email, c.birthday, c.vip, c.blocked
       ${FROM} ${where} ORDER BY b.date DESC, b.time DESC, b.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, RECORD_PAGE_SIZE, (page - 1) * RECORD_PAGE_SIZE) as Row[]
  return { items: rows.map(toRecordRow), total, page, pages, pageSize: RECORD_PAGE_SIZE }
}

const toRecordRow = (r: Row): RecordRow => ({
  id: r.id,
  date: r.date,
  time: r.time,
  status: r.status,
  pax: r.pax,
  zoneName: r.zone_name,
  tableId: r.table_id,
  origin: r.origin,
  createdAt: r.created_at,
  createdBy: r.created_by_email,
  notes: r.notes,
  customer: { id: r.customer_id, name: r.name, countryCode: r.country_code, phone: r.phone, email: r.email || null, birthday: r.birthday, vip: r.vip === 1, blocked: r.blocked === 1 },
})

// Every booking that matches the criteria (no paging), in the order of the screen, up to `max`; `truncated` if there were more.
export function listRecordRows(db: DatabaseSync, filters: RecordFilters, today: string, max: number): { items: RecordRow[]; truncated: boolean } {
  const { where, params } = conditions(filters, today)
  const rows = db
    .prepare(
      `SELECT b.id, b.date, b.time, b.status, b.pax, z.name AS zone_name, b.table_id, b.origin, b.created_at, u.email AS created_by_email, b.notes,
              c.id AS customer_id, c.name, c.country_code, c.phone, c.email, c.birthday, c.vip, c.blocked
       ${FROM} ${where} ORDER BY b.date DESC, b.time DESC, b.id DESC LIMIT ?`,
    )
    .all(...params, max + 1) as Row[]
  return { items: rows.slice(0, max).map(toRecordRow), truncated: rows.length > max }
}

export type RecordOptions = { zones: { id: number; name: string }[]; tables: { id: string; zoneId: number }[] }

// Zones and tables for the filter selectors.
export function getRecordOptions(db: DatabaseSync): RecordOptions {
  const zones = db.prepare('SELECT id, name FROM zones ORDER BY position, id').all() as RecordOptions['zones']
  const tables = (db.prepare('SELECT id, zone_id FROM tables ORDER BY zone_id, id').all() as { id: string; zone_id: number }[]).map((t) => ({ id: t.id, zoneId: t.zone_id }))
  return { zones, tables }
}
