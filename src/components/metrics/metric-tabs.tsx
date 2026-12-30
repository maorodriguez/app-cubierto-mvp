import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useT } from '../../i18n/react'
import { Tabs } from '../tabs'

// The two tabs of the metrics module. Changing tab keeps the period.
export function MetricTabs() {
  const { t } = useT()
  const navigate = useNavigate()
  const search = useRouterState({ select: (s) => s.location.search }) as { year?: number; from?: string; to?: string }
  // The tab is selected as soon as it is pressed. Leaving the module, it stays on the screen still shown.
  const value = useRouterState({ select: (s) => ((s.location.pathname.startsWith('/metrics') ? s.location : s.resolvedLocation)?.pathname.startsWith('/metrics/qr') ? 'qr' : 'bookings') })
  return (
    <Tabs
      variant="segmented"
      label={t('metrics.tabs')}
      value={value}
      items={[
        { value: 'bookings', label: t('metrics.tab.bookings'), testId: 'metrics-tab-bookings' },
        { value: 'qr', label: t('metrics.tab.qr'), testId: 'metrics-tab-qr' },
      ]}
      onChange={(to) => void navigate({ to: to === 'qr' ? '/metrics/qr' : '/metrics', search: { year: search.year, from: search.from, to: search.to } })}
    />
  )
}
