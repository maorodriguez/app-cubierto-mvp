import type { DatabaseSync } from 'node:sqlite'
import { buildCsv, neutralizeFormula } from '../lib/csv.ts'
import { isValidBirthday, toCustomerFilters } from '../lib/customers.ts'
import { todayIn, timeIn } from '../lib/dates.ts'
import { classify, filtersOf, resolvePeriod, selectRows } from '../lib/metrics.ts'
import { normalizeRecordFilters } from '../lib/reservation-database.ts'
import { originMsg } from '../lib/reservations.ts'
import { customersSearchSchema, metricsSearchSchema, surveysSearchSchema } from '../lib/route-search.ts'
import { BookingStatus, BookingType, nameOf } from '../lib/stored-values.ts'
import { RATINGS } from '../lib/surveys.ts'
import { t, tr, type Locale, type TextKey } from '../i18n/core.ts'
import { listCustomerRows } from './customers.ts'
import { getMetricRows } from './metrics.ts'
import { listRecordRows } from './reservation-database.ts'
import { listSurveyAnswers } from './survey-metrics.ts'

export const EXPORT_MAX_ROWS = 50_000

export type ExportFile = { filename: string; csv: string; truncated: boolean }

// The query string of an export request as the criteria of the screens: numbers where the URL schema expects them; the screens'
// own validation then ignores anything invalid.
const NUMERIC = new Set(['zone', 'min', 'max', 'page', 'customer', 'tag', 'year', 'rating'])
export function searchFromQuery(params: URLSearchParams): Record<string, unknown> {
  const raw: Record<string, unknown> = {}
  // Only plain digits become numbers (as in the screen's URL); anything else stays text and is ignored by the validation.
  for (const [key, value] of params) raw[key] = NUMERIC.has(key) && /^\d+$/.test(value) ? Number(value) : key === 'birthday' ? value === 'true' || undefined : value
  return raw
}

// The dialing code without its '+': a leading plus would be neutralized as a formula, and the column says what it is.
const dialCode = (code: string) => code.replace(/^\+/, '')

// 'MM-DD' as two numbers (month, day): a text like 14/03 would be turned into a date, or have day and month swapped, by a spreadsheet.
const birthdayParts = (b: string | null): [number | null, number | null] => (b && isValidBirthday(b) ? [Number(b.slice(0, 2)), Number(b.slice(3, 5))] : [null, null])

const yesNo = (locale: Locale, v: boolean) => t(locale, v ? 'export.yes' : 'export.no')
const header = (locale: Locale, keys: string[]) => keys.map((k) => t(locale, `export.${k}` as TextKey))

const originText = (locale: Locale, stored: Parameters<typeof originMsg>[0]) => {
  const origin = originMsg(stored)
  return typeof origin === 'string' ? origin : tr(locale, origin)
}

const statusText = (locale: Locale, stored: string) => {
  const status = nameOf(BookingStatus, stored)
  return status ? t(locale, `status.${status}` as TextKey) : stored
}

// The customer base with the current criteria (all pages), in the order of the screen.
export function exportCustomersCsv(db: DatabaseSync, search: Record<string, unknown>, tz: string, locale: Locale, now = Date.now(), max = EXPORT_MAX_ROWS): ExportFile {
  const today = todayIn(tz, now)
  const filters = toCustomerFilters(customersSearchSchema.parse(search))
  const { items, truncated } = listCustomerRows(db, filters, today, max)
  const rows = items.map((c) => [c.name, dialCode(c.countryCode), c.phone, c.email, ...birthdayParts(c.birthday), yesNo(locale, c.vip), c.notes, c.bookings, c.arrived, c.last, c.next, yesNo(locale, c.blocked), c.blockedReason, c.tags.map((tag) => neutralizeFormula(tag.name)).join('; ')])
  const head = header(locale, ['customers.name', 'customers.countryCode', 'customers.phone', 'customers.email', 'customers.birthdayMonth', 'customers.birthdayDay', 'customers.vip', 'customers.notes', 'customers.bookings', 'customers.arrived', 'customers.last', 'customers.next', 'customers.blocked', 'customers.blockedReason', 'customers.tags'])
  return { filename: `customers-${today}.csv`, csv: buildCsv(head, rows), truncated }
}

