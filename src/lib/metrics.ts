import { weekdayOf } from './availability.ts'
import { addDays, daysInclusive, isValidDate } from './dates.ts'
import { msg, type Msg, type TextKey } from '../i18n/core.ts'
import { ORIGINS, type Origin } from './reservations.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

// Booking and walk-in metrics: pure logic, no server or React.
// The server delivers grouped rows (type, status, origin, date) and everything else is computed here.

export type RowType = BookingType
export type RowStatus = BookingStatus

// Key of each booking type in the chart and summary structures.
export type TypeKey = 'reservation' | 'walkIn'
export const typeKey = (t: BookingType): TypeKey => (t === BookingType.walkIn ? 'walkIn' : 'reservation')

export type MetricRow = { type: RowType; status: RowStatus; origin: Origin | null; date: string; count: number; pax: number }

export type Segment = 'bookings' | 'walkin' | 'general'
export type Unit = 'bookings' | 'people'
export type StatusFilter = 'total' | 'effective' | 'cancelled' | 'noShow' | 'pending'
export type Outcome = 'effective' | 'cancelled' | 'noShow' | 'pending'

export type MetricFilters = { year: number; from: string; to: string; segment: Segment; unit: Unit; status: StatusFilter }

export const DAY_RANGE_MAX = 62 // up to 62 days the chart goes by day; beyond that, by month

// --- Periodo ---

export type Period = { year: number; from: string; to: string; ranged: boolean }

// Year (default: the range's, else today's) and optional range; an invalid range is ignored and the whole year is used.
export function resolvePeriod(input: { year?: number; from?: string; to?: string }, today: string): Period {
  const usable = (y: number | undefined): y is number => Number.isInteger(y) && y! >= 2000 && y! <= 2100
  const { from, to } = input
  const range = from && to && isValidDate(from) && isValidDate(to) && from <= to ? { from, to } : null
  // A link saved before picked periods carried their year has the range alone.
  const rangeYear = range?.from.slice(0, 4) === range?.to.slice(0, 4) ? Number(range?.from.slice(0, 4)) : undefined
  const year = [input.year, rangeYear, Number(today.slice(0, 4))].find(usable)!
  const full = { year, from: `${year}-01-01`, to: `${year}-12-31`, ranged: false }
  if (!range) return full
  const inYear = (d: string) => d.startsWith(`${year}-`)
  return inYear(range.from) && inYear(range.to) ? { year, ...range, ranged: true } : full
}

// The criteria in force for what the URL (or the download's query string) holds: every missing one takes its default.
export const filtersOf = (search: Partial<MetricFilters>, today: string): MetricFilters => ({
  year: resolvePeriod(search, today).year,
  from: search.from ?? '',
  to: search.to ?? '',
  segment: search.segment ?? 'bookings',
  unit: search.unit ?? 'bookings',
  status: search.status ?? 'total',
})

// The period rules of both period bars. Changing the year discards the range: it belonged to the previous year.
export const patchedFilters = <F extends Pick<MetricFilters, 'year' | 'from' | 'to'>>(filters: F, patch: Partial<F>): F => ({ ...filters, ...patch, ...(patch.year ? { from: '', to: '' } : {}) })

// The period, as the address holds it. A picked year is written even when it is today's: the day the figures load may already be in the next one.
export const periodSearch = (next: Pick<MetricFilters, 'year' | 'from' | 'to'>, picked = true) => ({ year: picked ? next.year : undefined, from: next.from || undefined, to: next.to || undefined })

// Whether the address holds anything to clear: a written year that is the default one is no filter.
export const hasFilters = (search: Partial<MetricFilters>, defaultYear: number): boolean => Object.entries(search).some(([key, value]) => value !== undefined && !(key === 'year' && value === defaultYear))

export const yearOptions = (years: number[], current: number, chosen: number): number[] => [...new Set([...years, current, chosen])].sort((a, b) => a - b)

// --- Estados ---

// Effective = arrived (seated or finished) and every walk-in; "no show" is inferred: still upcoming with a date before today.
export function classify(row: Pick<MetricRow, 'type' | 'status' | 'date'>, today: string): Outcome {
  if (row.type === BookingType.walkIn) return 'effective'
  if (row.status === BookingStatus.seated || row.status === BookingStatus.finished) return 'effective'
  if (row.status === BookingStatus.cancelled) return 'cancelled'
  return row.date < today ? 'noShow' : 'pending'
}

