import { useEffect, useRef, useState } from 'react'
import { formatBirthday } from '../../lib/customers'
import type { ReservationStatus } from '../../lib/reservations'
import { useT } from '../../i18n/react'
import type { CustomerDetail as Detail, CustomerRow } from '../../server/customers'
import { IconClose } from '../icons'
import { VipBadge } from './vip-badge'
import { BlockedBadge } from './blocked-badge'
import { TagPicker } from './tag-picker'
import type { TagInfo } from '../../lib/tags'
import { BookingStatus } from '../../lib/stored-values'

const STATUS: Record<ReservationStatus, string> = {
  [BookingStatus.upcoming]: 'bg-secondary/10 text-secondary',
  [BookingStatus.seated]: 'bg-sentada/10 text-sentada',
  [BookingStatus.finished]: 'bg-ink/5 text-muted',
  [BookingStatus.cancelled]: 'bg-cancelada/10 text-cancelada',
}

const HISTORY_PAGE = 10

type Props = { detail: Detail; onClose: () => void; onEdit: (c: CustomerRow) => void; onVip: (c: CustomerRow) => void; onBlock: (c: CustomerRow) => void; allTags: TagInfo[]; onTags: (c: CustomerRow, ids: number[]) => Promise<string | null>; onTagCreated: () => void }

// Side panel with a customer's data, figures and history.
export function CustomerDetail({ detail, onClose, onEdit, onVip, onBlock, allTags, onTags, onTagCreated }: Props) {
  const { t, locale, fmt, origin, status } = useT()
  const day = (d: string | null) => (d ? fmt.date(d) : '—')
  const { customer: c, history } = detail
  const closeRef = useRef<HTMLButtonElement>(null)
  const historyRef = useRef<HTMLUListElement>(null)
  const [shown, setShown] = useState(HISTORY_PAGE)
  useEffect(() => closeRef.current?.focus(), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const stats = [
    { id: 'reservas', label: t('customers.col.bookings'), value: String(c.bookings) },
    { id: 'llego', label: t('customers.col.arrived'), value: String(c.arrived) },
    { id: 'ultima', label: t('customers.col.last'), value: day(c.last) },
    // The next booking is the figure that matters here; without one, its dash stays quiet.
    { id: BookingStatus.upcoming, label: t('customers.col.next'), value: day(c.next), weight: c.next ? 'text-lg font-semibold' : 'text-sm text-muted' },
  ]

  return (
    <>
      <div onClick={onClose} aria-hidden="true" className="fixed inset-0 z-40 bg-scrim" />
      <aside role="dialog" aria-modal="true" aria-label={t('customers.detail.label', { name: c.name })} data-testid="customer-detail" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-surface shadow-overlay">
        <header className="flex items-start gap-2 p-4">
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              <span className="break-words" data-testid="detail-name">{c.name}</span>
              {c.vip && <VipBadge />}
              {c.blocked && <BlockedBadge />}
            </h2>
            <p className="tabular-nums text-sm text-muted">
              {c.countryCode} {c.phone}
            </p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-6">
          <div className="flex gap-2">
            <button type="button" onClick={() => onEdit(c)} data-testid="detail-edit" className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary">
              {t('common.edit')}
            </button>
            <button
              type="button"
              aria-pressed={c.vip}
              onClick={() => onVip(c)}
              data-testid="detail-vip"
              className={`touch-target flex-1 rounded-control text-sm font-medium ${c.vip ? 'bg-alerta/15 text-alerta' : 'bg-ink/5'}`}
            >
              {c.vip ? t('customers.vip.remove') : t('customers.vip.add')}
            </button>
          </div>
          <button
            type="button"
            aria-pressed={c.blocked}
            onClick={() => onBlock(c)}
            data-testid="detail-block"
            className={`touch-target w-full rounded-control text-sm font-medium ${c.blocked ? 'bg-cancelada/15 text-cancelada' : 'bg-ink/5'}`}
          >
            {c.blocked ? t('customers.blacklist.remove') : t('customers.blacklist.add')}
          </button>

          <section aria-label={t('customers.tags.title')} className="space-y-2" data-testid="detail-tags">
            <h3 className="text-sm font-semibold">{t('customers.tags.title')}</h3>
            <TagPicker all={allTags} selected={c.tags.map((tag) => tag.id)} onChange={(ids) => onTags(c, ids)} onCreated={onTagCreated} />
          </section>

          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">{t('customers.col.email')}</dt>
              <dd className="break-all text-right" data-testid="detail-email">{c.email ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">{t('customers.col.birthday')}</dt>
              <dd className="tabular-nums" data-testid="detail-birthday">{formatBirthday(c.birthday, locale) || '—'}</dd>
            </div>
            {c.blocked && c.blockedReason && (
              <div>
                <dt className="text-muted">{t('customers.blacklist.reasonShown')}</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words" data-testid="detail-blocked-reason">{c.blockedReason}</dd>
              </div>
            )}
            {c.notes && (
              <div>
                <dt className="text-muted">{t('customers.detail.notes')}</dt>
                <dd className="mt-1 whitespace-pre-wrap" data-testid="detail-notes">{c.notes}</dd>
              </div>
            )}
          </dl>

          <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-[1fr_1fr_1.5fr_2fr]">
            {stats.map((s) => (
              <div key={s.id} className="rounded-control bg-background px-1 py-2">
                <p className={`leading-7 tabular-nums ${s.weight ?? 'text-sm font-medium'}`} data-testid={`detail-${s.id}`}>{s.value}</p>
                <p className="text-xs text-muted">{s.label}</p>
              </div>
            ))}
          </div>

          <section aria-label={t('customers.detail.historyLabel')} className="space-y-2">
            <h3 className="text-sm font-semibold">{t('customers.detail.history')}</h3>
            {history.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted" data-testid="history-empty">{t('customers.detail.historyEmpty')}</p>
            ) : (
              <ul ref={historyRef} tabIndex={-1} className="space-y-2" data-testid="history">
                {history.slice(0, shown).map((h) => (
                  <li key={h.id} data-testid={`history-${h.id}`} data-status={h.status} className="flex items-center gap-3 rounded-control bg-background px-3 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="flex gap-3 font-medium tabular-nums">
                        <span>{day(h.date)}</span>
                        <span>{h.time}</span>
                      </p>
                      <p className="flex flex-wrap gap-x-3 text-muted">
                        <span>{t('people.count', { count: h.pax })}</span>
                        <span>
                          {h.zoneName}: {h.tableId}
                        </span>
                        {h.origin ? <span className="first-letter:uppercase">{origin(h.origin)}</span> : null}
                      </p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[h.status]}`}>{status(h.status)}</span>
                  </li>
                ))}
              </ul>
            )}
            {history.length > shown && (
              <button
                type="button"
                onClick={() => {
                  setShown(shown + HISTORY_PAGE)
                  // The button goes away with the last batch: focus stays in the list instead of falling to the page.
                  if (history.length <= shown + HISTORY_PAGE) historyRef.current?.focus({ preventScroll: true })
                }}
                data-testid="history-more"
                className="touch-target w-full rounded-control bg-ink/5 text-sm font-medium hover:bg-ink/10"
              >
                {t('common.showMore')}
              </button>
            )}
          </section>
        </div>
      </aside>
    </>
  )
}
