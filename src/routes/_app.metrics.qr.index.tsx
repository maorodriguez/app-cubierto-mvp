import { createFileRoute } from '@tanstack/react-router'
import { MetricsLoading } from '../components/metrics/controls'
import { ScanFigures } from '../components/metrics/scan-figures'
import { scanSummary } from '../lib/metrics'
import { getScanFigures } from '../server/api'

// The figures of /metrics/qr, under the period bar of the parent route, which also guards and validates the search.
export const Route = createFileRoute('/_app/metrics/qr/')({
  loaderDeps: ({ search }) => ({ year: search.year, from: search.from, to: search.to }),
  loader: ({ deps }) => getScanFigures({ data: deps }),
  component: ScanMetricsPage,
  pendingComponent: MetricsLoading,
})

function ScanMetricsPage() {
  const data = Route.useLoaderData()
  return <ScanFigures data={scanSummary(data, data.period)} />
}
