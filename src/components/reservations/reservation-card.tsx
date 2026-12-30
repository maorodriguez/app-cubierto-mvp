import { useState } from 'react'
import type { Reservation } from '../../lib/reservations'
import { useT } from '../../i18n/react'
import { canUndo } from '../../lib/undo'
import { canSurvey } from '../../lib/surveys'
import { VipBadge } from '../customers/vip-badge'
import { BlockedBadge } from '../customers/blocked-badge'
import { BookingStatus, BookingType } from '../../lib/stored-values'

type Props = {
  booking: Reservation
  canSeat: boolean
  busy: boolean
  error: string | undefined
  onSeat: () => void
  onCancel: () => void
  onRelease: () => void
  onUndo: () => void
  onEdit: () => void
  onMove: () => void
  onSurvey: () => void
}

const button = 'touch-target whitespace-nowrap rounded-control px-3 text-sm font-medium disabled:opacity-60'

export function ReservationCard({ booking: b, canSeat, busy, error, onSeat, onCancel, onRelease, onUndo, onEdit, onMove, onSurvey }: Props) {
  const { t, origin, status } = useT()
  const [confirming, setConfirming] = useState(false)
  const [confirmingUndo, setConfirmingUndo] = useState(false)
  const undo = canUndo(b, Date.now())
  const isWalkIn = b.type === BookingType.walkIn
  const cancelled = b.status === BookingStatus.cancelled
  const surveyButton = canSurvey(b) && (
    <button type="button" onClick={onSurvey} data-testid={`survey-${b.id}`} className={`${button} flex-auto bg-ink/5`}>
      {t('survey.action')}
    </button>
  )

  return (
    <li data-testid={`booking-${b.id}`} data-status={b.status} className="space-y-3 rounded-card bg-surface p-3">
      <div className="flex items-start gap-3">
        <div
          className={`grid min-w-12 place-items-center rounded-control px-2 py-1.5 text-center leading-tight ${
            cancelled ? 'bg-cancelada/10 text-cancelada' : isWalkIn ? 'bg-tertiary/10 text-tertiary' : 'bg-secondary/10 text-secondary'
          }`}
        >
          <span className="text-lg font-semibold tabular-nums">{b.pax}</span>
          <span className="text-xs font-medium">{b.tableId}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium">
            <span className="truncate">{isWalkIn ? t('reservations.walkIn') : b.customer?.name}</span>
            {b.customer?.vip && <VipBadge />}
            {b.customer?.blocked && <BlockedBadge />}
          </p>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>{b.zoneName}</span>
            {!isWalkIn && b.origin ? <span className="first-letter:uppercase">{origin(b.origin)}</span> : null}
          </p>
          {!isWalkIn && b.customer && (
            <p className="truncate text-sm tabular-nums text-muted">
              {b.customer.countryCode} {b.customer.phone}
            </p>
          )}
          {b.notes && <p className="mt-1 line-clamp-2 text-sm text-muted">{b.notes}</p>}
        </div>
        {cancelled && <span className="rounded-full bg-cancelada/10 px-2 py-0.5 text-xs font-medium text-cancelada">{status(b.status)}</span>}
      </div>

      {b.status === BookingStatus.upcoming &&
        (confirming ? (
          <div className="flex items-center gap-2" role="group" aria-label={t('reservations.confirm.cancelGroup')}>
            <span className="flex-1 text-sm">{t('reservations.confirm.cancelQuestion')}</span>
            <button type="button" onClick={() => setConfirming(false)} className={`${button} bg-ink/5`}>
              {t('reservations.no')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirming(false)
                onCancel()
              }}
              className={`${button} bg-cancelada text-on-status`}
            >
              {t('reservations.confirm.cancelYes')}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {canSeat && (
              <button type="button" disabled={busy} onClick={onSeat} className={`${button} flex-auto bg-primary text-on-primary`}>
                {t('reservations.action.seat')}
              </button>
            )}
            <button type="button" disabled={busy} onClick={onEdit} className={`${button} flex-auto bg-ink/5`}>
              {t('common.edit')}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={`${button} flex-auto bg-ink/5`}>
              {t('common.cancel')}
            </button>
          </div>
        ))}

      {b.status === BookingStatus.seated &&
        (confirmingUndo ? (
          <div className="flex items-center gap-2" role="group" aria-label={t('reservations.confirm.undoGroup')}>
            <span className="flex-1 text-sm">{t('reservations.confirm.undoQuestion')}</span>
            <button type="button" onClick={() => setConfirmingUndo(false)} className={`${button} bg-ink/5`}>
              {t('reservations.no')}
            </button>
            <button
              type="button"
              disabled={busy}
              data-testid={`undo-confirm-${b.id}`}
              onClick={() => {
                setConfirmingUndo(false)
                onUndo()
              }}
              className={`${button} bg-cancelada text-on-status`}
            >
              {t('reservations.confirm.undoYes')}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={onMove} className={`${button} flex-auto bg-ink/5`}>
              {t('reservations.action.moveTable')}
            </button>
            <button type="button" disabled={busy} onClick={() => (isWalkIn ? setConfirmingUndo(true) : onUndo())} data-testid={`undo-${b.id}`} className={`${button} flex-auto bg-ink/5`}>
              {t('reservations.action.undo')}
            </button>
            {surveyButton}
            <button type="button" disabled={busy} onClick={onRelease} className={`${button} flex-auto bg-primary text-on-primary`}>
              {t('reservations.action.releaseTable')}
            </button>
          </div>
        ))}

      {b.status === BookingStatus.finished && (undo === 'release' || surveyButton) && (
        <div className="flex flex-wrap gap-2">
          {undo === 'release' && (
            <button type="button" disabled={busy} onClick={onUndo} aria-label={t('reservations.action.undoRelease')} data-testid={`undo-${b.id}`} className={`${button} flex-auto bg-ink/5`}>
              {t('reservations.action.undo')}
            </button>
          )}
          {surveyButton}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-cancelada" data-testid="booking-error">
          {error}
        </p>
      )}
    </li>
  )
}