const OUTCOME_OF: Record<Exclude<StatusFilter, 'total'>, Outcome> = {
  effective: 'effective',
  cancelled: 'cancelled',
  noShow: 'noShow',
  pending: 'pending',
}

export function selectRows(rows: MetricRow[], f: { segment: Segment; status: StatusFilter }, today: string): MetricRow[] {
  return rows.filter((r) => {
    if (f.segment === 'bookings' && r.type !== BookingType.reservation) return false
    if (f.segment === 'walkin' && r.type !== BookingType.walkIn) return false
    return f.status === 'total' || classify(r, today) === OUTCOME_OF[f.status]
  })
}

export const valueOf = (r: Pick<MetricRow, 'count' | 'pax'>, unit: Unit): number => (unit === 'people' ? r.pax : r.count)

const sum = (rows: MetricRow[], unit: Unit) => rows.reduce((n, r) => n + valueOf(r, unit), 0)

// --- Resumen (tarjetas) ---

export type Pair = { bookings: number; people: number }
export type TypeSummary = { total: Pair; effective: Pair }
export type Summary = { reservation: TypeSummary; walkIn: TypeSummary; share: { reservation: number; walkIn: number } }

const pair = (rows: MetricRow[]): Pair => ({ bookings: sum(rows, 'bookings'), people: sum(rows, 'people') })

// The cards do not depend on the status filter: always the total and the effective ones of the period.
export function summary(rows: MetricRow[], today: string): Summary {
  const of = (type: RowType): TypeSummary => {
    const mine = rows.filter((r) => r.type === type)
    return { total: pair(mine), effective: pair(mine.filter((r) => classify(r, today) === 'effective')) }
  }
  const reservation = of(BookingType.reservation)
  const walkIn = of(BookingType.walkIn)
  const all = reservation.effective.bookings + walkIn.effective.bookings
  const share = (n: number) => (all === 0 ? 0 : (n / all) * 100)
  return { reservation, walkIn, share: { reservation: share(reservation.effective.bookings), walkIn: share(walkIn.effective.bookings) } }
}

// --- Percentages and legend ---

export const pct = (n: number, total: number): number => (total === 0 ? 0 : (n / total) * 100)

