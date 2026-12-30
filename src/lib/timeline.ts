import { weekdayOf, type RotationRule } from './availability.ts'
import { overlaps, zonedToEpoch } from './block-range.ts'
import { addDays, minutesOfDay, timeIn } from './dates.ts'
import type { Block as TableBlock, PlanTable, PlanZone } from './floor-plan.ts'
import type { Reservation } from './reservations.ts'
import { rotationFor } from './rotation.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

// Timeline per table: pure logic (axis, blocks, conflicts and lanes), no server or React.
// Minutes are minutes of the day in the restaurant's wall-clock time (0–1440).

export const SLOT_MINUTES = 30
export const MIN_BLOCK_MINUTES = 30
export const DEFAULT_WINDOW = { start: '11:00', end: '23:00' } // if the day has no defined hours

export type TimelineBlock = {
  booking: Reservation
  start: number
  end: number
  lane: number
  conflict: boolean // overlaps another non-cancelled block of the same table
  cancelled: boolean // only drawn with the Canceladas filter
}

// `block` is the table's block that touches the displayed date (or, without `blocks` in the input, the one active now) and
// `bands` are the blocked parts of that date as minutes of the day (clamped to 0-1440).
export type BlockBand = { start: number; end: number }
export type TimelineRow = { table: Pick<PlanTable, 'id' | 'zoneId' | 'maxPax'>; block: TableBlock | null; bands: BlockBand[]; blocks: TimelineBlock[]; lanes: number }
export type TimelineZone = { id: number; name: string; rows: TimelineRow[] }

export type Timeline = {
  start: number
  end: number
  slots: number
  zones: TimelineZone[]
  nowMinute: number | null // only today and within the axis
}

export type TimelineInput = {
  zones: PlanZone[]
  tables: (Pick<PlanTable, 'id' | 'zoneId' | 'maxPax' | 'block'> & { blocks?: TableBlock[] })[]
  items: Reservation[] // already filtered by text, type and status
  rotationMinutes: number
  rotationRules?: RotationRule[] // a block lasts the rotation of its party size and zone; absent = the general one
  window: { start: string; end: string } | null
  zoneName: string | null // zone filter; null = all
  showCancelled: boolean
  date: string
  today: string
  nowMs: number
  timezone: string
}

const clamp = (n: number) => Math.min(1440, Math.max(0, n))

// How much time a booking or a walk-in takes up: see design.md.
export function blockInterval(b: Reservation, o: { rotationMinutes: number; date: string; today: string; nowMs: number; timezone: string; minBlock?: number }): { start: number; end: number } {
  const start = minutesOfDay(b.time ?? '00:00')
  const isToday = o.date === o.today
  const nowMin = minutesOfDay(timeIn(o.timezone, o.nowMs))
  let end: number
  if (b.type === BookingType.reservation) {
    end = start + o.rotationMinutes
    if (b.status === BookingStatus.seated && isToday && nowMin > end) end = nowMin // went over its time
  } else if (b.status === BookingStatus.finished && b.finishedAt !== null) {
    end = minutesOfDay(timeIn(o.timezone, b.finishedAt))
    if (end < start) end = 1440 // ended after midnight
  } else if (b.status === BookingStatus.seated && isToday) {
    end = nowMin
  } else {
    end = start + o.rotationMinutes // another date with no end time
  }
  end = Math.max(end, start + (o.minBlock ?? MIN_BLOCK_MINUTES))
  return { start: clamp(start), end: clamp(end) }
}

// Distributes the blocks of a row into lanes (the first free one) so that overlapping ones are all visible.
function assignLanes(blocks: TimelineBlock[]): number {
  const laneEnds: number[] = []
  for (const b of [...blocks].sort((a, c) => a.start - c.start || a.end - c.end || a.booking.id - c.booking.id)) {
    let lane = laneEnds.findIndex((end) => end <= b.start)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = b.end
    b.lane = lane
  }
  return Math.max(1, laneEnds.length)
}

