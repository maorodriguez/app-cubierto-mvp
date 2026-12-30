import { z } from 'zod'
import { addDays, isValidDate, minutesOfDay } from './dates.ts'
import { ScheduleKind } from './stored-values.ts'
import { msg, zmsg, type Msg } from '../i18n/core.ts'

// Availability rules: pure logic, no server or React.

export type Kind = ScheduleKind

// A day is closed or open with a start and end time (HH:MM). `undefined` = not defined (no restriction).
export type DaySchedule = { open: false } | { open: true; start: string; end: string }
// Index = day of the week per Date.getUTCDay(): 0 = Sunday.
export type WeekSchedule = Partial<Record<number, DaySchedule>>

// Exception for a specific date: replaces that day's booking hours.
export type DateException = DaySchedule & { reason: string | null }

// Booking intervals of a zone by weekday (0 = Sunday); a weekday without intervals is not restricted. `name` is for the messages.
export type ZoneInterval = { start: string; end: string }
export type ZoneHours = Record<number, { name: string; byWeekday: Partial<Record<number, ZoneInterval[]>> }>

// Rotation time for bookings of a zone, a party size range and/or some weekdays (null = not restricted on that dimension; weekdays 0 = Sunday, sorted).
export type RotationRule = { zoneId: number | null; paxMin: number | null; paxMax: number | null; weekdays: number[] | null; minutes: number }

export type Rules = {
  service: WeekSchedule
  bookings: WeekSchedule
  exceptions: Record<string, DateException> // by date 'YYYY-MM-DD'; empty = no exceptions
  zoneHours: ZoneHours // by zone id; empty = no zone restriction
  rotationRules: RotationRule[] // empty = the general rotation for everyone
  rotationMinutes: number
  anticipationMinutes: number // 0 = no minimum
  maxAdvanceDays: number | null // null = no limit
}

export const DEFAULT_ROTATION_MINUTES = 120
export const DEFAULT_RULES: Rules = {
  service: {},
  bookings: {},
  exceptions: {},
  zoneHours: {},
  rotationRules: [],
  rotationMinutes: DEFAULT_ROTATION_MINUTES,
  anticipationMinutes: 0,
  maxAdvanceDays: null,
}

// Name of each weekday (0 = Sunday) as a message, in the viewer's language.
const WEEKDAY_KEYS = ['weekday.0', 'weekday.1', 'weekday.2', 'weekday.3', 'weekday.4', 'weekday.5', 'weekday.6'] as const
export const weekdayMsg = (weekday: number): Msg => msg(WEEKDAY_KEYS[weekday])
// The screen shows the days from Monday to Sunday.
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay()

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

// Hours in which bookings are accepted on a date: that date's exception if there is one; otherwise the day-of-week booking hours,
// otherwise the opening hours, otherwise none (no restriction).
export function reservationWindow(rules: Rules, date: string): DaySchedule | null {
  const exception = rules.exceptions[date]
  if (exception) return exception.open ? { open: true, start: exception.start, end: exception.end } : { open: false }
  const weekday = weekdayOf(date)
  return rules.bookings[weekday] ?? rules.service[weekday] ?? null
}

export type Rejection = { field: 'date' | 'time'; error: Msg }

// Is a booking accepted at this date and time? Returns the rejection reason or null.
// Order: maximum days → closed day → outside hours (valid start and end) → anticipation (wall-clock minutes from now, across midnight).
// The date's exception, if any, replaces the weekly hours in the two middle steps.
export function checkReservation(
  rules: Rules,
  r: { date: string; time: string },
  now: { date: string; time: string },
): Rejection | null {
  if (rules.maxAdvanceDays !== null && daysBetween(now.date, r.date) > rules.maxAdvanceDays) {
    return { field: 'date', error: msg('error.availability.maxAdvance', { days: rules.maxAdvanceDays }) }
  }
  const window = reservationWindow(rules, r.date)
  if (window) {
    if (!window.open) {
      const reason = rules.exceptions[r.date]?.reason
      return { field: 'date', error: reason ? msg('error.availability.closedDayReason', { reason }) : msg('error.availability.closedDay') }
    }
    if (r.time < window.start || r.time > window.end) {
      return { field: 'time', error: msg('error.availability.outsideHours', { start: window.start, end: window.end }) }
    }
  }
  const lead = daysBetween(now.date, r.date) * 1440 + minutesOfDay(r.time) - minutesOfDay(now.time)
  if (rules.anticipationMinutes > 0 && r.date >= now.date && lead < rules.anticipationMinutes) {
    return { field: 'time', error: msg('error.availability.minAnticipation', { count: minutesToHours(rules.anticipationMinutes) }) }
  }
  return null
}

