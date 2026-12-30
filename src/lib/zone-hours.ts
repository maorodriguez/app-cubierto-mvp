import { z } from 'zod'
import { weekdayOf, type Rules } from './availability.ts'
import { describeDays } from './capacity-limits.ts'
import { msg, zmsg, type Msg } from '../i18n/core.ts'
import type { Stamp } from './stamp.ts'

// Booking hours per zone: pure logic, no server or React.
// A zone with intervals for the weekday of a booking accepts it only inside one of them (start and end included).

export type ZoneHoursRow = { id: number; zoneId: number; zoneName: string; weekdays: number[]; start: string; end: string; stamp?: Stamp }

const intervalMsg = (i: { start: string; end: string }): Msg => msg('zone.interval', { start: i.start, end: i.end })

// Is a booking on a table of `zoneId` accepted by the zone's hours? Null if so (or if the zone has no hours that day);
// a date with an exception is not restricted by the zone hours, because the exception replaces them.
export function zoneRejection(rules: Pick<Rules, 'zoneHours' | 'exceptions'>, r: { date: string; time: string; zoneId: number | null }): { error: Msg } | null {
  if (r.zoneId === null || rules.exceptions[r.date]) return null
  const zone = rules.zoneHours[r.zoneId]
  const intervals = zone?.byWeekday[weekdayOf(r.date)]
  if (!zone || !intervals || intervals.length === 0) return null
  if (intervals.some((i) => r.time >= i.start && r.time <= i.end)) return null
  const sorted = [...intervals].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
  return { error: msg('error.availability.zoneHours', { zone: zone.name, ranges: sorted.map(intervalMsg) }) }
}

// --- Editor ---

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

// Errors per field: `zone`, `days`, `start` and `end`.
export const zoneHoursInputSchema = z
  .object({ zoneId: z.unknown().optional(), days: z.array(z.number().int().min(0).max(6)).optional(), start: z.string(), end: z.string() })
  .superRefine((v, ctx) => {
    if (typeof v.zoneId !== 'number' || !Number.isInteger(v.zoneId) || v.zoneId < 1) ctx.addIssue({ code: 'custom', path: ['zone'], message: zmsg('validation.zoneInvalid') })
    if (!v.days || v.days.length === 0) ctx.addIssue({ code: 'custom', path: ['days'], message: zmsg('validation.daysRequired') })
    else if (new Set(v.days).size !== v.days.length) ctx.addIssue({ code: 'custom', path: ['days'], message: zmsg('validation.repeatedDays') })
    if (!HHMM.test(v.start)) ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.timeFormat') })
    if (!HHMM.test(v.end)) ctx.addIssue({ code: 'custom', path: ['end'], message: zmsg('validation.timeFormat') })
    if (HHMM.test(v.start) && HHMM.test(v.end) && v.start >= v.end) ctx.addIssue({ code: 'custom', path: ['start'], message: zmsg('validation.startBeforeEnd') })
  })
  .transform((v) => ({ zoneId: v.zoneId as number,weekdays: [...(v.days as number[])].sort((a, b) => a - b), start: v.start, end: v.end }))

export type ZoneHoursInput = z.input<typeof zoneHoursInputSchema>

// 'Zone hours · Terrace · Saturday, Sunday: no hours → 12:00 - 16:00'; null in before or after = no hours (creation or removal).
export const describeZoneHoursChange = (zone: string, weekdays: number[], interval: { start: string; end: string }, created: boolean): Msg => {
  const range = `${interval.start} - ${interval.end}`
  return msg('log.zoneHours.change', { zone, days: describeDays(weekdays), before: created ? msg('zone.noHours') : range, after: created ? range : msg('zone.noHours') })
}
