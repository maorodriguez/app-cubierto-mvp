import { useEffect, useId, useMemo, useState } from 'react'
import { DEFAULT_FILTERS, filterBookings, isFiltering, type Filters } from '../../lib/booking-filters'
import { occupationKey, type Reservation, type ReservationStatus } from '../../lib/reservations'
import { DateNav } from './date-nav'
import { FilterBar } from './filter-bar'
import { ReservationCard } from './reservation-card'
import { useBookingActions } from './use-booking-actions'
import type { Day } from './use-reservations'
import { BookingStatus } from '../../lib/stored-values'
import { groupByHour } from '../../lib/booking-groups'
import { useT } from '../../i18n/react'
import { IconChevronRight } from '../icons'
import type { TextKey } from '../../i18n/core'

type TabKey = 'upcoming' | 'seated' | 'finished'

const TABS: { key: TabKey; label: TextKey; statuses: ReservationStatus[]; empty: TextKey }[] = [
  { key: 'upcoming', label: 'reservations.statusPlural.upcoming', statuses: [BookingStatus.upcoming], empty: 'reservations.panel.empty.upcoming' },
  { key: 'seated', label: 'reservations.statusPlural.seated', statuses: [BookingStatus.seated], empty: 'reservations.panel.empty.seated' },
  { key: 'finished', label: 'reservations.statusPlural.finished', statuses: [BookingStatus.finished, BookingStatus.cancelled], empty: 'reservations.panel.empty.finished' },
]

type Props = {
  day: Day
  items: Reservation[]
  upsert: (b: Reservation) => void
  refresh: () => Promise<void>
  filters: Filters
  onFilters: (f: Filters) => void
  zones: string[]
  onDate: (date?: string) => void
  onNew: () => void
  onWalkIn?: () => void
  onEdit: (b: Reservation) => void
  onMove: (b: Reservation) => void
  onSurvey: (b: Reservation) => void
  collapsed: boolean
  onToggle: () => void
}

