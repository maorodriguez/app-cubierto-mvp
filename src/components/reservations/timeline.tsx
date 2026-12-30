import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_FILTERS, filterBookings, isFiltering, type Filters } from '../../lib/booking-filters'
import type { Plan } from '../../lib/floor-plan'
import { occupationKey, type Reservation } from '../../lib/reservations'
import { SLOT_MINUTES, buildTimeline, hhmm } from '../../lib/timeline'
import { useT } from '../../i18n/react'
import { IconLock } from '../icons'
import { useDismiss } from '../use-dismiss'
import { DateNav } from './date-nav'
import { FilterBar } from './filter-bar'
import { ReservationCard } from './reservation-card'
import { LANE_PX, SLOT_PX, TimelineBlockButton } from './timeline-block'
import type { Day } from './use-reservations'
import type { useBookingActions } from './use-booking-actions'

type Actions = ReturnType<typeof useBookingActions>

const LABEL_PX = 112 // fixed column of tables
const GRID = `repeating-linear-gradient(90deg, var(--color-line) 0 1px, transparent 1px ${SLOT_PX}px)`

type Props = {
  plan: Plan
  day: Day
  items: Reservation[]
  zones: string[]
  now: () => number
  actions: Actions
  filters: Filters
  onFilters: (f: Filters) => void
  onDate: (date?: string) => void
  onNew: (tableId?: string) => void
  onWalkIn?: () => void
  onEdit: (b: Reservation) => void
  onMove: (b: Reservation) => void
  onSurvey: (b: Reservation) => void
}

// Server time, refreshed every 30 seconds for the "now" line.
// A new plan (`answer`) or a new day reads the clock again at once.
function useNowMs(serverNow: () => number, answer: number, today: string) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    setNow(serverNow())
    const t = setInterval(() => setNow(serverNow()), 30_000)
    return () => clearInterval(t)
  }, [serverNow, answer, today])
  return now
}

