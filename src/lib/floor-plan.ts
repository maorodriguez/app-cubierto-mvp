// Floor plan logic shared by server and client: no server or React imports.
import type { BookingType } from './stored-values.ts'

export type Shape = 'square' | 'circle' | 'rectangle'

export type Occupation = {
  bookingId: number
  type: BookingType
  pax: number
  seatedAt: number
  // Bookings only: customer and scheduled time (HH:MM).
  customerName: string | null
  scheduledTime: string | null
}

export type PlanZone = { id: number; name: string }

// Table out of service: optional reason, since when (its start, epoch ms) and when it lifts by itself (null = until unblocked).
export type Block = { id: number; reason: string | null; since: number; endsAt: number | null }

export type PlanTable = {
  id: string
  zoneId: number
  shape: Shape
  x: number
  y: number
  w: number
  h: number
  rotation: number
  minPax: number
  maxPax: number
  occupation: Occupation | null
  // The block that is active now, and every block of the table that has not ended or been unblocked (active first, then the scheduled ones).
  block: Block | null
  blocks: Block[]
}

// `timezone` converts wall-clock values; `todayClose` is the closing time (HH:MM) of today's service, if there is one.
export type Plan = { zones: PlanZone[]; tables: PlanTable[]; serverNow: number; timezone: string; todayClose: string | null }

// Logical canvas: the x, y, w, h of the tables are in these units.
export const CANVAS = { w: 100, h: 62.5 }

// A table can take a party now: free, not blocked and big enough. A minimum above the party does not exclude it.
export const canTake = (t: PlanTable, pax: number) => !t.occupation && !t.block && t.maxPax >= pax

// The offered tables by zone, in plan order; a zone with none is left out.
export function tablesByZone(plan: Pick<Plan, 'zones' | 'tables'>, offered: (t: PlanTable) => boolean) {
  return plan.zones
    .map((zone) => ({ zone, tables: plan.tables.filter((t) => t.zoneId === zone.id && offered(t)) }))
    .filter((g) => g.tables.length > 0)
}

export function zoneOccupancy(tables: PlanTable[]): { seated: number; capacity: number } {
  let seated = 0
  let capacity = 0
  for (const t of tables) {
    capacity += t.maxPax
    seated += t.occupation?.pax ?? 0
  }
  return { seated, capacity }
}

// HH:MM:SS, never negative (a clock that is ahead must not show odd times).
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

export type Chair = { x: number; y: number; rotate: number }

// Position of each chair along the table edge, in % of its box (0-100); `rotate` points the mark outward.
export function chairPositions(shape: Shape, count: number): Chair[] {
  if (count <= 0) return []
  if (shape === 'circle') {
    return Array.from({ length: count }, (_, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count
      return { x: 50 + 50 * Math.cos(angle), y: 50 + 50 * Math.sin(angle), rotate: (angle * 180) / Math.PI + 90 }
    })
  }
  const top = Math.ceil(count / 2)
  const bottom = count - top
  const row = (n: number, y: number, rotate: number) =>
    Array.from({ length: n }, (_, i) => ({ x: ((i + 1) / (n + 1)) * 100, y, rotate }))
  return [...row(top, 0, 0), ...row(bottom, 100, 180)]
}
