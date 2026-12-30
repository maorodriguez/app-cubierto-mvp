import { useMatch, useNavigate, useRouterState, useSearch } from '@tanstack/react-router'
import { useT } from '../../i18n/react'
import { filtersOf, hasFilters, patchedFilters, periodSearch, yearOptions, type MetricFilters } from '../../lib/metrics'
import { scanSearchSchema } from '../../lib/route-search'
import { PeriodFields } from './filter-bar'

// The period bar of /metrics/qr, with the rules of the one of /metrics (MetricControls).
export function ScanControls({ years, today }: { years: number[]; today: string }) {
  const { t } = useT()
  // As there: while another period loads, the route match still holds the previous one.
  const matched = useSearch({ from: '/_app/metrics/qr' })
  const going = useRouterState({ select: (s) => (s.location.pathname === '/metrics/qr' ? s.location.search : undefined) })
  // Parsed again: the router keeps unknown parameters, which are not a criterion here.
  const search = scanSearchSchema.parse(going ?? matched)
  const navigate = useNavigate({ from: '/metrics/qr' })
  const read = useMatch({ from: '/_app/metrics/qr/', shouldThrow: false, select: (m) => m.loaderData?.today })
  const defaults = filtersOf({}, read ?? today)
  const filters = filtersOf(search, read ?? today)

  const change = (patch: Partial<Pick<MetricFilters, 'year' | 'from' | 'to'>>) =>
    navigate({
      replace: true,
      search: () => periodSearch(patchedFilters(filters, patch)),
    })

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-card bg-surface p-3" role="search" aria-label={t('metrics.filters.aria')}>
      <PeriodFields filters={filters} years={yearOptions(years, defaults.year, filters.year)} onChange={change} />
      {hasFilters(search, defaults.year) && (
        <button type="button" onClick={() => navigate({ replace: true, search: {} })} data-testid="metrics-clear" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
          {t('metrics.filter.clear')}
        </button>
      )}
    </div>
  )
}
