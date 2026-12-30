import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_FILTERS, filterBookings, isFiltering, type Filters } from '../../lib/booking-filters'
import { groupByHour, zoneSummary } from '../../lib/booking-groups'
import { formatElapsed } from '../../lib/floor-plan'
import { occupationKey, type Reservation } from '../../lib/reservations'
import { useT } from '../../i18n/react'
import { canUndo } from '../../lib/undo'
import { canSurvey } from '../../lib/surveys'
import { VipBadge } from '../customers/vip-badge'
import { BlockedBadge } from '../customers/blocked-badge'
import { IconMore } from '../icons'
import { useDismiss } from '../use-dismiss'
import { DateNav } from './date-nav'
import { FilterBar } from './filter-bar'
import type { useBookingActions } from './use-booking-actions'
import { BookingStatus, BookingType } from '../../lib/stored-values'

type Actions = ReturnType<typeof useBookingActions>

// A single timer for the whole list (and only if there are rows with a stopwatch), using the server time.
function useNow(serverNow: () => number, active: boolean) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    if (!active) return
    setNow(serverNow())
    const t = setInterval(() => setNow(serverNow()), 1000)
    return () => clearInterval(t)
  }, [active, serverNow])
  return now
}

// Status color and text: the colored dot is never the only signal.
function statusOf(b: Reservation, text: string): { dot: string; text: string } {
  if (b.status === BookingStatus.cancelled) return { dot: 'bg-cancelada', text }
  if (b.status === BookingStatus.seated) return { dot: b.type === BookingType.walkIn ? 'bg-tertiary' : 'bg-sentada', text }
  if (b.status === BookingStatus.finished) return { dot: 'bg-libre', text }
  return { dot: 'bg-secondary', text }
}

type RowProps = { booking: Reservation; now: number; canSeat: boolean; actions: Actions; onEdit: () => void; onMove: () => void; onSurvey: () => void }

