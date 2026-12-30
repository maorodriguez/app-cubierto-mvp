import { z } from 'zod'
import { EXCEPTION_MAX_DAYS, HHMM } from './availability.ts'
import { addDays, isValidDate } from './dates.ts'
import { tagKey } from './tags.ts'
import { zmsg } from '../i18n/core.ts'

// Events of the restaurant's calendar: rules shared by the form and the server.

export const EVENT_NAME_MAX = 100
export const EVENT_PRICE_MAX = 60
export const EVENT_DESCRIPTION_MAX = 1000
export const EVENT_CAPACITY_MAX = 5000
export const EVENT_MAX_DAYS = EXCEPTION_MAX_DAYS // two years from today, as schedule exceptions
export const EVENT_PAGE_SIZE = 25
export const UPCOMING_LIMIT = 10

export type CalendarEvent = {
  id: number
  name: string
  date: string
  start: string
  end: string
  capacity: number | null
  price: string | null
  description: string | null
  active: boolean
  version: number
}

const optionalText = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => v?.trim() || null)
    .pipe(z.string().max(max, zmsg('validation.maxChars', { max })).nullable())

// `keptDate` is the date the event already has: left unchanged, it skips the past and two-year checks.
export const calendarEventSchema = (today: string, keptDate?: string) =>
  z.object({
    name: z
      .string(zmsg('validation.nameRequired'))
      .trim()
      .max(EVENT_NAME_MAX, zmsg('validation.maxChars', { max: EVENT_NAME_MAX }))
      // Only a name of accepted length goes on: normalizing a very long run of accents blocks the server.
      .pipe(
        z
          .string()
          // Characters that show nothing (zero-width ones, Hangul fillers, the blank braille cell, annotation marks) do not make a name.
          .refine((v) => tagKey(v.replace(/[\p{Default_Ignorable_Code_Point}\u2800\ufff9-\ufffb]/gu, '')) !== '', zmsg('validation.nameRequired'))
          .refine((v) => !/\p{Cc}/u.test(v), zmsg('validation.invalid')),
      ),
    date: z.string(zmsg('validation.dateRequired')).superRefine((v, ctx) => {
      const fail = (key: 'validation.dateRequired' | 'validation.dateInvalid' | 'validation.datePast' | 'validation.dateTooFar') => ctx.addIssue({ code: 'custom', message: zmsg(key) })
      if (!v) fail('validation.dateRequired')
      else if (!isValidDate(v)) fail('validation.dateInvalid')
      else if (v === keptDate) return
      else if (v < today) fail('validation.datePast')
      else if (v > addDays(today, EVENT_MAX_DAYS)) fail('validation.dateTooFar')
    }),
    start: z.string(zmsg('validation.timeFormat')).regex(HHMM, zmsg('validation.timeFormat')),
    end: z.string(zmsg('validation.timeFormat')).regex(HHMM, zmsg('validation.timeFormat')),
    capacity: z
      .string(zmsg('validation.integer'))
      .nullish()
      .transform((v, ctx) => {
        const text = v?.trim()
        if (!text) return null
        const n = Number(text)
        const key = !/^-?\d+$/.test(text) ? zmsg('validation.integer') : n < 1 || n > EVENT_CAPACITY_MAX ? zmsg('validation.paxBounds', { min: 1, max: EVENT_CAPACITY_MAX }) : null
        if (key) ctx.addIssue({ code: 'custom', message: key })
        return n
      }),
    price: optionalText(EVENT_PRICE_MAX),
    description: optionalText(EVENT_DESCRIPTION_MAX),
    active: z.boolean().default(true),
  })
    // Runs even when another field failed, so that every field gets its message at once.
    .refine((v) => !(HHMM.test(v.start) && HHMM.test(v.end) && v.start >= v.end), {
      path: ['start'],
      message: zmsg('validation.startBeforeEnd'),
      when: ({ value }) => typeof value === 'object' && value !== null,
    })

export type CalendarEventData = z.output<ReturnType<typeof calendarEventSchema>>

// --- Month grid ---

export const monthStart = (date: string): string => `${date.slice(0, 7)}-01`

// First day of the month before (-1) or after (1) the month of `date`.
export const shiftMonth = (date: string, by: 1 | -1): string => monthStart(addDays(monthStart(date), by === 1 ? 31 : -1))

// The weeks of the month, Monday first; null fills the days of the neighbouring months.
export function monthWeeks(date: string): (string | null)[][] {
  const first = monthStart(date)
  const cells: (string | null)[] = Array((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7).fill(null)
  // A counted number of days: comparing date texts never ends in December 9999, where the next day is written "+010000-01".
  for (let i = 0; i < 31; i++) {
    const day = addDays(first, i)
    if (day.startsWith(first.slice(0, 7))) cells.push(day)
  }
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
}