export function Timeline({ plan, day, items, zones, now, actions, filters, onFilters, onDate, onNew, onWalkIn, onEdit, onMove, onSurvey }: Props) {
  const { t } = useT()
  const nowMs = useNowMs(now, plan.serverNow, day.today)
  const visible = useMemo(() => filterBookings(items, filters), [items, filters])
  const timeline = useMemo(
    () =>
      buildTimeline({
        zones: plan.zones,
        tables: plan.tables,
        items: visible,
        rotationMinutes: day.rotationMinutes,
        rotationRules: day.rotationRules,
        window: day.window,
        zoneName: filters.zone,
        showCancelled: filters.status === 'cancelled',
        date: day.date,
        today: day.today,
        nowMs,
        timezone: day.timezone,
      }),
    [plan.zones, plan.tables, visible, day.rotationMinutes, day.rotationRules, day.window, day.date, day.today, day.timezone, filters.zone, filters.status, nowMs],
  )
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const [openId, setOpenId] = useState<number | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const filtering = isFiltering(filters)
  const open = openId === null ? null : (items.find((b) => b.id === openId) ?? null)
  const closeDialog = () => {
    setOpenId(null)
    trigger.current?.focus()
  }
  useDismiss(open !== null, dialog, closeDialog)
  // If the block disappears (another device deleted it), the dialog closes itself.
  useEffect(() => {
    if (openId !== null && !items.some((b) => b.id === openId)) setOpenId(null)
  }, [openId, items])

  // On open, the axis scrolls to the current time (today) or to the day's first block, to avoid starting in an empty area.
  const focusMinute = timeline.nowMinute ?? timeline.zones.flatMap((z) => z.rows.flatMap((r) => r.blocks.map((b) => b.start))).sort((a, b) => a - b)[0] ?? timeline.start
  useEffect(() => {
    scroller.current?.scrollTo({ left: Math.max(0, ((focusMinute - timeline.start) / SLOT_MINUTES - 2) * SLOT_PX) })
    // only on mount: live changes must not move what the user is looking at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A refused undo can take its booking off the screen: the message stays above the timeline until the filters change.
  const orphaned = actions.orphanedErrors(open ? [...visible, open] : visible)
  const changeFilters = (f: Filters) => {
    actions.clearErrors()
    onFilters(f)
  }

  const width = timeline.slots * SLOT_PX
  const toggle = (id: number) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const ticks = Array.from({ length: timeline.slots }, (_, i) => timeline.start + i * SLOT_MINUTES)
  const nowLeft = timeline.nowMinute === null ? null : ((timeline.nowMinute - timeline.start) / SLOT_MINUTES) * SLOT_PX

  return (
    <section aria-label={t('reservations.timeline.aria')} className="min-w-0 space-y-4" data-testid="timeline">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[18rem] flex-1">
          <DateNav date={day.date} today={day.today} onDate={onDate} />
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {onWalkIn && (
            <button type="button" onClick={onWalkIn} data-testid="walk-in-new" className="touch-target whitespace-nowrap rounded-control bg-tertiary/10 px-4 text-sm font-medium text-tertiary hover:bg-tertiary/20">
              {t('reservations.walkInPlus')}
            </button>
          )}
          <button type="button" onClick={() => onNew()} className="touch-target whitespace-nowrap rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
            {t('reservations.newPlus')}
          </button>
        </div>
      </div>
      <FilterBar filters={filters} onChange={changeFilters} zones={zones} showStatus />

      {orphaned.map(([id, error]) => (
        <p key={id} role="alert" className="text-sm text-cancelada" data-testid="timeline-error">
          {error}
        </p>
      ))}

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label={t('reservations.timeline.legendAria')} data-testid="timeline-legend">
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] border border-secondary bg-secondary/15" />{t('reservations.timeline.legendUpcoming')}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] bg-sentada" />{t('reservations.timeline.legendSeated')}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] bg-tertiary outline outline-1 -outline-offset-2 outline-dashed outline-on-tertiary" />{t('reservations.walkIn')}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] border border-line bg-libre" />{t('status.finished')}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] outline outline-2 outline-alerta" style={{ backgroundImage: 'repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-alerta) 45%, transparent) 0 4px, color-mix(in srgb, var(--color-alerta) 12%, transparent) 4px 8px)' }} />{t('reservations.conflict')}</li>
      </ul>

      {timeline.zones.length === 0 ? (
        <div className="space-y-3 rounded-card bg-surface py-12 text-center text-sm text-muted" data-testid="timeline-empty">
          <p>{filtering ? t('reservations.noResults') : t('reservations.timeline.noTables')}</p>
          {filtering && (
            <button type="button" onClick={() => changeFilters(DEFAULT_FILTERS)} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('reservations.clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <div ref={scroller} className="isolate max-h-[70vh] overflow-auto rounded-card bg-surface" data-testid="timeline-scroll">
          <div style={{ width: LABEL_PX + width }} role="grid" aria-label={t('reservations.timeline.gridAria', { day: day.date })}>
            <div role="row" className="sticky top-0 z-30 flex bg-surface">
              <div role="columnheader" className="sticky left-0 z-40 shrink-0 bg-surface px-3 py-2 text-xs font-semibold text-muted" style={{ width: LABEL_PX }}>
                {t('reservations.table')}
              </div>
              <div className="relative flex" style={{ width }}>
                {ticks.map((m) => (
                  <div key={m} role="columnheader" className="shrink-0 border-l border-line px-1 py-2 text-xs tabular-nums text-muted" style={{ width: SLOT_PX }}>
                    {hhmm(m)}
                  </div>
                ))}
              </div>
            </div>

            {timeline.zones.map((z) => {
              const isCollapsed = collapsed.has(z.id)
              const bookings = z.rows.reduce((n, r) => n + r.blocks.filter((b) => !b.cancelled).length, 0)
              return (
                <div key={z.id} role="rowgroup" data-testid={`tl-zone-${z.id}`}>
                  <div role="row" className="sticky left-0 z-20 flex">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      data-testid={`tl-zone-toggle-${z.id}`}
                      onClick={() => toggle(z.id)}
                      className="touch-target flex w-full items-center bg-background px-3 text-left text-sm font-medium text-muted"
                    >
                      <span className="sticky left-3 flex items-center gap-2">
                        <span aria-hidden>{isCollapsed ? '▸' : '▾'}</span>
                        <span>{z.name}</span>
                        <span className="flex gap-3 font-normal normal-case tabular-nums">
                          <span>{t('reservations.timeline.tablesCount', { count: z.rows.length })}</span>
                          <span>{t('bookings.count', { count: bookings })}</span>
                        </span>
                      </span>
                    </button>
                  </div>
                  {!isCollapsed &&
                    z.rows.map((r) => (
                      <div key={r.table.id} role="row" data-testid={`tl-row-${r.table.id}`} className="flex border-t border-line">
                        <div role="rowheader" className="sticky left-0 z-10 flex shrink-0 items-center justify-between gap-1 bg-surface px-3" style={{ width: LABEL_PX, minHeight: r.lanes * LANE_PX }}>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">{r.table.id}</p>
                            <p className="text-xs text-muted">{t('reservations.pax', { n: r.table.maxPax })}</p>
                            {r.block && (
                              <p className="flex items-center gap-1 text-xs text-alerta" data-testid={`tl-blocked-${r.table.id}`} title={r.block.reason ?? undefined}>
                                <IconLock width={12} height={12} />
                                {t('reservations.timeline.blocked')}{r.block.reason ? `: ${r.block.reason}` : ''}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={t('reservations.timeline.addAria', { table: r.table.id })}
                            data-testid={`tl-add-${r.table.id}`}
                            onClick={() => onNew(r.table.id)}
                            className="touch-target grid shrink-0 place-items-center rounded-control text-lg text-muted hover:bg-ink/5 hover:text-ink"
                          >
                            +
                          </button>
                        </div>
                        <div role="gridcell" className="relative shrink-0" style={{ width, height: r.lanes * LANE_PX, backgroundImage: GRID }}>
                          {r.bands.map((b, i) => {
                            const left = ((Math.max(b.start, timeline.start) - timeline.start) / SLOT_MINUTES) * SLOT_PX
                            const right = ((Math.min(b.end, timeline.end) - timeline.start) / SLOT_MINUTES) * SLOT_PX
                            return right > left ? (
                              <span
                                key={i}
                                aria-hidden
                                data-testid={`tl-band-${r.table.id}`}
                                className="pointer-events-none absolute inset-y-0 border-x border-line"
                                style={{ left, width: right - left, backgroundImage: 'repeating-linear-gradient(45deg, var(--hatch-a) 0 5px, var(--hatch-b) 5px 10px)' }}
                              />
                            ) : null
                          })}
                          {nowLeft !== null && <span aria-hidden data-testid="tl-now" className="pointer-events-none absolute inset-y-0 z-[5] w-0.5 bg-cancelada" style={{ left: nowLeft }} />}
                          {r.blocks.map((b) => (
                            <TimelineBlockButton
                              key={b.booking.id}
                              block={b}
                              axisStart={timeline.start}
                              onOpen={(el) => {
                                trigger.current = el
                                setOpenId(b.booking.id)
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-scrim-strong p-4" data-testid="timeline-dialog-backdrop">
          <div ref={dialog} role="dialog" aria-modal="true" aria-label={t('reservations.timeline.detailAria')} className="w-full max-w-md space-y-2 rounded-card bg-background p-3 shadow-overlay" data-testid="timeline-dialog">
            <div className="flex items-center justify-between px-1">
              <p className="flex gap-3 text-sm font-semibold">
                <span>{t('reservations.timeline.detailTitle', { table: open.tableId })}</span>
                <span className="tabular-nums">{open.time}</span>
              </p>
              <button type="button" onClick={closeDialog} aria-label={t('common.close')} data-testid="timeline-dialog-close" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5">
                {t('common.close')}
              </button>
            </div>
            <ul>
              <ReservationCard
                key={occupationKey(open)}
                booking={open}
                canSeat={day.date === day.today}
                busy={actions.busyId === open.id}
                error={actions.errors[open.id] || undefined}
                onSeat={() => void actions.seat(open)}
                onCancel={() => void actions.cancel(open)}
                onRelease={() => void actions.release(open)}
                onUndo={() => void actions.undo(open)}
                onEdit={() => {
                  closeDialog()
                  onEdit(open)
                }}
                onMove={() => {
                  closeDialog()
                  onMove(open)
                }}
                onSurvey={() => {
                  closeDialog()
                  onSurvey(open)
                }}
              />
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}
