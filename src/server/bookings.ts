import type { DatabaseSync } from 'node:sqlite'
import type { Origin, Reservation, ReservationStatus } from '../lib/reservations.ts'
import { BookingType } from '../lib/stored-values.ts'

type Row = {
  id: number
  type: BookingType
  status: ReservationStatus
  table_id: string
  zone_name: string
  pax: number
  date: string | null
  time: string | null
  origin: Origin | null
  notes: string | null
  seated_at: number | null
  finished_at: number | null
  cancelled_at: number | null
  customer_id: number | null
  customer_name: string | null
  country_code: string | null
  phone: string | null
  customer_vip: number | null
  customer_blocked: number | null
}

const SELECT = `
  SELECT b.id, b.type, b.status, b.table_id, z.name AS zone_name, b.pax, b.date, b.time, b.origin, b.notes,
         b.seated_at, b.finished_at, b.cancelled_at,
         c.id AS customer_id, c.name AS customer_name, c.country_code, c.phone, c.vip AS customer_vip, c.blocked AS customer_blocked
  FROM bookings b
  JOIN tables t ON t.id = b.table_id
  JOIN zones z ON z.id = t.zone_id
  LEFT JOIN customers c ON c.id = b.customer_id`

const toReservation = (r: Row): Reservation => ({
  id: r.id,
  type: r.type,
  status: r.status,
  tableId: r.table_id,
  zoneName: r.zone_name,
  pax: r.pax,
  date: r.date,
  time: r.time,
  customer:
    r.customer_id === null ? null : { id: r.customer_id, name: r.customer_name!, countryCode: r.country_code!, phone: r.phone!, vip: r.customer_vip === 1, blocked: r.customer_blocked === 1 },
  origin: r.origin,
  notes: r.notes,
  seatedAt: r.seated_at,
  finishedAt: r.finished_at,
  cancelledAt: r.cancelled_at,
})

export function getBooking(db: DatabaseSync, id: number): Reservation | null {
  const row = db.prepare(`${SELECT} WHERE b.id = ?`).get(id) as Row | undefined
  return row ? toReservation(row) : null
}

// Bookings and walk-ins of a day, from the earliest to the latest time.
export function listBookingsByDate(db: DatabaseSync, date: string): Reservation[] {
  const rows = db.prepare(`${SELECT} WHERE b.date = ? ORDER BY b.time, b.id`).all(date) as Row[]
  return rows.map(toReservation)
}

// Bookings of a customer (no walk-ins), from most recent date and time to oldest.
export function listBookingsByCustomer(db: DatabaseSync, customerId: number, limit: number): Reservation[] {
  const rows = db
    .prepare(`${SELECT} WHERE b.customer_id = ? AND b.type = '${BookingType.reservation}' ORDER BY b.date DESC, b.time DESC, b.id DESC LIMIT ?`)
    .all(customerId, limit) as Row[]
  return rows.map(toReservation)
}
