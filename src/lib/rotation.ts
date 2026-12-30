import { z } from 'zod'
import { minutesOfDay } from './dates.ts'
import { describeDays, describeRestriction, PAX_BOUNDS, type Restriction } from './capacity-limits.ts'
import { ROTATION_MAX, ROTATION_MIN, type RotationRule, type Rules } from './availability.ts'
import { msg, zmsg, type Msg } from '../i18n/core.ts'
import type { Stamp } from './stamp.ts'

// Rotation by party size and zone: pure logic, no server or React.
// How long a booking holds its table: the most specific rule that matches it, else the general rotation.

export type RotationRow = RotationRule & { id: number; zoneName: string | null; stamp?: Stamp }

// A booking as the rules see it: party size, the zone of its table and the weekday of its date (0 = Sunday).
type Subject = { pax: number; zoneId: number | null; weekday: number }

// 'weekdays' column ('1,2,3', 0 = Sunday) as a list; null = every day.
export const parseWeekdays = (s: string | null): number[] | null => (s === null ? null : s.split(',').map(Number))

const matchesRule = (r: RotationRule, b: Subject): boolean =>
  (r.zoneId === null || r.zoneId === b.zoneId) &&
  (r.paxMin === null || b.pax >= r.paxMin) &&
  (r.paxMax === null || b.pax <= r.paxMax) &&
  (r.weekdays === null || r.weekdays.includes(b.weekday))

// Zone, party size range and weekdays count one each.
const specificity = (r: RotationRule): number => (r.zoneId !== null ? 1 : 0) + (r.paxMin !== null || r.paxMax !== null ? 1 : 0) + (r.weekdays !== null ? 1 : 0)

// Width of the party size range; an open end, or no range at all, is infinite.
const span = (r: RotationRule): number => (r.paxMin !== null && r.paxMax !== null ? r.paxMax - r.paxMin : Infinity)

// Is `r` a better match than `best`? A total order by key, so the result does not depend on the order of the rules:
// more restrictions, then the narrower party size span (a bounded range beats none or an open one), then the longest rotation (it protects the table).
// Rules equal on the whole key have the same minutes, so which of them is picked does not change the result.
const beats = (r: RotationRule, best: RotationRule): boolean => {
  if (specificity(r) !== specificity(best)) return specificity(r) > specificity(best)
  if (span(r) !== span(best)) return span(r) < span(best)
  return r.minutes > best.minutes
}

// The rule that decides is the best match; no match = the general rotation.
export function rotationFor(rules: Pick<Rules, 'rotationMinutes' | 'rotationRules'>, b: Subject): number {
  let best: RotationRule | null = null
  for (const r of rules.rotationRules) if (matchesRule(r, b) && (!best || beats(r, best))) best = r
  return best ? best.minutes : rules.rotationMinutes
}

// Do two bookings of the same table and day overlap? The earlier one holds the table for its own rotation; at the same time they overlap.
// Both are on the same day, so `weekday` is shared. With one rotation for everyone this is `|difference| < rotation`, the previous behavior.
export function clashes(
  existing: { time: string; pax: number },
  candidate: { time: string; pax: number },
  zoneId: number | null,
  rules: Pick<Rules, 'rotationMinutes' | 'rotationRules'>,
  weekday: number,
): boolean {
  const d = minutesOfDay(candidate.time) - minutesOfDay(existing.time)
  return d >= 0 ? d < rotationFor(rules, { pax: existing.pax, zoneId, weekday }) : -d < rotationFor(rules, { pax: candidate.pax, zoneId, weekday })
}

// --- Editor ---

// None or all seven days = no weekday restriction.
const normalizeDays = (days: unknown): number[] | null => (Array.isArray(days) && days.length > 0 && days.length < 7 ? [...(days as number[])].sort((a, b) => a - b) : null)