// The reservation database with the current criteria (all pages), most recent first.
export function exportReservationsCsv(db: DatabaseSync, search: Record<string, unknown>, tz: string, locale: Locale, now = Date.now(), max = EXPORT_MAX_ROWS): ExportFile {
  const today = todayIn(tz, now)
  const { items, truncated } = listRecordRows(db, normalizeRecordFilters(search), today, max)
  const stamp = (ms: number) => `${todayIn(tz, ms)} ${timeIn(tz, ms)}`
  const rows = items.map((r) => {
    return [
      r.date, r.time, r.pax, r.tableId, r.zoneName, statusText(locale, r.status), originText(locale, r.origin),
      r.customer.name, dialCode(r.customer.countryCode), r.customer.phone, r.customer.email, ...birthdayParts(r.customer.birthday), r.notes, stamp(r.createdAt), r.createdBy, yesNo(locale, r.customer.blocked),
    ]
  })
  const head = header(locale, ['reservations.date', 'reservations.time', 'reservations.pax', 'reservations.table', 'reservations.zone', 'reservations.status', 'reservations.origin', 'reservations.customer', 'reservations.countryCode', 'reservations.phone', 'reservations.email', 'reservations.birthdayMonth', 'reservations.birthdayDay', 'reservations.notes', 'reservations.created', 'reservations.createdBy', 'reservations.blocked'])
  return { filename: `reservations-${today}.csv`, csv: buildCsv(head, rows), truncated }
}

// The figures behind /metrics for the chosen period, one row per date, type, status and origin; the unit only changes the drawing.
export function exportMetricsCsv(db: DatabaseSync, search: Record<string, unknown>, tz: string, locale: Locale, now = Date.now()): ExportFile {
  const today = todayIn(tz, now)
  const filters = metricsSearchSchema.parse(search)
  const period = resolvePeriod(filters, today)
  const { segment, status } = filtersOf(filters, today)
  const picked = selectRows(getMetricRows(db, period, tz).rows, { segment, status }, today)
  const rows = picked.map((r) => {
    const walkIn = r.type === BookingType.walkIn
    const status = classify(r, today) === 'noShow' ? t(locale, 'export.metrics.noShow') : statusText(locale, r.status)
    return [r.date, t(locale, walkIn ? 'export.metrics.walkIn' : 'export.metrics.booking'), status, originText(locale, walkIn ? null : r.origin), r.count, r.pax]
  })
  const head = header(locale, ['reservations.date', 'metrics.type', 'reservations.status', 'reservations.origin', 'metrics.count', 'reservations.pax'])
  return { filename: `metrics-${segment}-${period.from}_${period.to}.csv`, csv: buildCsv(head, rows), truncated: false }
}

// One row per answer in the filters of the surveys' "Métricas" tab, most recent first. No customer data, no internal comment and no
// average: "4.75" opens as a date or a text in a spreadsheet set to Spanish.
export function exportSurveysCsv(db: DatabaseSync, search: Record<string, unknown>, tz: string, locale: Locale, now = Date.now(), max = EXPORT_MAX_ROWS): ExportFile {
  const { period, items, truncated } = listSurveyAnswers(db, surveysSearchSchema.parse(search), tz, now, max)
  const rows = items.map((r) => [r.day, r.bookingDate, t(locale, `surveys.origin.${r.origin}`), r.food, r.ambience, r.experience, r.service, r.stars, r.comment, t(locale, `surveys.status.${r.status}`)])
  const head = [
    ...header(locale, ['surveys.answerDate', 'surveys.bookingDate', 'reservations.origin']),
    ...RATINGS.map((key) => t(locale, `survey.rating.${key}`)),
    ...header(locale, ['surveys.stars', 'surveys.comment', 'reservations.status']),
  ]
  return { filename: `surveys-${period.from}_${period.to}.csv`, csv: buildCsv(head, rows), truncated }
}
