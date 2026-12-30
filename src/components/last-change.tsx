import { useT } from '../i18n/react'
import type { Stamp } from '../lib/stamp'

type Props = { stamp: Stamp | undefined; timezone: string; column?: boolean; className?: string }

// Last save of one stored row; nothing when the row was never saved. In a list, from `lg` on, the column heading names it,
// so the label there is left to screen readers.
export function LastChange({ stamp, timezone, column, className = '' }: Props) {
  const { t, fmt } = useT()
  if (!stamp) return null
  return (
    <p data-testid="last-change" className={`relative flex min-w-0 flex-wrap gap-x-3 text-xs text-muted lg:flex-col lg:flex-nowrap ${className}`}>
      <span className={column ? 'lg:sr-only' : undefined}>{t('settings.lastChange')}</span>
      <span className="tabular-nums">{fmt.dateTime(stamp.at, timezone)}</span>
      <span className="min-w-0 wrap-anywhere lg:truncate" title={stamp.by}>{stamp.by}</span>
    </p>
  )
}

// The column heading, over a 15rem column. Hidden from screen readers: every stamp already says the label.
export function LastChangeHeading({ className = '' }: { className?: string }) {
  const { t } = useT()
  return (
    <p aria-hidden="true" data-testid="last-change-heading" className={`ml-auto hidden w-60 text-xs font-medium text-muted lg:block ${className}`}>
      {t('settings.lastChange')}
    </p>
  )
}
