import { createFileRoute, Outlet } from '@tanstack/react-router'
import { QrCard } from '../components/metrics/qr-card'
import { ScanControls } from '../components/metrics/scan-controls'
import { scanSearchSchema } from '../lib/route-search'
import { getQrTarget, getScanYears } from '../server/api'

// "Métricas QR": the restaurant's QR and the period bar, under the tabs of /metrics, whose guard covers it.
export const Route = createFileRoute('/_app/metrics/qr')({
  validateSearch: scanSearchSchema,
  // No loaderDeps and no pendingComponent, as in /metrics: the card and the bar stay while another period loads.
  loader: async () => {
    const [bar, target] = await Promise.all([getScanYears(), getQrTarget()])
    return { ...bar, target }
  },
  component: ScanMetricsLayout,
})

function ScanMetricsLayout() {
  const { years, today, target } = Route.useLoaderData()
  return (
    <>
      <QrCard target={target} />
      <ScanControls years={years} today={today} />
      <Outlet />
    </>
  )
}
