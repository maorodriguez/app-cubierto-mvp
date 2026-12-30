import { useT } from '../../i18n/react'
import { ExportLink, exportHref } from '../customers/export-link'
import type { MetricFilters, Segment, StatusFilter, Unit } from '../../lib/metrics'
import { Segmented } from './segmented'

type Props = {
  filters: MetricFilters
  years: number[]
  active: boolean
  onChange: (patch: Partial<MetricFilters>) => void
  onClear: () => void
}

const field = 'h-11 min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

const SEGMENTS: Segment[] = ['bookings', 'walkin', 'general']
const UNITS: Unit[] = ['bookings', 'people']
const STATUSES: StatusFilter[] = ['total', 'effective', 'cancelled', 'noShow', 'pending']

type PeriodValue = Pick<MetricFilters, 'year' | 'from' | 'to'>

// Year, from and to: the period of the bookings metrics and of the QR scans.
export function PeriodFields({ filters, years, onChange }: { filters: PeriodValue; years: number[]; onChange: (patch: Partial<PeriodValue>) => void }) {
  const { t } = useT()
  const min = `${filters.year}-01-01`
  const max = `${filters.year}-12-31`
  return (
    <>
      <label className="grid gap-1 text-xs text-muted">
        {t('metrics.filter.year')}
        <select name="metrics-year" aria-label={t('metrics.filter.year')} data-testid="metrics-year" className={field} value={filters.year} onChange={(e) => onChange({ year: Number(e.target.value) })}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        {t('metrics.filter.from')}
        <input name="metrics-from" type="date" aria-label={t('metrics.filter.from')} data-testid="metrics-from" className={field} min={min} max={max} value={filters.from} onChange={(e) => onChange({ from: e.target.value })} />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        {t('metrics.filter.to')}
        <input name="metrics-to" type="date" aria-label={t('metrics.filter.to')} data-testid="metrics-to" className={field} min={min} max={max} value={filters.to} onChange={(e) => onChange({ to: e.target.value })} />
      </label>
    </>
  )
}

export function MetricFilterBar({ filters, years, active, onChange, onClear }: Props) {
  const { t } = useT()
  const segments = SEGMENTS.map((value) => ({ value, label: t(`metrics.segment.${value}`) }))
  const units = UNITS.map((value) => ({ value, label: t(`metrics.unitOption.${value}`) }))
  const statuses = STATUSES.map((value) => ({ value, label: t(`metrics.status.${value}`) }))
  return (
    <div className="space-y-3 rounded-card bg-surface p-3" role="search" aria-label={t('metrics.filters.aria')}>
      <div className="flex flex-wrap items-end gap-2">
        <PeriodFields filters={filters} years={years} onChange={onChange} />
        <ExportLink testId="metrics-export" href={exportHref('metrics', { year: filters.year, from: filters.from, to: filters.to, segment: filters.segment, status: filters.status })} />
        {active && (
          <button type="button" onClick={onClear} data-testid="metrics-clear" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
            {t('metrics.filter.clear')}
          </button>
        )}
      </div>
      <div className="grid gap-2 md:grid-cols-[auto_auto_1fr] md:items-center">
        <Segmented label={t('metrics.segment.label')} testId="metrics-segment" value={filters.segment} options={segments} onChange={(segment) => onChange({ segment })} />
        <Segmented label={t('metrics.unit.label')} testId="metrics-unit" value={filters.unit} options={units} onChange={(unit) => onChange({ unit })} />
        <Segmented label={t('metrics.status.label')} testId="metrics-status" value={filters.status} options={statuses} onChange={(status) => onChange({ status })} />
      </div>
    </div>
  )
}
