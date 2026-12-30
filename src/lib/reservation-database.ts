import { isValidDate } from './dates.ts'
import { normalizePage } from './customers.ts'
import { Origin, type BookingStatusKey, type OriginKey } from './stored-values.ts'
import { t, type TextKey } from '../i18n/core.ts'

// Criteria of the bookings database (they live in the URL): pure logic, no server or React.

export const RECORD_PAGE_SIZE = 25

// `key` is the catalog key to translate at display; `label` is the Spanish text (kept for callers that are not translated yet).
const recordStatus = (value: BookingStatusKey) => ({ value, key: `status.${value}` as TextKey, label: t('es', `status.${value}` as TextKey) })
export const RECORD_STATUSES = [recordStatus('upcoming'), recordStatus('seated'), recordStatus('finished'), recordStatus('cancelled')]

export type RecordFilters = {
  q: string
  from: string // '' = no limit
  to: string
  status: BookingStatusKey | 'all'
  zone: number | null
  table: string // '' = all
  origin: OriginKey | 'all'
  min: number | null
  max: number | null
  birthday: boolean // customer's birthday in the current month
  page: number
}

export const DEFAULT_RECORD_FILTERS: RecordFilters = {
  q: '',
  from: '',
  to: '',
  status: 'all',
  zone: null,
  table: '',
  origin: 'all',
  min: null,
  max: null,
  birthday: false,
  page: 1,
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
// Safe integers only, as the URL schema of the screen (lib/route-search.ts): the list and the download ignore the same numbers.
const positiveInt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 ? v : null)

// What a people box holds, as the criterion: an empty box is none, and so is anything that is not a number of people.
export const peopleNumber = (s: string): number | null => positiveInt(Number(s))

// What the screen holds: both people numbers stay, in its URL and boxes, when the pair does not fit. Only filtering ignores it
// (normalizeRecordFilters). Every other invalid criterion is ignored, and so is a start after the end, both of them.
export function screenRecordFilters(raw: Record<string, unknown>): RecordFilters {
  let from = typeof raw.from === 'string' && isValidDate(raw.from) ? raw.from : ''
  let to = typeof raw.to === 'string' && isValidDate(raw.to) ? raw.to : ''
  if (from && to && from > to) from = to = ''
  return {
    q: text(raw.q, 100),
    from,
    to,
    status: RECORD_STATUSES.some((s) => s.value === raw.status) ? (raw.status as BookingStatusKey) : 'all',
    zone: positiveInt(raw.zone),
    table: text(raw.table, 20),
    origin: typeof raw.origin === 'string' && Object.hasOwn(Origin, raw.origin) ? (raw.origin as OriginKey) : 'all',
    min: positiveInt(raw.min),
    max: positiveInt(raw.max),
    birthday: raw.birthday === true,
    page: normalizePage(raw.page),
  }
}

// What filters: a minimum greater than the maximum is ignored, both of them.
export function normalizeRecordFilters(raw: Record<string, unknown>): RecordFilters {
  const f = screenRecordFilters(raw)
  return f.min !== null && f.max !== null && f.min > f.max ? { ...f, min: null, max: null } : f
}

// Is any criterion applied (not counting the page)?
export const hasRecordFilters = (f: RecordFilters): boolean =>
  f.q !== '' || f.from !== '' || f.to !== '' || f.status !== 'all' || f.zone !== null || f.table !== '' || f.origin !== 'all' || f.min !== null || f.max !== null || f.birthday

// Criteria → URL parameters: default values are not written.
export function recordSearch(f: RecordFilters) {
  return {
    q: f.q || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    status: f.status === 'all' ? undefined : f.status,
    zone: f.zone ?? undefined,
    table: f.table || undefined,
    origin: f.origin === 'all' ? undefined : f.origin,
    min: f.min ?? undefined,
    max: f.max ?? undefined,
    birthday: f.birthday ? (true as const) : undefined,
    page: f.page > 1 ? f.page : undefined,
  }
}

// Instant in the restaurant's time zone: 'dd/mm/aaaa HH:MM'.
export function formatDateTime(ms: number, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]),
  )
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