// Does the `inner` schedule fall outside the `outer` schedule? Undefined in either one means no restriction.
export function scheduleOutsideWindow(inner: DaySchedule | undefined, outer: DaySchedule | undefined): boolean {
  if (!inner || !inner.open || !outer) return false
  if (!outer.open) return true
  return inner.start < outer.start || inner.end > outer.end
}

// --- Editor schemas ---

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

export const dayInputSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  mode: z.enum(['none', 'closed', 'open']),
  start: z.string().optional(),
  end: z.string().optional(),
})

export const scheduleInputSchema = z
  .object({
    kind: z.enum(ScheduleKind),
    days: z.array(dayInputSchema).length(7, zmsg('validation.allSevenDays')),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<number>()
    v.days.forEach((d, i) => {
      if (seen.has(d.weekday)) ctx.addIssue({ code: 'custom', path: ['days', i, 'weekday'], message: zmsg('validation.repeatedDay') })
      seen.add(d.weekday)
      if (d.mode !== 'open') return
      if (!d.start || !HHMM.test(d.start)) ctx.addIssue({ code: 'custom', path: ['days', i, 'start'], message: zmsg('validation.timeFormat') })
      if (!d.end || !HHMM.test(d.end)) ctx.addIssue({ code: 'custom', path: ['days', i, 'end'], message: zmsg('validation.timeFormat') })
      if (d.start && d.end && HHMM.test(d.start) && HHMM.test(d.end) && d.start >= d.end) {
        ctx.addIssue({ code: 'custom', path: ['days', i, 'start'], message: zmsg('validation.startBeforeEnd') })
      }
    })
  })

export type ScheduleInput = z.input<typeof scheduleInputSchema>

export const ROTATION_MIN = 15
export const ROTATION_MAX = 480

export const rulesInputSchema = z.object({
  rotationMinutes: z
    .number(zmsg('validation.rotationRequired'))
    .int(zmsg('validation.integer'))
    .min(ROTATION_MIN, zmsg('validation.minMinutes', { min: ROTATION_MIN }))
    .max(ROTATION_MAX, zmsg('validation.maxMinutes', { max: ROTATION_MAX })),
  anticipationMinutes: z
    .number(zmsg('validation.anticipationRequired'))
    .int(zmsg('validation.integer'))
    .min(0, zmsg('validation.notNegative'))
    .max(1440, zmsg('validation.maxHours', { max: 24 })),
  maxAdvanceDays: z.number(zmsg('validation.numberRequired')).int(zmsg('validation.integer')).min(1, zmsg('validation.minDays', { count: 1 })).max(365, zmsg('validation.maxDays', { count: 365 })).nullable(),
})

export type RulesInput = z.input<typeof rulesInputSchema>

// The minimum lead time is typed in hours and stored in minutes; a comma also works as the decimal mark.
// Two decimals are enough to get every stored minute back.
export const minutesToHours = (m: number): number => Math.round((m / 60) * 100) / 100
export const hoursToMinutes = (s: string): number | undefined => (s.trim() === '' ? undefined : Math.round(Number(s.replace(',', '.')) * 60))

// --- Exceptions by date ---

export const EXCEPTION_REASON_MAX = 100
export const EXCEPTION_MAX_DAYS = 730 // up to two years from today

