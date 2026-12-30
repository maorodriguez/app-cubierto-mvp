import { createFileRoute, Outlet } from '@tanstack/react-router'
import { metricsSearchSchema } from '../lib/route-search'
import { MetricControls } from '../components/metrics/controls'
import { getMetricYears } from '../server/api'

export const Route = createFileRoute('/_app/metrics/_bookings')({
  validateSearch: metricsSearchSchema,
  // No loaderDeps: the filter bar stays mounted while the child route loads another period.
  loader: () => getMetricYears(),
  // No pendingComponent: it would hide the filter bar until the figures arrive too. The previous screen stays until the years do.
  component: MetricsLayout,
})

function MetricsLayout() {
  const { years, today } = Route.useLoaderData()
  return (
    <>
      <MetricControls years={years} today={today} />
      <Outlet />
    </>
  )
}
