import { useMatch, useNavigate, useRouterState, useSearch } from '@tanstack/react-router'
import { useT } from '../../i18n/react'
import { filtersOf, hasFilters, patchedFilters, periodSearch, yearOptions, type MetricFilters } from '../../lib/metrics'
import { metricsSearchSchema } from '../../lib/route-search'
import { MetricFilterBar } from './filter-bar'

export function MetricControls({ years, today }: { years: number[]; today: string }) {
  // The criteria of the navigation under way: while another year or range loads, the route match still holds the previous ones.
  const matched = useSearch({ from: '/_app/metrics/_bookings' })
  const going = useRouterState({ select: (s) => (s.location.pathname === '/metrics' ? s.location.search : undefined) })
  const search = going ? metricsSearchSchema.parse(going) : matched
  const navigate = useNavigate({ from: '/metrics' })
  // The day the figures below were read with, newer than `today` on a page left open over New Year: the year shown is theirs.
  const read = useMatch({ from: '/_app/metrics/_bookings/', shouldThrow: false, select: (m) => m.loaderData?.today })
  const defaults = filtersOf({}, read ?? today)
  const filters = filtersOf(search, read ?? today)
  const active = hasFilters(search, defaults.year)

  const change = (patch: Partial<MetricFilters>) =>
    navigate({
      replace: true,
      search: () => {
        const next = patchedFilters(filters, patch)
        const written = <K extends keyof MetricFilters>(key: K) => (next[key] === defaults[key] ? undefined : next[key])
        // The year is written once a period is picked: a change of segment, unit or status alone adds none.
        const picked = search.year !== undefined || patch.year !== undefined || patch.from !== undefined || patch.to !== undefined
        return { ...periodSearch(next, picked), segment: written('segment'), unit: written('unit'), status: written('status') }
      },
    })

  return (
    <MetricFilterBar
      filters={filters}
      years={yearOptions(years, defaults.year, filters.year)}
      active={active}
      onChange={change}
      onClear={() => navigate({ replace: true, search: {} })}
    />
  )
}

export function MetricsLoading() {
  const { t } = useT()
  return (
    <p role="status" className="py-16 text-center text-sm text-muted">
      {t('common.loading')}
    </p>
  )
}
