import type { CustomerSummary } from '../../server/customers'
import { useT } from '../../i18n/react'

// They count all customers: they never depend on the search or the filters.
export function SummaryCards({ summary }: { summary: CustomerSummary }) {
  const { t } = useT()
  const items = [
    { id: 'total', label: t('customers.summary.total'), value: summary.total },
    { id: 'recurrentes', label: t('customers.summary.recurring'), value: summary.recurrentes },
    { id: 'nuevos', label: t('customers.summary.new'), value: summary.newCustomers },
    { id: 'vip', label: t('customers.summary.vip'), value: summary.vip },
    { id: 'blocked', label: t('customers.summary.blocked'), value: summary.blocked },
  ]
  return (
    <section aria-label={t('customers.summary.label')} className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
      {items.map((i) => (
        <div key={i.id} className={`rounded-card bg-surface p-4${i.id === 'total' ? ' col-span-full lg:col-span-1' : ''}`}>
          <p className="text-3xl font-semibold leading-none tabular-nums" data-testid={`summary-${i.id}`}>
            {i.value}
          </p>
          <p className="mt-1 text-sm text-muted">{i.label}</p>
        </div>
      ))}
    </section>
  )
}
