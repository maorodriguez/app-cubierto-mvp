import type { Reservation } from './reservations.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

export type HourGroup = { time: string; items: Reservation[]; walkIns: number; bookings: number; people: number }

const active = (b: Reservation) => b.status !== BookingStatus.cancelled

// Groups by time (earliest to latest); the counters do not count cancelled ones.
export function groupByHour(items: Reservation[]): HourGroup[] {
  const sorted = [...items].sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.id - b.id)
  const groups: HourGroup[] = []
  for (const b of sorted) {
    const time = b.time ?? ''
    let g = groups[groups.length - 1]
    if (!g || g.time !== time) groups.push((g = { time, items: [], walkIns: 0, bookings: 0, people: 0 }))
    g.items.push(b)
    if (active(b)) {
      if (b.type === BookingType.walkIn) g.walkIns++
      else g.bookings++
      g.people += b.pax
    }
  }
  return groups
}

export type ZoneSummary = { zone: string; bookings: number; tables: number; people: number; walkIns: number }

// One row per zone, in the given order, not counting cancelled ones; zones with no activity come out with zeros.
export function zoneSummary(zones: string[], items: Reservation[]): ZoneSummary[] {
  return zones.map((zone) => {
    const mine = items.filter((b) => b.zoneName === zone && active(b))
    return {
      zone,
      bookings: mine.filter((b) => b.type === BookingType.reservation).length,
      tables: new Set(mine.map((b) => b.tableId)).size,
      people: mine.reduce((n, b) => n + b.pax, 0),
      walkIns: mine.filter((b) => b.type === BookingType.walkIn).length,
    }
  })
}
