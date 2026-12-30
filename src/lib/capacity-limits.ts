import { z } from 'zod'
import { WEEKDAY_ORDER, weekdayMsg, weekdayOf } from './availability.ts'
import { addDays, isValidDate } from './dates.ts'
import { LimitKind } from './stored-values.ts'
import { msg, zmsg, type Msg } from '../i18n/core.ts'
export type { LimitKind }

// Capacity limits per time slot: pure logic, no server or React.
// A booking counts in the slot by its start time; the start and the end belong to the slot.


// Scope: days of the week (0 = Sunday, like `schedules`) or a specific date, never both.
// Optional restriction: only bookings of a zone (the zone of their table) and/or of a party size range (inclusive, either bound optional).
// `zoneName` is filled by the server for texts; undefined/null in the restriction fields means "no restriction".
export type Restriction = { zoneId?: number | null; zoneName?: string | null; paxMin?: number | null; paxMax?: number | null }
export type CapacityLimit = { id: number; kind: LimitKind; weekdays: number[] | null; date: string | null; start: string; end: string; max: number } & Restriction

// An already made (non-cancelled) booking on the date being checked.
export type Booked = { time: string; pax: number; zoneId?: number | null }

export const KIND_LABEL: Record<LimitKind, Msg> = { [LimitKind.people]: msg('limit.label.people'), [LimitKind.bookings]: msg('limit.label.bookings') }
// '1 persona', '40 personas' / '1 booking', '40 bookings'
export const countLabel = (kind: LimitKind, n: number): Msg => (kind === LimitKind.people ? msg('people.count', { count: n }) : msg('bookings.count', { count: n }))
export const MAX_BY_KIND: Record<LimitKind, number> = { [LimitKind.people]: 5000, [LimitKind.bookings]: 1000 }
export const PAX_BOUNDS = { min: 1, max: 500 } // party size range of a limit
export const LIMIT_MAX_DAYS = 730 // a specific date, up to two years from today

export const applies = (l: CapacityLimit, date: string): boolean => (l.date !== null ? l.date === date : (l.weekdays ?? []).includes(weekdayOf(date)))

// Does a booking fall under the limit's restriction? An unrestricted limit matches every booking.
export const matches = (l: Restriction, b: { pax: number; zoneId?: number | null }): boolean =>
  (l.zoneId == null || l.zoneId === b.zoneId) && (l.paxMin == null || b.pax >= l.paxMin) && (l.paxMax == null || b.pax <= l.paxMax)

const inWindow = (l: Pick<CapacityLimit, 'start' | 'end'>, time: string) => time >= l.start && time <= l.end

// 'of 6 to 12 people', 'in Terrace' or both ('of 6 to 12 people in Terrace'); null without restriction.
export function describeRestriction(l: Restriction): Msg | null {
  const pax =
    l.paxMin != null && l.paxMax != null
      ? msg('limit.pax.range', { min: l.paxMin, max: l.paxMax })
      : l.paxMin != null
        ? msg('limit.pax.min', { min: l.paxMin })
        : l.paxMax != null
          ? msg('limit.pax.max', { max: l.paxMax })
          : null
  const zone = l.zoneId != null ? msg('limit.zone.in', { zone: l.zoneName ?? String(l.zoneId) }) : null
  return pax && zone ? msg('limit.restriction.both', { pax, zone }) : (pax ?? zone)
}

export const limitMessage = (l: Pick<CapacityLimit, 'kind' | 'max' | 'start' | 'end'> & Restriction): Msg => {
  const restriction = describeRestriction(l)
  const base = { limit: countLabel(l.kind, l.max), start: l.start, end: l.end }
  return restriction ? msg('error.limit.reachedWith', { ...base, restriction }) : msg('error.limit.reached', base)
}

// Does the booking fit? `existing` are the non-cancelled bookings of that date, excluding the one being edited.
// If several limits fail, returns the one with the lowest maximum (the most restrictive; ties broken by type and by time).
export function checkLimits(limits: CapacityLimit[], r: { date: string; time: string; pax: number; zoneId?: number | null }, existing: Booked[]): { error: Msg } | null {
  const failed = limits
    .filter((l) => applies(l, r.date) && inWindow(l, r.time) && matches(l, r))
    .filter((l) => {
      const used = existing.filter((b) => inWindow(l, b.time) && matches(l, b)).reduce((n, b) => n + (l.kind === LimitKind.people ? b.pax : 1), 0)
      return used + (l.kind === LimitKind.people ? r.pax : 1) > l.max
    })
    .sort((a, b) => a.max - b.max || a.kind.localeCompare(b.kind) || a.start.localeCompare(b.start))
  return failed.length ? { error: limitMessage(failed[0]) } : null
}

// --- Editor ---

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

