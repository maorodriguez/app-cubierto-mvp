import { useT } from '../../i18n/react'

// `label` tells two pagers of one screen apart; `onCard` fills the buttons so they show on a surface.
type Props = { page: number; pages: number; total: number; pageSize: number; onPage: (p: number) => void; label?: string; onCard?: boolean }

export function Pagination({ page, pages, total, pageSize, onPage, label, onCard }: Props) {
  const { t } = useT()
  if (total === 0) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  const btn = `touch-target rounded-control px-4 text-sm font-medium disabled:opacity-40 ${onCard ? 'bg-ink/5 enabled:hover:bg-ink/10' : 'bg-surface'}`
  return (
    <nav aria-label={label ?? t('customers.pagination.label')} className="flex items-center justify-between gap-3" data-testid="pagination">
      <p className="text-sm text-muted tabular-nums" data-testid="page-range">
        {t('customers.pagination.range', { from, to, total })}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className={btn} data-testid="page-prev">
          {t('customers.pagination.prev')}
        </button>
        <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} className={btn} data-testid="page-next">
          {t('customers.pagination.next')}
        </button>
      </div>
    </nav>
  )
}
