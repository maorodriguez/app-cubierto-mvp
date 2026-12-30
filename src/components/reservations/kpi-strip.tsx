import { useCallback, useMemo, useRef, useState } from 'react'
import type { PlanTable } from '../../lib/floor-plan'
import { computeKpis } from '../../lib/kpis'
import type { Reservation } from '../../lib/reservations'
import { useT } from '../../i18n/react'
import { useDismiss } from '../use-dismiss'

function Stat({ id, value, label, main }: { id: string; value: string | number; label: string; main?: boolean }) {
  return (
    <div className="min-w-0 sm:min-w-[7.5rem]">
      {/* One row height for both sizes keeps the labels aligned. */}
      <p className={`flex h-9 items-end leading-none tabular-nums ${main ? 'text-3xl font-semibold sm:text-4xl' : 'text-lg font-medium sm:text-xl'}`} data-testid={`kpi-${id}`}>
        {value}
      </p>
      <p className="mt-1 text-xs leading-tight text-muted sm:text-sm">{label}</p>
    </div>
  )
}

// The "+" menu of the strip: the only walk-in action of the List. `onWalkIn` is missing on dates other than today.
export function CreateMenu({ onNew, onWalkIn }: { onNew: () => void; onWalkIn?: () => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, box, close)
  // Focus goes back to "+" first: the chosen item leaves with the menu, and the picker returns focus to what had it.
  const choose = (action: () => void) => {
    plus.current?.focus()
    setOpen(false)
    action()
  }
  const item = 'touch-target flex w-full items-center rounded-control px-3 text-left text-sm hover:bg-ink/5'
  return (
    <div ref={box} onKeyDown={(e) => e.key === 'Escape' && plus.current?.focus()} className="absolute right-2 top-2 sm:right-3 sm:top-3">
      <button
        ref={plus}
        type="button"
        data-testid="kpi-create"
        aria-label={t(onWalkIn ? 'reservations.kpi.create' : 'reservations.kpi.createBooking')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="touch-target grid place-items-center rounded-control bg-ink/5 text-lg hover:bg-ink/10"
      >
        +
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 rounded-card bg-surface p-1 shadow-overlay">
          <button type="button" role="menuitem" onClick={() => choose(onNew)} className={item}>
            {t('reservations.new')}
          </button>
          {onWalkIn && (
            <button type="button" role="menuitem" onClick={() => choose(onWalkIn)} className={item}>
              {t('reservations.walkIn')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// Two labeled groups: "Now" comes from the live plan (doesn't change with the date) and "Of the day" from the list for the chosen date.
// Always over unfiltered data.
export function KpiStrip({ tables, items, onNew, onWalkIn }: { tables: PlanTable[]; items: Reservation[]; onNew: () => void; onWalkIn?: () => void }) {
  const { t } = useT()
  const k = useMemo(() => computeKpis(tables, items), [tables, items])
  return (
    <section aria-label={t('reservations.kpi.aria')} className="relative flex flex-wrap gap-x-10 gap-y-3 rounded-card bg-surface p-3 sm:p-4 sm:pr-16">
      <div role="group" aria-label={t('reservations.kpi.now')} className="space-y-2">
        <p className="text-sm font-medium text-muted">{t('reservations.kpi.now')}</p>
        <div className="flex gap-x-4 sm:gap-x-6">
          <Stat id="seated" value={`${k.seated}/${k.capacity}`} label={t('reservations.kpi.seatedPeople')} main />
          <Stat id="walkins" value={k.activeWalkins} label={t('reservations.kpi.activeWalkins')} />
        </div>
      </div>
      <div role="group" aria-label={t('reservations.kpi.day')} className="space-y-2">
        <p className="text-sm font-medium text-muted">{t('reservations.kpi.day')}</p>
        <div className="flex gap-x-4 sm:gap-x-6">
          <Stat id="upcoming" value={k.upcoming} label={t('reservations.kpi.upcoming')} />
          <Stat id="seated-reservations" value={k.seatedReservations} label={t('reservations.kpi.seatedBookings')} />
          <Stat id="cancelled" value={k.cancelled} label={t('reservations.kpi.cancelled')} />
        </div>
      </div>
      <CreateMenu onNew={onNew} onWalkIn={onWalkIn} />
    </section>
  )
}
