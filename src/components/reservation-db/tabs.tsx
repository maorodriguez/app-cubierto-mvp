import { useT } from '../../i18n/react'
import { Tabs } from '../tabs'

export type CustomersView = 'customers' | 'bookings'

const TABS: { value: CustomersView; key: 'customers.tab.customers' | 'customers.tab.bookings' }[] = [
  { value: 'customers', key: 'customers.tab.customers' },
  { value: 'bookings', key: 'customers.tab.bookings' },
]

// Tabs of /customers: the active one lives in the URL (`view`).
export function CustomerTabs({ view, onChange }: { view: CustomersView; onChange: (v: CustomersView) => void }) {
  const { t } = useT()
  return (
    <Tabs
      variant="segmented"
      label={t('customers.tabs.label')}
      value={view}
      onChange={onChange}
      items={TABS.map((tab) => ({ value: tab.value, label: t(tab.key), id: `customers-tab-${tab.value}`, controls: 'customers-panel', testId: `customers-tab-${tab.value}` }))}
    />
  )
}