// Errors per field: `zone`, `paxMin`, `paxMax`, `days`, `minutes` and `restriction` (no zone, no party size and no days).
export const rotationRuleInputSchema = z
  .object({ zoneId: z.unknown().optional(), paxMin: z.unknown().optional(), paxMax: z.unknown().optional(), days: z.unknown().optional(), minutes: z.unknown().optional() })
  .superRefine((v, ctx) => {
    const has = (x: unknown) => x !== undefined && x !== null
    if (has(v.zoneId) && (typeof v.zoneId !== 'number' || !Number.isInteger(v.zoneId) || v.zoneId < 1)) ctx.addIssue({ code: 'custom', path: ['zone'], message: zmsg('validation.zoneInvalid') })
    let boundsOk = true
    for (const field of ['paxMin', 'paxMax'] as const) {
      const n = v[field]
      if (!has(n)) continue
      if (typeof n !== 'number' || !Number.isInteger(n)) ctx.addIssue({ code: 'custom', path: [field], message: zmsg('validation.integer') })
      else if (n < PAX_BOUNDS.min || n > PAX_BOUNDS.max) ctx.addIssue({ code: 'custom', path: [field], message: zmsg('validation.paxBounds', PAX_BOUNDS) })
      else continue
      boundsOk = false
    }
    if (boundsOk && typeof v.paxMin === 'number' && typeof v.paxMax === 'number' && v.paxMin > v.paxMax) ctx.addIssue({ code: 'custom', path: ['paxMin'], message: zmsg('validation.paxMinMax') })
    // A list of days is valid with integers 0-6 and no repeats; none or all seven restrict nothing.
    let days: number[] | null = null
    let daysOk = true
    if (has(v.days)) {
      const list = v.days
      if (!Array.isArray(list) || list.some((d) => typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6)) {
        ctx.addIssue({ code: 'custom', path: ['days'], message: zmsg('validation.daysInvalid') })
        daysOk = false
      } else if (new Set(list).size !== list.length) {
        ctx.addIssue({ code: 'custom', path: ['days'], message: zmsg('validation.repeatedDays') })
        daysOk = false
      } else days = normalizeDays(list)
    }
    if (!has(v.zoneId) && !has(v.paxMin) && !has(v.paxMax) && days === null && daysOk) ctx.addIssue({ code: 'custom', path: ['restriction'], message: zmsg('validation.rotationRestriction') })
    if (typeof v.minutes !== 'number' || Number.isNaN(v.minutes)) ctx.addIssue({ code: 'custom', path: ['minutes'], message: zmsg('validation.rotationRequired') })
    else if (!Number.isInteger(v.minutes)) ctx.addIssue({ code: 'custom', path: ['minutes'], message: zmsg('validation.integer') })
    else if (v.minutes < ROTATION_MIN) ctx.addIssue({ code: 'custom', path: ['minutes'], message: zmsg('validation.minMinutes', { min: ROTATION_MIN }) })
    else if (v.minutes > ROTATION_MAX) ctx.addIssue({ code: 'custom', path: ['minutes'], message: zmsg('validation.maxMinutes', { max: ROTATION_MAX }) })
  })
  .transform((v) => ({
    zoneId: (v.zoneId ?? null) as number | null,
    paxMin: (v.paxMin ?? null) as number | null,
    paxMax: (v.paxMax ?? null) as number | null,
    weekdays: normalizeDays(v.days),
    minutes: v.minutes as number,
  }))

export type RotationRuleInput = z.input<typeof rotationRuleInputSchema>

// 'of 6 to 12 people in Terrace · Saturday'; days alone: 'Saturday'.
// A rule always restricts something (schema and table CHECK), so `base` or `days` is set and the `!` is safe.
export function describeRotationRestriction(r: Restriction & { weekdays?: number[] | null }): Msg {
  const base = describeRestriction(r)
  const days = r.weekdays ? describeDays(r.weekdays) : null
  return base && days ? msg('rotation.restriction.withDays', { restriction: base, days }) : (base ?? days)!
}

// 'Turnover for parties of 6 to 12 in Terrace · Saturday: no rule → 150 min'; null in before or after = no rule (creation or removal).
export function describeRotationChange(r: Restriction & { weekdays?: number[] | null }, before: number | null, after: number | null): Msg | null {
  if (before === after) return null
  const v = (n: number | null): Msg => (n === null ? msg('rotation.noRule') : msg('rotation.minutes', { minutes: n }))
  return msg('log.rotation.change', { restriction: describeRotationRestriction(r), before: v(before), after: v(after) })
}
