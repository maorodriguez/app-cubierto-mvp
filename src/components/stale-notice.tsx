import { useT } from '../i18n/react'

// A list that could not be read again stays up under this, with a way to retry (Events and surveys).
export function StaleNotice({ onRetry, ...rest }: { onRetry: () => void; 'data-testid': string }) {
  const { t } = useT()
  return (
    <div role="alert" data-stale {...rest} className="flex flex-wrap items-center gap-3 rounded-card bg-cancelada/10 px-4 py-3 text-sm text-cancelada">
      <p className="min-w-0 flex-1">{t('common.stale')}</p>
      <button type="button" onClick={onRetry} className="touch-target rounded-control bg-surface px-4 font-medium text-ink">
        {t('common.retry')}
      </button>
    </div>
  )
}