function Row({ booking: b, now, canSeat, actions, onEdit, onMove, onSurvey }: RowProps) {
  const { t, origin, status } = useT()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmingUndo, setConfirmingUndo] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = () => {
    setOpen(false)
    setConfirming(false)
    setConfirmingUndo(false)
  }
  useDismiss(open, ref, close)

  const st = statusOf(b, status(b.status))
  const isWalkIn = b.type === BookingType.walkIn
  const undo = canUndo(b, Date.now())
  const hasActions = b.status === BookingStatus.upcoming || b.status === BookingStatus.seated || undo === 'release' || canSurvey(b)
  const busy = actions.busyId === b.id
  const error = actions.errors[b.id]
  const itemClass = 'touch-target flex w-full items-center rounded-control px-3 text-left text-sm hover:bg-ink/5 disabled:opacity-60'

  return (
    <li
      data-testid={`row-${b.id}`}
      data-status={b.status}
      aria-label={t('reservations.list.rowAria', { who: isWalkIn ? t('reservations.walkIn') : (b.customer?.name ?? ''), vip: `${b.customer?.vip ? ' (VIP)' : ''}${b.customer?.blocked ? ` (${t('customers.blacklist.badge')})` : ''}`, people: t('people.count', { count: b.pax }), zone: b.zoneName, table: b.tableId, status: st.text })}
      className="rounded-card bg-surface"
    >
      <div className="flex min-h-14 items-center gap-3 px-3 py-2">
        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${st.dot}`} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium">
            <span className="truncate">{isWalkIn ? t('reservations.walkIn') : b.customer?.name}</span>
            {b.customer?.vip && <VipBadge />}
            {b.customer?.blocked && <BlockedBadge />}
          </p>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>
              {b.zoneName}: {b.tableId}
            </span>
            {!isWalkIn && b.origin ? <span className="first-letter:uppercase">{origin(b.origin)}</span> : null}
          </p>
        </div>
        {/* On mobile the status/stopwatch and the people count stack to leave room for the name. */}
        <div className="flex shrink-0 flex-col items-end text-sm tabular-nums sm:flex-row sm:items-center sm:gap-4">
          <span className="text-muted sm:order-1 sm:w-14 sm:text-right">{t('reservations.pax', { n: b.pax })}</span>
          <span className="sm:order-2 sm:w-24 sm:text-right" data-testid={`status-${b.id}`}>
            {b.status === BookingStatus.seated && b.seatedAt !== null ? (
              <span aria-label={t('reservations.seatedTime')}>{formatElapsed(now - b.seatedAt)}</span>
            ) : (
              <span className={b.status === BookingStatus.cancelled ? 'font-medium text-cancelada' : 'text-muted'}>{st.text}</span>
            )}
          </span>
        </div>
        <div ref={ref} className="relative w-11 shrink-0">
          {hasActions && (
            <>
              <button
                type="button"
                aria-label={t('reservations.action.actionsOf', { who: isWalkIn ? t('reservations.walkInLower') : (b.customer?.name ?? '') })}
                aria-haspopup="menu"
                aria-expanded={open}
                disabled={busy}
                onClick={() => setOpen((v) => !v)}
                className="touch-target grid place-items-center rounded-control hover:bg-ink/5 disabled:opacity-60"
              >
                <IconMore />
              </button>
              {open && (
                <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-52 rounded-card bg-surface p-1 shadow-overlay">
                  {confirming ? (
                    <div role="group" aria-label={t('reservations.confirm.cancelGroup')} className="space-y-1 p-1">
                      <p className="px-2 py-1 text-sm">{t('reservations.confirm.cancelQuestion')}</p>
                      <button type="button" role="menuitem" onClick={() => setConfirming(false)} className={itemClass}>
                        {t('reservations.no')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          close()
                          void actions.cancel(b)
                        }}
                        className={`${itemClass} font-medium text-cancelada`}
                      >
                        {t('reservations.confirm.cancelYes')}
                      </button>
                    </div>
                  ) : confirmingUndo ? (
                    <div role="group" aria-label={t('reservations.confirm.undoGroup')} className="space-y-1 p-1">
                      <p className="px-2 py-1 text-sm">{t('reservations.confirm.undoQuestion')}</p>
                      <button type="button" role="menuitem" onClick={() => setConfirmingUndo(false)} className={itemClass}>
                        {t('reservations.no')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid={`undo-confirm-${b.id}`}
                        onClick={() => {
                          close()
                          void actions.undo(b)
                        }}
                        className={`${itemClass} font-medium text-cancelada`}
                      >
                        {t('reservations.confirm.undoYes')}
                      </button>
                    </div>
                  ) : (
                    <>
                      {b.status === BookingStatus.upcoming && canSeat && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            close()
                            void actions.seat(b)
                          }}
                          className={itemClass}
                        >
                          {t('reservations.action.seat')}
                        </button>
                      )}
                      {b.status === BookingStatus.upcoming && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            close()
                            onEdit()
                          }}
                          className={itemClass}
                        >
                          {t('common.edit')}
                        </button>
                      )}
                      {b.status === BookingStatus.upcoming && (
                        <button type="button" role="menuitem" onClick={() => setConfirming(true)} className={itemClass}>
                          {t('common.cancel')}
                        </button>
                      )}
                      {b.status === BookingStatus.seated && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            close()
                            onMove()
                          }}
                          className={itemClass}
                        >
                          {t('reservations.action.moveTable')}
                        </button>
                      )}
                      {b.status === BookingStatus.seated && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            close()
                            void actions.release(b)
                          }}
                          className={itemClass}
                        >
                          {t('reservations.action.releaseTable')}
                        </button>
                      )}
                      {undo !== null && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid={`undo-${b.id}`}
                          onClick={() => {
                            if (undo === 'walkin') setConfirmingUndo(true)
                            else {
                              close()
                              void actions.undo(b)
                            }
                          }}
                          className={itemClass}
                        >
                          {undo === 'release' ? t('reservations.action.undoRelease') : t('reservations.action.undo')}
                        </button>
                      )}
                      {canSurvey(b) && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid={`survey-${b.id}`}
                          onClick={() => {
                            // The menu goes: the dialog returns the focus to the button that opened it.
                            ref.current?.querySelector('button')?.focus()
                            close()
                            onSurvey()
                          }}
                          className={itemClass}
                        >
                          {t('survey.action')}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" data-testid={`row-error-${b.id}`} className="px-3 pb-2 text-sm text-cancelada">
          {error}
        </p>
      )}
    </li>
  )
}

type Props = {
  items: Reservation[]
  zones: string[]
  today: string
  date: string
  now: () => number
  actions: Actions
  filters: Filters
  onFilters: (f: Filters) => void
  onDate: (date?: string) => void
  onNew: () => void
  onEdit: (b: Reservation) => void
  onMove: (b: Reservation) => void
  onSurvey: (b: Reservation) => void
}

export function BookingList({ items, zones, today, date, now: serverNow, actions, filters, onFilters, onDate, onNew, onEdit, onMove, onSurvey }: Props) {
  const { t } = useT()
  const visible = useMemo(() => filterBookings(items, filters), [items, filters])
  const groups = useMemo(() => groupByHour(visible), [visible])
  const summary = useMemo(() => zoneSummary(zones, visible), [zones, visible])
  const now = useNow(serverNow, visible.some((b) => b.status === BookingStatus.seated))
  const filtering = isFiltering(filters)
  // Messages of rows the filter took out stay above the list until the filters change.
  const orphaned = actions.orphanedErrors(visible)
  const changeFilters = (f: Filters) => {
    actions.clearErrors()
    onFilters(f)
  }

  return (
    <section aria-label={t('reservations.list.aria')} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[18rem] flex-1">
          <DateNav date={date} today={today} onDate={onDate} />
        </div>
        <button type="button" onClick={onNew} className="touch-target ml-auto rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
          {t('reservations.newPlus')}
        </button>
      </div>
      <FilterBar filters={filters} onChange={changeFilters} zones={zones} showStatus />

      {orphaned.map(([id, error]) => (
        <p key={id} role="alert" className="text-sm text-cancelada" data-testid="list-error">
          {error}
        </p>
      ))}

      {groups.length === 0 ? (
        <div className="space-y-3 rounded-card bg-surface py-12 text-center text-sm text-muted" data-testid={filtering ? 'list-no-results' : 'list-empty'}>
          <p>{filtering ? t('reservations.noResults') : t('reservations.list.empty')}</p>
          {filtering ? (
            <button type="button" onClick={() => changeFilters(DEFAULT_FILTERS)} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('reservations.clearFilters')}
            </button>
          ) : (
            <button type="button" onClick={onNew} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('reservations.new')}
            </button>
          )}
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.time} aria-label={t('reservations.hour', { time: g.time })} data-testid={`group-${g.time}`} className="space-y-2">
            <h3 className="flex items-center justify-between px-1 text-sm font-semibold text-muted">
              <span className="tabular-nums">{g.time}</span>
              <span className="flex gap-3 font-normal tabular-nums" data-testid={`counters-${g.time}`}>
                <span>{t('reservations.list.walkInCount', { count: g.walkIns })}</span>
                <span>{t('bookings.count', { count: g.bookings })}</span>
                <span>{t('people.count', { count: g.people })}</span>
              </span>
            </h3>
            <ul className="space-y-2">
              {g.items.map((b) => (
                <Row key={occupationKey(b)} booking={b} now={now} canSeat={date === today} actions={actions} onEdit={() => onEdit(b)} onMove={() => onMove(b)} onSurvey={() => onSurvey(b)} />
              ))}
            </ul>
          </section>
        ))
      )}

      <section aria-label={t('reservations.list.zoneSummary')} className="overflow-x-auto rounded-card bg-surface p-3">
        <table className="w-full min-w-[420px] text-sm" data-testid="zone-summary">
          <caption className="sr-only">{t('reservations.list.zones')}</caption>
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1 font-medium">{t('reservations.list.colZone')}</th>
              <th className="py-1 text-right font-medium">{t('reservations.list.colBookings')}</th>
              <th className="py-1 text-right font-medium">{t('reservations.list.colTables')}</th>
              <th className="py-1 text-right font-medium">{t('reservations.list.colPeople')}</th>
              <th className="py-1 text-right font-medium">{t('reservations.list.colWalkIns')}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {summary.map((z) => (
              <tr key={z.zone} data-testid={`summary-${z.zone}`}>
                <th className="py-1 text-left font-medium">{z.zone}</th>
                <td className="py-1 text-right">{z.bookings}</td>
                <td className="py-1 text-right">{z.tables}</td>
                <td className="py-1 text-right">{z.people}</td>
                <td className="py-1 text-right">{z.walkIns}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  )
}
