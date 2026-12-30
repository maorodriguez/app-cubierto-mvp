import { createFileRoute } from '@tanstack/react-router'
import { AreaChart } from '../components/metrics/area-chart'
import { WeekdayChart } from '../components/metrics/weekday-chart'
import { MetricsLoading } from '../components/metrics/controls'
import { OriginTable } from '../components/metrics/origin-table'
import { MetricSummaryCards } from '../components/metrics/summary-cards'
import { breakdownByOrigin, byWeekday, filtersOf, selectRows, series, summary as summarize } from '../lib/metrics'
import { getMetrics } from '../server/api'

// The figures of /metrics, under the filter bar of the parent route, which also guards and validates the search.
export const Route = createFileRoute('/_app/metrics/_bookings/')({
  // Only the period requests data: segment, unit and status are computed on the client from the same rows.
  loaderDeps: ({ search }) => ({ year: search.year, from: search.from, to: search.to }),
  loader: ({ deps }) => getMetrics({ data: deps }),
  component: MetricsPage,
  pendingComponent: MetricsLoading,
})

function MetricsPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()

  const filters = filtersOf(search, data.today)
  const summary = summarize(data.rows, data.today)
  const rows = selectRows(data.rows, { segment: filters.segment, status: filters.status }, data.today)

  return (
    <>
      <MetricSummaryCards summary={summary} segment={filters.segment} />
      <AreaChart data={series(rows, filters.unit, data.period)} segment={filters.segment} unit={filters.unit} />
      <WeekdayChart data={byWeekday(rows, filters.unit)} segment={filters.segment} unit={filters.unit} />
      {filters.segment === 'bookings' && <OriginTable rows={breakdownByOrigin(rows, filters.unit)} unit={filters.unit} />}
    </>
  )
}