export function buildTimeline(input: TimelineInput): Timeline {
  const o = { rotationMinutes: input.rotationMinutes, date: input.date, today: input.today, nowMs: input.nowMs, timezone: input.timezone }
  const rotationRules = input.rotationRules ?? []
  const weekday = weekdayOf(input.date) // the rules that apply depend on the day shown
  const zoneOf = new Map(input.tables.map((t) => [t.id, t.zoneId] as const))
  const dayStart = zonedToEpoch(input.date, '00:00', input.timezone)
  const dayEnd = zonedToEpoch(addDays(input.date, 1), '00:00', input.timezone)
  // Wall-clock minute of the day (as the axis and the bookings use), so a day with a DST change lines up.
  const toMinute = (ms: number) => (ms <= dayStart ? 0 : ms >= dayEnd ? 1440 : minutesOfDay(timeIn(input.timezone, ms)))
  const byTable = new Map<string, TimelineBlock[]>()
  const holdEnd = new Map<Reservation, number>()
  for (const booking of input.items) {
    const cancelled = booking.status === BookingStatus.cancelled
    if (cancelled && !input.showCancelled) continue
    const rotationMinutes = rotationFor({ rotationMinutes: o.rotationMinutes, rotationRules }, { pax: booking.pax, zoneId: zoneOf.get(booking.tableId) ?? null, weekday })
    const { start, end } = blockInterval(booking, { ...o, rotationMinutes })
    // The conflict uses the time the table is really held (a rotation shorter than the minimum drawn block still counts as it is).
    holdEnd.set(booking, blockInterval(booking, { ...o, rotationMinutes, minBlock: 0 }).end)
    const list = byTable.get(booking.tableId) ?? []
    list.push({ booking, start, end, lane: 0, conflict: false, cancelled })
    byTable.set(booking.tableId, list)
  }

  const zones: TimelineZone[] = input.zones
    .filter((z) => input.zoneName === null || z.name === input.zoneName)
    .map((z) => ({
      id: z.id,
      name: z.name,
      rows: input.tables
        .filter((t) => t.zoneId === z.id)
        .map((t): TimelineRow => {
          const blocks = byTable.get(t.id) ?? []
          // Conflict: strict overlap between non-cancelled blocks; touching at an end does not count.
          const live = blocks.filter((b) => !b.cancelled)
          for (const a of live) a.conflict = live.some((c) => c !== a && a.start < holdEnd.get(c.booking)! && c.start < holdEnd.get(a.booking)!)
          const blockedToday = t.blocks?.filter((b) => overlaps(b, dayStart, dayEnd))
          const bands = (blockedToday ?? []).map((b) => ({ start: toMinute(b.since), end: toMinute(b.endsAt ?? dayEnd) }))
          return { table: { id: t.id, zoneId: t.zoneId, maxPax: t.maxPax }, block: blockedToday ? (blockedToday[0] ?? null) : t.block, bands, blocks, lanes: assignLanes(blocks) }
        }),
    }))

  // Axis: the day's hours (or 11:00–23:00), extended by any block, in 30-minute columns.
  const base = input.window ?? DEFAULT_WINDOW
  let start = minutesOfDay(base.start)
  let end = minutesOfDay(base.end)
  for (const z of zones) for (const r of z.rows) for (const b of r.blocks) (start = Math.min(start, b.start), (end = Math.max(end, b.end)))
  start = clamp(Math.floor(start / SLOT_MINUTES) * SLOT_MINUTES)
  end = clamp(Math.ceil(end / SLOT_MINUTES) * SLOT_MINUTES)

  const nowMin = minutesOfDay(timeIn(input.timezone, input.nowMs))
  const nowMinute = input.date === input.today && nowMin >= start && nowMin <= end ? nowMin : null
  return { start, end, slots: (end - start) / SLOT_MINUTES, zones, nowMinute }
}

// 'HH:MM' of a minute of the day (1440 is shown as 24:00).
export const hhmm = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
