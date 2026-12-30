import { useEffect, useMemo, useRef, useState } from 'react'
import { canTake, tablesByZone, type Plan } from '../../lib/floor-plan'
import type { Reservation } from '../../lib/reservations'
import { useMoveBooking } from './use-move-booking'
import { IconClose } from '../icons'
import { useT } from '../../i18n/react'

export type MoveTarget = { id: number; pax: number; tableId: string; seatedAt: number | null }

type Props = {
  target: MoveTarget
  plan: Plan
  onClose: () => void
  onMoved: (reservation: Reservation) => void
}

// Choose the destination table for a seated group: only free, unblocked tables with enough capacity.
export function MoveDialog({ target, plan, onClose, onMoved }: Props) {
  const { t, tr } = useT()
  const [tableId, setTableId] = useState('')
  const { busy, error, move } = useMoveBooking({ id: target.id, seatedAt: target.seatedAt, onMoved, onClose })
  const selectRef = useRef<HTMLSelectElement>(null)
  useEffect(() => selectRef.current?.focus(), [])

  const groups = useMemo(() => tablesByZone(plan, (tb) => tb.id !== target.tableId && canTake(tb, target.pax)), [plan, target])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    void move(tableId)
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-label={t('reservations.move.title')}
        data-testid="move-dialog"
        className="w-full max-w-sm space-y-4 rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('reservations.move.title')}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>
        <p className="text-sm text-muted">
          {t('reservations.move.group', { people: t('people.count', { count: target.pax }), table: target.tableId })}
        </p>
        <label className="block space-y-1 text-sm font-medium">
          <span>{t('reservations.move.destination')}</span>
          <select name="move-table"
            ref={selectRef}
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
            data-testid="move-table"
            className="h-11 w-full rounded-control bg-background px-3 text-sm font-normal outline-none focus:outline-2 focus:outline-primary"
          >
            <option value="">{t('reservations.chooseTable')}</option>
            {groups.map((g) => (
              <optgroup key={g.zone.id} label={g.zone.name}>
                {g.tables.map((tb) => (
                  <option key={tb.id} value={tb.id}>
                    {t('reservations.tableOption', { id: tb.id, max: tb.maxPax })}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {groups.length === 0 && <p className="text-sm text-muted" data-testid="move-none">{t('reservations.move.none')}</p>}
        {error && (
          <p role="alert" data-testid="move-error" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="touch-target flex-1 rounded-control bg-ink/5 text-sm">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy || groups.length === 0} className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60">
            {t('reservations.move.submit')}
          </button>
        </div>
      </form>
    </div>
  )
}
