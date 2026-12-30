import { useState } from 'react'
import type { BlockEntry, ConfigChange } from '../../server/tracking'
import { ChangeLogKind } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import { Pagination } from '../customers/pagination'

type Props = { timezone: string; changes: ConfigChange[]; blocks: BlockEntry[] }

// Dates are shown in the restaurant's time, not the browser's.
const stamp = (locale: string, tz: string, dateTime: (ms: number, tz: string) => string) => {
  if (locale === 'en') return (ms: number) => dateTime(ms, tz)
  const fmt = new Intl.DateTimeFormat('es', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
  return (ms: number) => fmt.format(ms)
}

const PAGE_SIZE = 25

// The server already caps each list at 200 rows: paging them here needs no new request.
function usePaged<T>(items: T[]) {
  const [wanted, setPage] = useState(1)
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const page = Math.min(wanted, pages)
  return { rows: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), pager: { page, pages, total: items.length, pageSize: PAGE_SIZE, onPage: setPage } }
}

const th = 'py-2 pr-4 text-left font-medium'
const td = 'py-2 pr-4 align-top'

export function TrackingView({ timezone, changes, blocks }: Props) {
  const { t, tr, locale, fmt } = useT()
  const at = stamp(locale, timezone, fmt.dateTime)
  const changePage = usePaged(changes)
  const blockPage = usePaged(blocks)
  return (
    <div className="space-y-4">
      <section aria-labelledby="h-cambios" data-testid="tracking-changes" className="space-y-2 rounded-card bg-surface p-4">
        <h2 id="h-cambios" className="text-base font-semibold">{t('settings.tracking.changes.title')}</h2>
        {changes.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted" data-testid="changes-empty">{t('settings.tracking.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-muted">
                <tr>
                  <th className={th}>{t('settings.tracking.col.date')}</th>
                  <th className={th}>{t('settings.tracking.col.type')}</th>
                  <th className={th}>{t('settings.tracking.col.action')}</th>
                  <th className={th}>{t('settings.tracking.col.user')}</th>
                </tr>
              </thead>
              <tbody>
                {changePage.rows.map((c) => (
                  <tr key={c.id} data-testid={`change-${c.id}`} className="border-t border-line">
                    <td className={`${td} whitespace-nowrap tabular-nums`}>{at(c.at)}</td>
                    <td className={td}>{c.kind === ChangeLogKind.schedule ? t('settings.tracking.kind.schedule') : t('settings.tracking.kind.rule')}</td>
                    <td className={td}>{c.message ? tr(c.message) : c.action}</td>
                    <td className={`${td} break-all`}>{c.user}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination {...changePage.pager} label={t('settings.tracking.changes.pages')} onCard />
      </section>

      <section aria-labelledby="h-bloqueos" data-testid="tracking-blocks" className="space-y-2 rounded-card bg-surface p-4">
        <h2 id="h-bloqueos" className="text-base font-semibold">{t('settings.tracking.blocks.title')}</h2>
        {blocks.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted" data-testid="blocks-empty">{t('settings.tracking.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-muted">
                <tr>
                  <th className={th}>{t('settings.tracking.col.table')}</th>
                  <th className={th}>{t('settings.tracking.col.reason')}</th>
                  <th className={th}>{t('settings.tracking.col.range')}</th>
                  <th className={th}>{t('settings.tracking.col.blocked')}</th>
                  <th className={th}>{t('settings.tracking.col.unblocked')}</th>
                </tr>
              </thead>
              <tbody>
                {blockPage.rows.map((b) => (
                  <tr key={b.id} data-testid={`block-${b.id}`} data-active={b.active} className="border-t border-line">
                    <td className={`${td} font-medium`}>{b.tableId}</td>
                    <td className={td}>{b.reason ?? <span className="text-muted">—</span>}</td>
                    <td className={td} data-testid={`block-range-${b.id}`}>
                      {b.endsAt === null
                        ? t('settings.tracking.rangeOpen', { from: at(b.startsAt ?? b.blockedAt) })
                        : t('settings.tracking.rangeClosed', { from: at(b.startsAt ?? b.blockedAt), to: at(b.endsAt) })}
                    </td>
                    <td className={td}>
                      <span className="tabular-nums">{at(b.blockedAt)}</span>
                      <span className="block break-all text-muted">{b.blockedBy}</span>
                    </td>
                    <td className={td} data-testid={`block-state-${b.id}`}>
                      {b.state === 'active' ? (
                        <span className="rounded-full bg-cancelada/10 px-2 py-0.5 text-xs font-medium text-cancelada">{t('settings.tracking.active')}</span>
                      ) : b.state === 'scheduled' ? (
                        <span className="rounded-full bg-alerta/10 px-2 py-0.5 text-xs font-medium text-alerta">{t('settings.tracking.scheduled')}</span>
                      ) : b.state === 'ended' ? (
                        <>
                          <span className="tabular-nums">{at(b.endsAt!)}</span>
                          <span className="block text-muted">{t('settings.tracking.endedAt')}</span>
                        </>
                      ) : (
                        <>
                          <span className="tabular-nums">{at(b.unblockedAt!)}</span>
                          <span className="block break-all text-muted">{b.unblockedBy}</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination {...blockPage.pager} label={t('settings.tracking.blocks.pages')} onCard />
      </section>
    </div>
  )
}