export function ReservationPanel({ day, items, upsert, refresh, filters, onFilters, zones, onDate, onNew, onWalkIn, onEdit, onMove, onSurvey, collapsed, onToggle }: Props) {
  const { t, fmt } = useT()
  const bodyId = useId()
  const dateId = useId()
  const [tab, setTab] = useState<TabKey>('upcoming')
  const actions = useBookingActions({ upsert, refresh })
  const isToday = day.date === day.today
  // The date navigator is hidden when collapsed, so the bar says which day the figures belong to.
  const barDate = collapsed && !isToday
  // Scroll anchoring is off (styles.css) only until the toggled layout has been painted: live updates keep it.
  const [painted, setPainted] = useState(collapsed)
  const toggling = painted !== collapsed
  useEffect(() => {
    if (!toggling) return
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => setPainted(collapsed))))
    return () => cancelAnimationFrame(frame)
  }, [toggling, collapsed])

  // Search, type and zone are applied here; status is already filtered by the tabs.
  const visible = useMemo(() => filterBookings(items, { ...filters, status: 'all' }), [items, filters])
  const filtering = isFiltering({ ...filters, status: 'all' })
  const counts = useMemo(
    () => Object.fromEntries(TABS.map((tb) => [tb.key, visible.filter((b) => tb.statuses.includes(b.status)).length])) as Record<TabKey, number>,
    [visible],
  )
  const active = TABS.find((t) => t.key === tab)!
  const groups = useMemo(() => groupByHour(visible.filter((b) => active.statuses.includes(b.status))), [visible, active])
  // The status filter belongs to the List and the Timeline: nothing done in this panel changes it.
  const onPanelFilters = (f: Filters) => onFilters({ ...f, status: filters.status })
  // Their messages stay here until a tab is chosen.
  const orphaned = actions.orphanedErrors(groups.flatMap((g) => g.items))

  return (
    <aside aria-label={t('reservations.panel.aria')} data-panel-toggling={toggling || undefined} className={`rounded-card bg-surface lg:sticky lg:top-20 ${collapsed ? '' : 'space-y-3 p-3'}`}>
      {/* The content is hidden, never unmounted: the tab and the card errors live here. */}
      <div hidden={collapsed}>
        <DateNav date={day.date} today={day.today} onDate={onDate} />
      </div>
      {/* One toggle element in both states, so focus stays on it. */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {onWalkIn && (
          <button type="button" hidden={collapsed} onClick={onWalkIn} data-testid="walk-in-new" className="touch-target whitespace-nowrap rounded-control bg-tertiary/10 px-4 text-sm font-medium text-tertiary hover:bg-tertiary/20">
            {t('reservations.walkInPlus')}
          </button>
        )}
        <button type="button" hidden={collapsed} onClick={onNew} className="touch-target whitespace-nowrap rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
          {t('reservations.newPlus')}
        </button>
        <button
          type="button"
          data-testid="panel-toggle"
          aria-label={t('reservations.panel.toggle')}
          aria-describedby={barDate ? dateId : undefined}
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
          className={`touch-target hover:bg-ink/5 ${collapsed ? 'flex w-full items-center justify-center gap-3 rounded-card text-sm font-medium lg:flex-col lg:py-4' : 'grid place-items-center rounded-control'}`}
        >
          {collapsed && <span className="lg:[writing-mode:vertical-rl]">{t('reservations.panel.bar')}</span>}
          {barDate && (
            <span id={dateId} className="font-normal tabular-nums text-muted lg:[writing-mode:vertical-rl]">
              {fmt.shortDate(day.date)}
            </span>
          )}
          {/* Below 1024px the panel folds up and down; from there on, to the right. */}
          <IconChevronRight className={collapsed ? 'rotate-90 lg:rotate-180' : '-rotate-90 lg:rotate-0'} />
        </button>
      </div>

      <div id={bodyId} hidden={collapsed} className="space-y-4">
        <div className="space-y-3">
          <FilterBar filters={{ ...filters, status: 'all' }} onChange={onPanelFilters} zones={zones} stacked />
          <div role="tablist" aria-label={t('reservations.panel.tabsAria')} className="flex flex-wrap gap-1 rounded-control bg-background p-1">
            {TABS.map((tb) => (
              <button
                key={tb.key}
                type="button"
                role="tab"
                aria-selected={tb.key === tab}
                data-testid={`tab-${tb.key}`}
                onClick={() => {
                  setTab(tb.key)
                  actions.clearErrors()
                }}
                className={`touch-target grow basis-20 rounded-control px-1 text-xs font-medium ${tb.key === tab ? 'bg-surface text-ink shadow-sm' : 'text-muted'}`}
              >
                {t(tb.label)} <span className="tabular-nums" data-testid={`count-${tb.key}`}>({counts[tb.key]})</span>
              </button>
            ))}
          </div>
        </div>

        {orphaned.map(([id, error]) => (
          <p key={id} role="alert" className="text-sm text-cancelada" data-testid="panel-error">
            {error}
          </p>
        ))}

        <div role="tabpanel" className="space-y-4">
          {groups.length === 0 ? (
            filtering && visible.length === 0 ? (
              <div className="space-y-3 py-8 text-center text-sm text-muted" data-testid="panel-no-results">
                <p>{t('reservations.noResults')}</p>
                <button type="button" onClick={() => onPanelFilters(DEFAULT_FILTERS)} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
                  {t('reservations.clearFilters')}
                </button>
              </div>
            ) : (
              <div className="space-y-3 py-8 text-center text-sm text-muted" data-testid="panel-empty">
                <p>{t(active.empty)}</p>
                {tab === 'upcoming' && !filtering && (
                  <button type="button" onClick={onNew} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
                    {t('reservations.new')}
                  </button>
                )}
              </div>
            )
          ) : (
            groups.map((g) => (
              <section key={g.time} aria-label={t('reservations.hour', { time: g.time })} className="space-y-2">
                <h3 className="flex items-center justify-between px-1 text-sm font-semibold tabular-nums text-muted">
                  <span>{g.time}</span>
                  <span className="flex gap-3 font-normal" data-testid={`counters-${g.time}`}>
                    {g.walkIns > 0 && <span>{t('reservations.list.walkInCount', { count: g.walkIns })}</span>}
                    <span>{t('people.count', { count: g.people })}</span>
                  </span>
                </h3>
                <ul className="space-y-2">
                  {g.items.map((b) => (
                    <ReservationCard
                      key={occupationKey(b)}
                      booking={b}
                      canSeat={isToday}
                      busy={actions.busyId === b.id}
                      error={actions.errors[b.id] || undefined}
                      onSeat={() => void actions.seat(b)}
                      onCancel={() => void actions.cancel(b)}
                      onRelease={() => void actions.release(b)}
                      onUndo={() => void actions.undo(b)}
                      onEdit={() => onEdit(b)}
                      onMove={() => onMove(b)}
                      onSurvey={() => onSurvey(b)}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </aside>
  )
}
