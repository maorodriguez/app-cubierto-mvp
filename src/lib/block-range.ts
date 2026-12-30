import { addDays, isValidDate, todayIn } from './dates.ts'
import type { Block } from './floor-plan.ts'
import { msg, type Msg } from '../i18n/core.ts'

// Time ranges of table blocks: pure logic shared by server and client, no server or React imports.
// A block is live while it has not ended (`endsAt` is exclusive) and active once it has started (`since` is inclusive).

export const RANGE_MAX_DAYS = 365

const wall = (tz: string, ms: number) => {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]))
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second))
}

// Epoch milliseconds of a wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) in a time zone. The zone's offsets a day before
// and a day after bracket any DST change; each gives a candidate instant, valid if it reads back as the requested wall time.
// An ambiguous time (clocks go back) takes the first occurrence; a time that does not exist (clocks go forward) resolves to
// the next one that does, as `Date` does.
export function zonedToEpoch(date: string, time: string, tz: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const offsets = [guess - 86_400_000, guess + 86_400_000].map((t) => wall(tz, t) - t)
  const valid = offsets.map((o) => guess - o).filter((t) => wall(tz, t) === guess)
  return valid.length > 0 ? Math.min(...valid) : guess - Math.min(...offsets)
}

const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

export type RangeInput = { startDate?: string | null; startTime?: string | null; endDate?: string | null; endTime?: string | null }
export type RangeResult = { ok: true; startsAt: number | null; endsAt: number | null } | { ok: false; fields: Record<string, Msg> }

const given = (s: string | null | undefined): s is string => s !== undefined && s !== null && s.trim() !== ''

// One wall-clock value: both parts or none. Returns the instant, null for none, or the error for the field.
function instant(date: string | null | undefined, time: string | null | undefined, tz: string): number | null | Msg {
  if (!given(date) && !given(time)) return null
  if (!given(date) || !given(time)) return msg('error.block.rangeIncomplete')
  if (!isValidDate(date.trim()) || !validTime(time.trim())) return msg('error.block.rangeInvalid')
  return zonedToEpoch(date.trim(), time.trim(), tz)
}

const isMsg = (v: number | null | Msg): v is Msg => typeof v === 'object' && v !== null

// Validates the optional range of a new block. A start that is not in the future means "starts now" (null).
// Errors per field: `start` and `end`.
export function validateRange(input: RangeInput, now: number, tz: string): RangeResult {
  const start = instant(input.startDate, input.startTime, tz)
  const end = instant(input.endDate, input.endTime, tz)
  const fields: Record<string, Msg> = {}
  const limit = zonedToEpoch(addDays(todayIn(tz, now), RANGE_MAX_DAYS), '23:59', tz)
  if (isMsg(start)) fields.start = start
  else if (start !== null && start > limit) fields.start = msg('error.block.tooFar', { max: RANGE_MAX_DAYS })
  if (isMsg(end)) fields.end = end
  else if (end !== null) {
    if (end <= now) fields.end = msg('error.block.endPast')
    else if (end > limit) fields.end = msg('error.block.tooFar', { max: RANGE_MAX_DAYS })
    else if (start !== null && !isMsg(start) && start > now && end <= start) fields.end = msg('error.block.endBeforeStart')
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields }
  const startsAt = typeof start === 'number' && start > now ? start : null
  return { ok: true, startsAt, endsAt: typeof end === 'number' ? end : null }
}

type Span = Pick<Block, 'since' | 'endsAt'>

// Not ended yet: active now or still to start.
export const isLive = (b: Span, now: number): boolean => b.endsAt === null || b.endsAt > now

// Started (inclusive) and not ended (exclusive).
export const isActive = (b: Span, now: number): boolean => b.since <= now && isLive(b, now)

export const activeBlock = <B extends Span>(blocks: B[], now: number): B | null => blocks.find((b) => isActive(b, now)) ?? null

// Strict overlap with the interval [start, end): touching at an end does not count.
export const overlaps = (b: Span, start: number, end: number): boolean => b.since < end && start < (b.endsAt ?? Infinity)

export const overlapsAny = (blocks: Span[], start: number, end: number): boolean => blocks.some((b) => overlaps(b, start, end))

// Is the instant inside any of the blocks (start included, end excluded)?
export const blockedAt = (blocks: Span[], ms: number): boolean => blocks.some((b) => isActive(b, ms))

// The next instant after `now` at which any block starts or ends, or null: when the plan has to be re-read.
export function nextBoundary(blocks: Span[], now: number): number | null {
  let next: number | null = null
  for (const b of blocks) for (const t of [b.since, b.endsAt]) if (t !== null && t > now && (next === null || t < next)) next = t
  return next
}
