import { z } from 'zod'
import { DEFAULT_ROTATION_MINUTES } from './availability.ts'
import { isValidDate, minutesOfDay } from './dates.ts'
import { msg, toMsg, zmsg, type Msg } from '../i18n/core.ts'
import { BookingStatus, BookingType, Origin } from './stored-values.ts'

export const ORIGINS = [{ value: Origin.phone }, { value: Origin.instagram }, { value: Origin.web }, { value: Origin.google }, { value: Origin.metaAds }, { value: Origin.restaurant }] as const

export type { Origin }

// The origin as a message (translated where it is shown); empty text if there is none.
const ORIGIN_KEY = {
  [Origin.phone]: 'origin.phone',
  [Origin.instagram]: 'origin.instagram',
  [Origin.web]: 'origin.web',
  [Origin.google]: 'origin.google',
  [Origin.metaAds]: 'origin.metaAds',
  [Origin.restaurant]: 'origin.restaurant',
} as const
export const originMsg = (o: Origin | null): Msg | string => (o ? msg(ORIGIN_KEY[o]) : '')

// Default rotation value (minutes). The actual rotation is configurable (see availability.ts).
export const STAY_MINUTES = DEFAULT_ROTATION_MINUTES

// There is an overlap if the scheduled times (HH:MM, same day) are less than `rotation` minutes apart.
export const overlaps = (a: string, b: string, rotation = STAY_MINUTES): boolean => Math.abs(minutesOfDay(a) - minutesOfDay(b)) < rotation

export const normalizePhone = (s: string): string => s.replace(/[\s-]/g, '')
// A search text that reads as a phone, with or without its "+" dialing code. A lone "+" does not.
export const looksLikePhone = (s: string): boolean => /^\+?[\d\s-]+$/.test(s)

export const NOTES_MAX = 500

export const CUSTOMER_NAME_MAX = 100
export const CUSTOMER_EMAIL_MAX = 254 // RFC 5321

export const customerSchema = z.object({
  name: z.string().trim().min(1, zmsg('validation.nameRequired')).max(CUSTOMER_NAME_MAX, zmsg('validation.maxChars', { max: CUSTOMER_NAME_MAX })),
  countryCode: z
    .string()
    .trim()
    // Leading zeros of the dialing code are not part of it ("+057" is "+57"): one identity per customer, so the blacklist cannot be dodged by format.
    .transform((v) => v.replace(/^\+0+(?=\d)/, '+'))
    .pipe(z.string().regex(/^\+\d{1,4}$/, zmsg('validation.countryCode')))
    .default('+57'),
  phone: z
    .string()
    .transform(normalizePhone)
    .pipe(z.string().regex(/^\d{6,15}$/, zmsg('validation.phoneLength'))),
  email: z
    .string()
    .trim()
    .max(CUSTOMER_EMAIL_MAX, zmsg('validation.maxChars', { max: CUSTOMER_EMAIL_MAX }))
    .optional()
    .transform((v) => v || undefined)
    .pipe(z.email(zmsg('validation.emailInvalid')).optional()),
})

export const reservationSchema = z.object({
  customer: customerSchema,
  date: z.string().refine(isValidDate, zmsg('validation.dateInvalid')),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, zmsg('validation.timeFormat')),
  pax: z.number(zmsg('validation.paxRequired')).int(zmsg('validation.paxInteger')).min(1, zmsg('validation.paxMin')),
  tableId: z.string().min(1, zmsg('validation.tableRequired')),
  origin: z.enum(ORIGINS.map((o) => o.value) as [Origin, ...Origin[]], zmsg('validation.originRequired')),
  notes: z
    .string()
    .max(NOTES_MAX, zmsg('validation.maxChars', { max: NOTES_MAX }))
    .optional()
    .transform((v) => v?.trim() || undefined),
})

// Editing replaces the six editable fields (the customer is not edited). With replacement, "no notes" is not confused with "not sent".
export const reservationEditSchema = reservationSchema.omit({ customer: true })

export const BLOCK_REASON_MAX = 200

export type CustomerInput = z.input<typeof customerSchema>
export type ReservationInput = z.input<typeof reservationSchema>
export type ParsedReservation = z.output<typeof reservationSchema>
export type ReservationEdit = z.output<typeof reservationEditSchema>

// One message per field, with the path separated by dots ("customer.phone").
export function fieldErrors(error: z.ZodError): Record<string, Msg> {
  const out: Record<string, Msg> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.')
    if (!(key in out)) out[key] = toMsg(issue.message)
  }
  return out
}

export type ReservationStatus = BookingStatus

export type ReservationCustomer = { id: number; name: string; countryCode: string; phone: string; vip: boolean; blocked: boolean }

// Summary of a booking or walk-in as the panel sees it.
export type Reservation = {
  id: number
  type: BookingType
  status: ReservationStatus
  tableId: string
  zoneName: string
  pax: number
  date: string | null
  time: string | null
  customer: ReservationCustomer | null
  origin: Origin | null
  notes: string | null
  seatedAt: number | null
  finishedAt: number | null
  cancelledAt: number | null
}

// One occupation of a booking. An undone walk-in's id is handed to the next booking, so what belongs to one (an open menu or
// confirmation) is keyed by this: it does not pass to the other.
export const occupationKey = (b: Pick<Reservation, 'id' | 'seatedAt'>) => `${b.id}/${b.seatedAt}`