// The date cannot be earlier than today or more than two years away; errors are per field (date, start, end, reason).
export const exceptionInputSchema = (today: string) =>
  z
    .object({
      date: z.string(zmsg('validation.dateRequired')),
      mode: z.enum(['closed', 'open']),
      start: z.string().optional(),
      end: z.string().optional(),
      reason: z
        .string()
        .optional()
        .transform((v) => v?.trim() || undefined)
        .pipe(z.string().max(EXCEPTION_REASON_MAX, zmsg('validation.maxChars', { max: EXCEPTION_REASON_MAX })).optional()),
    })
    .superRefine((v, ctx) => {
      if (!isValidDate(v.date)) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.dateInvalid') })
      else if (v.date < today) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.datePast') })
      else if (v.date > addDays(today, EXCEPTION_MAX_DAYS)) ctx.addIssue({ code: 'custom', path: ['date'], message: zmsg('validation.dateTooFar') })
      if (v.mode !== 'open') return
      if (!v.start || !HHMM.test(v.start)) ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.timeFormat') })
      if (!v.end || !HHMM.test(v.end)) ctx.addIssue({ code: 'custom', path: ['end'], message: zmsg('validation.timeFormat') })
      if (v.start && v.end && HHMM.test(v.start) && HHMM.test(v.end) && v.start >= v.end) {
        ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.startBeforeEnd') })
      }
    })

export type ExceptionInput = z.input<ReturnType<typeof exceptionInputSchema>>

export function describeException(e: DateException | undefined): Msg {
  if (!e) return msg('exception.state.none')
  if (e.open) return e.reason ? msg('exception.state.hoursReason', { start: e.start, end: e.end, reason: e.reason }) : msg('exception.state.hours', { start: e.start, end: e.end })
  return e.reason ? msg('exception.state.closedReason', { reason: e.reason }) : msg('exception.state.closed')
}

// null if nothing changed (the reason counts too).
export function describeExceptionChange(date: string, before: DateException | undefined, after: DateException | undefined): Msg | null {
  const b = describeException(before)
  const a = describeException(after)
  return JSON.stringify(b) === JSON.stringify(a) ? null : msg('log.exception.change', { date, before: b, after: a })
}

// --- Change log text ---

export function describeSchedule(d: DaySchedule | undefined): Msg {
  if (!d) return msg('schedule.state.undefined')
  return d.open ? msg('exception.state.hours', { start: d.start, end: d.end }) : msg('schedule.state.closed')
}

const sameSchedule = (a: DaySchedule | undefined, b: DaySchedule | undefined) => JSON.stringify(describeSchedule(a)) === JSON.stringify(describeSchedule(b))

// null if nothing changed.
export function describeScheduleChange(kind: Kind, weekday: number, before: DaySchedule | undefined, after: DaySchedule | undefined): Msg | null {
  if (sameSchedule(before, after)) return null
  return msg(kind === ScheduleKind.service ? 'log.schedule.service' : 'log.schedule.bookings', { day: weekdayMsg(weekday), before: describeSchedule(before), after: describeSchedule(after) })
}

export type RuleKey = 'rotationMinutes' | 'anticipationMinutes' | 'maxAdvanceDays'

const RULE_LABEL: Record<RuleKey, Msg> = {
  rotationMinutes: msg('rule.rotation'),
  anticipationMinutes: msg('rule.anticipation'),
  maxAdvanceDays: msg('rule.maxAdvance'),
}

const ruleValue = (v: number | null): string | Msg => (v === null ? msg('rule.unlimited') : String(v))

// null if nothing changed. Units go at the end: "Rotation: 120 → 90 min". The minimum notice is logged in hours, as it is typed.
export function describeRuleChange(key: RuleKey, before: number | null, after: number | null): Msg | null {
  if (before === after) return null
  if (key === 'anticipationMinutes') {
    // never null; kept as numbers so each language shows its decimal mark
    return msg('log.rule.change', { rule: RULE_LABEL[key], before: minutesToHours(before!), after: msg('rule.hours', { count: minutesToHours(after!) }), unit: '' })
  }
  const unit: string | Msg = key === 'maxAdvanceDays' ? (after === null ? '' : msg('rule.unit.days')) : msg('rule.unit.minutes')
  return msg('log.rule.change', { rule: RULE_LABEL[key], before: ruleValue(before), after: ruleValue(after), unit })
}