// "30.1%"; no decimals when it is a whole number ("30%") and "0%" with a zero total.
export const formatPct = (p: number): string => {
  const r = Math.round(p * 10) / 10
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}%`
}

export type LegendItem = { key: string; label: string; value: number; pct: number; pctText: string }

export function legend(items: { key: string; label: string; value: number }[]): { items: LegendItem[]; total: number } {
  const total = items.reduce((n, i) => n + i.value, 0)
  return { items: items.map((i) => ({ ...i, pct: pct(i.value, total), pctText: formatPct(pct(i.value, total)) })), total }
}

// --- Breakdown by origin ---

export type OriginRow = { origin: Origin; bookings: number; people: number; value: number; pct: number }

// The six origins (with zeros), from highest to lowest by unit; on equal value, the order of ORIGINS.
export function breakdownByOrigin(rows: MetricRow[], unit: Unit): OriginRow[] {
  const mine = rows.filter((r) => r.type === BookingType.reservation && r.origin)
  const total = sum(mine, unit)
  return ORIGINS.map((o, i) => {
    const these = mine.filter((r) => r.origin === o.value)
    const bookings = sum(these, 'bookings')
    const people = sum(these, 'people')
    const value = unit === 'people' ? people : bookings
    return { origin: o.value, bookings, people, value, pct: pct(value, total), i }
  })
    .sort((a, b) => b.value - a.value || a.i - b.i)
    .map(({ i: _i, ...rest }) => rest)
}

// --- Series ---

// The label is the day number (text) or, for months, a message translated where it is shown.
export type SeriesPoint = { key: string; label: Msg | string; values: { reservation: number; walkIn: number } }
export type Series = { granularity: 'month' | 'day'; points: SeriesPoint[] }

export const MONTH_LABELS: Msg[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => msg(`metrics.month.${n}` as TextKey))

// Twelve months of the year (no range or more than 62 days) or one point per day (62 days or fewer); empty ones are zero.
export function series(rows: MetricRow[], unit: Unit, period: Period): Series {
  const { granularity, keys, bucket } = buckets(period)
  const points = new Map<string, SeriesPoint>(keys.map((k) => [k.key, { ...k, values: { reservation: 0, walkIn: 0 } }]))
  for (const r of rows) {
    const p = points.get(bucket(r.date))
    if (p) p.values[typeKey(r.type)] += valueOf(r, unit)
  }
  return { granularity, points: keys.map((k) => points.get(k.key)!) }
}

// The points in time of a period, empty, and the one a date falls in.
function buckets(period: Period) {
  const perDay = period.ranged && daysInclusive(period.from, period.to) <= DAY_RANGE_MAX
  const bucket = (date: string) => (perDay ? date : date.slice(0, 7))
  const keys: { key: string; label: Msg | string }[] = perDay
    ? Array.from({ length: daysInclusive(period.from, period.to) }, (_, i) => {
        const d = addDays(period.from, i)
        return { key: d, label: d.slice(8, 10) }
      })
    : MONTH_LABELS.map((label, i) => ({ key: `${period.year}-${String(i + 1).padStart(2, '0')}`, label }))
  return { granularity: perDay ? ('day' as const) : ('month' as const), keys, bucket }
}

// --- Day of the week ---

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]
// Short names from Monday to Sunday, as messages.
export const WEEKDAY_LABELS: Msg[] = MONDAY_FIRST.map((n) => msg(`metrics.weekdayShort.${n}` as TextKey))

export type WeekdayPoint = {
  weekday: number // 0 = Sunday
  label: Msg
  byType: { reservation: number; walkIn: number }
  byOrigin: Record<Origin, number>
}

// From Monday to Sunday, with zeros; the day comes from the date itself (no time zone).
export function byWeekday(rows: MetricRow[], unit: Unit): WeekdayPoint[] {
  const zero = () => Object.fromEntries(ORIGINS.map((o) => [o.value, 0])) as Record<Origin, number>
  const points = MONDAY_FIRST.map((weekday, i): WeekdayPoint => ({ weekday, label: WEEKDAY_LABELS[i], byType: { reservation: 0, walkIn: 0 }, byOrigin: zero() }))
  for (const r of rows) {
    const p = points.find((x) => x.weekday === weekdayOf(r.date))!
    const v = valueOf(r, unit)
    p.byType[typeKey(r.type)] += v
    if (r.type === BookingType.reservation && r.origin) p.byOrigin[r.origin] += v
  }
  return points
}

// --- QR scans ---

export type ScanRows = { byDate: { date: string; count: number }[]; byHour: { hour: number; count: number }[] }
export type ScanPoint = { key: string; label: Msg | string; count: number }
export type ScanSummary = { total: number; peakHour: number | null; granularity: 'month' | 'day'; evolution: ScanPoint[]; weekdays: ScanPoint[]; hours: ScanPoint[] }

export const hourText = (hour: number): string => `${String(hour).padStart(2, '0')}:00`

// Every month or day, weekday (Monday first) and hour is there, with zeros. On a tie the peak is the earliest hour.
export function scanSummary({ byDate, byHour }: ScanRows, period: Period): ScanSummary {
  const { granularity, keys, bucket } = buckets(period)
  const evolution: ScanPoint[] = keys.map((k) => ({ ...k, count: 0 }))
  const weekdays: ScanPoint[] = MONDAY_FIRST.map((n, i) => ({ key: String(n), label: WEEKDAY_LABELS[i], count: 0 }))
  const hours: ScanPoint[] = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: String(h), count: 0 }))
  for (const { date, count } of byDate) {
    const at = evolution.find((p) => p.key === bucket(date))
    if (at) at.count += count
    weekdays[MONDAY_FIRST.indexOf(weekdayOf(date))].count += count
  }
  for (const { hour, count } of byHour) hours[hour].count += count
  const total = byDate.reduce((n, r) => n + r.count, 0)
  const peakHour = total === 0 ? null : hours.reduce((best, p, h) => (p.count > hours[best].count ? h : best), 0)
  return { total, peakHour, granularity, evolution, weekdays, hours }
}
