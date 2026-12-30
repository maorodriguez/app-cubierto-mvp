import { createFileRoute, Outlet } from '@tanstack/react-router'
import { MetricTabs } from '../components/metrics/metric-tabs'
import { guard } from '../components/route-guard'

// The metrics module: one tab strip for both screens, so switching tab keeps the pressed button and its focus.
export const Route = createFileRoute('/_app/metrics')({
  beforeLoad: guard('metrics'),
  component: MetricsModule,
})

function MetricsModule() {
  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-4 p-4">
      <MetricTabs />
      <Outlet />
    </div>
  )
}
