import { z } from 'zod'
import { NOTES_MAX, customerSchema } from './reservations.ts'
import { zmsg, type Locale } from '../i18n/core.ts'
import { MAX_TAGS, MAX_TAGS_PER_CUSTOMER } from './tags.ts'

// Customer CRM data and list filters: pure logic, no server or React.

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] // February allows the 29th: there is no year

// Birthday as 'MM-DD' without year.
export function isValidBirthday(s: string): boolean {
  const m = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(s)
  return !!m && Number(m[2]) <= DAYS_IN_MONTH[Number(m[1]) - 1]
}

// 'MM-DD' → 'dd/mm' (es) or 'mm/dd' (en); without a value, empty string.
export const formatBirthday = (s: string | null | undefined, locale: Locale = 'es'): string =>
  s && isValidBirthday(s) ? (locale === 'en' ? s.replace('-', '/') : `${s.slice(3, 5)}/${s.slice(0, 2)}`) : ''

const optionalText = (max: number, msg: string) =>
  z
    .string()
    .max(max, msg)
    .optional()
    .transform((v) => v?.trim() || undefined)

// The same customer schema as when booking (name, dialing code, phone, email) plus birthday, notes and VIP.
export const customerFormSchema = customerSchema.extend({
  birthday: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined)
    .pipe(z.string().refine(isValidBirthday, zmsg('validation.birthday')).optional()),
  notes: optionalText(NOTES_MAX, zmsg('validation.maxChars', { max: NOTES_MAX })),
  vip: z.boolean().default(false),
  // The tags the customer ends up with; when absent, the customer's tags are not touched.
  // The max only bounds the input (no restaurant has more tags); the per-customer limit is checked after removing repeats (server/tags.ts).
  tagIds: z.array(z.number().int()).max(MAX_TAGS, zmsg('error.customer.tagLimit', { max: MAX_TAGS_PER_CUSTOMER })).optional(),
})

export const BLACKLIST_REASON_MAX = 200

// Turning the blacklist mark on or off; the reason is optional and only kept when turning it on.
export const blacklistSchema = z.object({
  blocked: z.boolean(),
  reason: optionalText(BLACKLIST_REASON_MAX, zmsg('validation.maxChars', { max: BLACKLIST_REASON_MAX })),
})

export type CustomerFormInput = z.input<typeof customerFormSchema>
export type CustomerFormData = z.output<typeof customerFormSchema>

// --- List filters (they live in the URL) ---

export const PAGE_SIZE = 25

export type VipFilter = 'all' | 'vip' | 'no'
export type EmailFilter = 'all' | 'with' | 'without'
export type BlockedFilter = 'all' | 'blocked' | 'no'
export type Sort = 'name' | 'bookings' | 'last'

export type CustomerFilters = {
  q: string
  vip: VipFilter
  blocked: BlockedFilter
  tag: number | null // id of the tag the customers must have
  email: EmailFilter
  birthday: boolean // birthday in the current month
  sort: Sort
  page: number
}

export const DEFAULT_CUSTOMER_FILTERS: CustomerFilters = { q: '', vip: 'all', blocked: 'all', tag: null, email: 'all', birthday: false, sort: 'name', page: 1 }

// The criteria of the URL (already validated by the route) as filters; shared by the screen and the export.
export const toCustomerFilters = (s: { q?: string; vip?: 'vip' | 'no'; blocked?: 'blocked' | 'no'; tag?: number; email?: 'with' | 'without'; birthday?: true; sort?: 'bookings' | 'last'; page?: number }): CustomerFilters => ({
  q: s.q ?? '',
  vip: s.vip ?? 'all',
  blocked: s.blocked ?? 'all',
  tag: s.tag ?? null,
  email: s.email ?? 'all',
  birthday: s.birthday ?? false,
  sort: s.sort ?? 'name',
  page: s.page ?? 1,
})

// An invalid page (not an integer, less than 1, non-numeric) falls back to the first.
export const normalizePage = (p: unknown): number => (typeof p === 'number' && Number.isInteger(p) && p >= 1 ? p : 1)

// Is any criterion applied (not counting the page)?
export const hasCustomerFilters = (f: CustomerFilters): boolean =>
  f.q.trim() !== '' || f.vip !== 'all' || f.blocked !== 'all' || f.tag !== null || f.email !== 'all' || f.birthday || f.sort !== 'name'
