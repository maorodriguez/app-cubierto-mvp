import { useT } from '../../i18n/react'

// Blacklist badge: text (not color alone) with the role color of cancelled; used in the customer list, in reservations and in the form suggestions.
export function BlockedBadge({ id }: { id?: number | string }) {
  const { t } = useT()
  return (
    <span className="shrink-0 whitespace-nowrap rounded-full bg-cancelada/15 px-2 py-0.5 text-xs font-medium text-cancelada" data-testid={id === undefined ? 'blocked-badge' : `blocked-${id}`}>
      {t('customers.blacklist.badge')}
    </span>
  )
}