// Errors are per field: `scope` (no scope or both), `days`, `date`, `start`, `end` and `max`.
export const limitInputSchema = (today: string) =>
  z
    .object({
      kind: z.enum(LimitKind),
      days: z.array(z.number().int().min(0).max(6)).optional(),
      date: z.string().optional(),
      start: z.string(),
      end: z.string(),
      max: z.number().optional(), // validated below so that all errors come out at once
      zoneId: z.number().nullish(), // that the zone exists is checked on the server
      paxMin: z.number().nullish(),
      paxMax: z.number().nullish(),
    })
    .superRefine((v, ctx) => {
      const hasDays = !!v.days && v.days.length > 0
      const hasDate = !!v.date
      if (hasDays === hasDate) ctx.addIssue({ code: 'custom', path: ['scope'], message: zmsg('validation.scopeOneOf') })
      if (hasDays && new Set(v.days).size !== v.days!.length) ctx.addIssue({ code: 'custom', path: ['days'], message: zmsg('validation.repeatedDays') })
      if (hasDate && !hasDays) {
        if (!isValidDate(v.date!)) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.dateInvalid') })
        else if (v.date! < today) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.datePast') })
        else if (v.date! > addDays(today, LIMIT_MAX_DAYS)) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.dateTooFar') })
      }
      if (!HHMM.test(v.start)) ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.timeFormat') })
      if (!HHMM.test(v.end)) ctx.addIssue({ code: 'custom', path: ['end'], message: zmsg('validation.timeFormat') })
      if (HHMM.test(v.start) && HHMM.test(v.end) && v.start >= v.end) ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.startBeforeEnd') })
      if (v.max === undefined || Number.isNaN(v.max)) ctx.addIssue({ code: 'custom', path: ['max'], message: zmsg('validation.maxRequired') })
      else if (!Number.isInteger(v.max)) ctx.addIssue({ code: 'custom', path: ['max'], message: zmsg('validation.integer') })
      else {
        if (v.max < 1) ctx.addIssue({ code: 'custom', path: ['max'], message: zmsg('validation.maxPositive') })
        else if (v.max > MAX_BY_KIND[v.kind]) ctx.addIssue({ code: 'custom', path: ['max'], message: zmsg('validation.maxBy', { max: MAX_BY_KIND[v.kind], kind: KIND_LABEL[v.kind] }) })
      }
    })
    .superRefine((v, ctx) => {
      const bound = (field: 'paxMin' | 'paxMax', n: number | null | undefined) => {
        if (n == null) return true
        if (!Number.isInteger(n)) ctx.addIssue({ code: 'custom', path: [field], message: zmsg('validation.integer') })
        else if (n < PAX_BOUNDS.min || n > PAX_BOUNDS.max) ctx.addIssue({ code: 'custom', path: [field], message: zmsg('validation.paxBounds', PAX_BOUNDS) })
        else return true
        return false
      }
      if (v.zoneId != null && (!Number.isInteger(v.zoneId) || v.zoneId < 1)) ctx.addIssue({ code: 'custom', path: ['zone'], message: zmsg('validation.zoneInvalid') })
      const okMin = bound('paxMin', v.paxMin)
      const okMax = bound('paxMax', v.paxMax)
      if (okMin && okMax && v.paxMin != null && v.paxMax != null && v.paxMin > v.paxMax) ctx.addIssue({ code: 'custom', path: ['paxMin'], message: zmsg('validation.paxMinMax') })
    })
    .transform((v) => ({
      kind: v.kind,
      weekdays: v.days && v.days.length > 0 ? [...v.days].sort((a, b) => a - b) : null,
      date: v.days && v.days.length > 0 ? null : (v.date ?? null),
      start: v.start,
      end: v.end,
      max: v.max as number,
      zoneId: v.zoneId ?? null,
      paxMin: v.paxMin ?? null,
      paxMax: v.paxMax ?? null,
    }))

export type LimitInput = z.input<ReturnType<typeof limitInputSchema>>
export type ParsedLimit = z.output<ReturnType<typeof limitInputSchema>>

// --- Textos ---

// 'every day', 'Monday to Friday' or the names of Monday to Sunday separated by commas.
export function describeDays(days: number[]): Msg {
  const set = new Set(days)
  if (set.size === 7) return msg('days.all')
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return msg('days.weekdays')
  return msg('scope.days', { list: WEEKDAY_ORDER.filter((d) => set.has(d)).map(weekdayMsg) })
}

export const describeScope = (l: Pick<CapacityLimit, 'weekdays' | 'date'>): Msg => (l.date ? msg('scope.date', { date: l.date }) : describeDays(l.weekdays ?? []))

// 'People limit · Monday to Friday · 20:00 - 22:00'
export function describeLimit(l: Pick<CapacityLimit, 'kind' | 'weekdays' | 'date' | 'start' | 'end'> & Restriction): Msg {
  const restriction = describeRestriction(l)
  const base = { kind: KIND_LABEL[l.kind], scope: describeScope(l), start: l.start, end: l.end }
  return restriction ? msg('limit.describeWith', { ...base, restriction }) : msg('limit.describe', base)
}

// null if the maximum did not change. `null` in before or after = no limit (creation or removal).
export function describeLimitChange(l: Pick<CapacityLimit, 'kind' | 'weekdays' | 'date' | 'start' | 'end'> & Restriction, before: number | null, after: number | null): Msg | null {
  if (before === after) return null
  const v = (n: number | null): string | Msg => (n === null ? msg('limit.unlimited') : String(n))
  return msg('log.limit.change', { limit: describeLimit(l), before: v(before), after: v(after) })
}
