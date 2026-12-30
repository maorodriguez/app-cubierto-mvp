import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { DEFAULT_FILTERS, type Filters } from '../lib/booking-filters'
import { PlanView } from '../components/floor-plan/plan-view'
import { usePlan } from '../components/floor-plan/use-plan'
import { Timeline } from '../components/reservations/timeline'
import { BookingList } from '../components/reservations/booking-list'
import { useBookingActions } from '../components/reservations/use-booking-actions'
import { KpiStrip } from '../components/reservations/kpi-strip'
import { MoveDialog, type MoveTarget } from '../components/reservations/move-dialog'
import { ReservationForm } from '../components/reservations/reservation-form'
import { ReservationPanel } from '../components/reservations/panel'
import { WalkInDialog } from '../components/reservations/walk-in-dialog'
import { SurveyDialog } from '../components/surveys/survey-dialog'
import { useReservations, type Day } from '../components/reservations/use-reservations'
import { reservationsSearchSchema } from '../lib/route-search'
import type { Reservation } from '../lib/reservations'
import type { Plan } from '../lib/floor-plan'
import { getPlan, listReservations } from '../server/api'
import { useT } from '../i18n/react'
import { Tabs } from '../components/tabs'

export const Route = createFileRoute('/_app/reservations')({
  // Zone and date live in the URL: they survive reloads and can be shared. An invalid value is ignored.
  validateSearch: reservationsSearchSchema,
  // Only the date reloads the data; changing zone doesn't request anything from the server.
  loaderDeps: ({ search }) => ({ date: search.date }),
  loader: async ({ deps }) => {
    const [plan, day] = await Promise.all([getPlan(), listReservations({ data: { date: deps.date } })])
    return { plan, day }
  },
  component: ReservationsPage,
})

function ReservationsPage() {
  const { plan, day } = Route.useLoaderData()
  const { zone, view, panel } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // The filters live here, above the date key: they survive a date change but not a reload.
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  // key: when the date changes, the lists' live state is reset with what the route loaded.
  return (
    <ReservationsDay
      key={day.date}
      plan={plan}
      day={day}
      zoneId={zone}
      view={view ?? 'map'}
      onView={(v) => navigate({ search: (prev) => ({ ...prev, view: v === 'map' ? undefined : v }), replace: true })}
      panelCollapsed={panel === 'collapsed'}
      onTogglePanel={() => navigate({ search: (prev) => ({ ...prev, panel: prev.panel ? undefined : 'collapsed' }), replace: true, resetScroll: false })}
      filters={filters}
      onFilters={setFilters}
      onZone={(id) => navigate({ search: (prev) => ({ ...prev, zone: id }), replace: true })}
      onDate={(date) => navigate({ search: (prev) => ({ ...prev, date }) })}
    />
  )
}

type DayProps = {
  plan: Plan
  day: Day
  zoneId: number | undefined
  view: 'map' | 'list' | 'timeline'
  onView: (v: 'map' | 'list' | 'timeline') => void
  panelCollapsed: boolean
  onTogglePanel: () => void
  filters: Filters
  onFilters: (f: Filters) => void
  onZone: (id: number) => void
  onDate: (date: string | undefined) => void
}

function ReservationsDay({ plan: initialPlan, day: loaded, zoneId, view, onView, panelCollapsed, onTogglePanel, filters, onFilters, onZone, onDate }: DayProps) {
  const { t } = useT()
  // The live plan is kept here so the map, the indicator strip and the list read the same state.
  const livePlan = usePlan(initialPlan)
  // Reservation form: initial table and date depend on where it is opened from. A past date is replaced by today.
  const [form, setForm] = useState<{ tableId?: string; date: string; editing?: Reservation } | null>(null)
  const [walkIn, setWalkIn] = useState(false)
  const [surveyHold, setSurveyHold] = useState(false)
  const { items, upsert, refresh, todayNow } = useReservations(loaded, livePlan.now, form !== null || walkIn || surveyHold, livePlan.corrections)
  const actions = useBookingActions({ upsert, refresh })
  // What is drawn; the handlers below read the clock again when pressed.
  const day = { ...loaded, today: todayNow() }
  // Today leaves the URL without a date.
  const pickDate = (date?: string) => onDate(date === todayNow() ? undefined : date)
  const zones = livePlan.plan.zones.map((z) => z.name)
  // Seated group being moved to another table (destination dialog).
  const [moving, setMoving] = useState<MoveTarget | null>(null)
  // Booking whose survey link is on screen. Held here so that the dialog outlives its card (a tab change, a live update).
  const [surveyed, setSurveyed] = useState<Reservation | null>(null)
  const edit = (b: Reservation) => setForm({ date: b.date ?? todayNow(), editing: b })
  const moveGroup = (b: Reservation) => setMoving({ id: b.id, pax: b.pax, tableId: b.tableId, seatedAt: b.seatedAt })
  // A walk-in is seated at the server's date: only today offers it.
  // Pressed on a screen drawn before midnight (just woken), it only draws the screen again.
  const [, redraw] = useState(0)
  const onWalkIn = day.date === day.today ? () => (day.date === todayNow() ? setWalkIn(true) : redraw((n) => n + 1)) : undefined
  const open = (tableId?: string) => {
    const today = todayNow()
    setForm({ tableId, date: tableId || day.date < today ? today : day.date })
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4">
      <KpiStrip tables={livePlan.plan.tables} items={items} onNew={() => open()} onWalkIn={onWalkIn} />
      <Tabs
        label={t('reservations.view.aria')}
        value={view}
        onChange={onView}
        items={(['map', 'list', 'timeline'] as const).map((v) => ({
          value: v,
          testId: `view-${v}`,
          label: t(v === 'map' ? 'reservations.view.map' : v === 'list' ? 'reservations.view.list' : 'reservations.view.timeline'),
        }))}
      />
      {view === 'timeline' ? (
        <Timeline
          plan={livePlan.plan}
          day={day}
          items={items}
          zones={zones}
          now={livePlan.now}
          actions={actions}
          filters={filters}
          onFilters={onFilters}
          onDate={pickDate}
          onNew={open}
          onWalkIn={onWalkIn}
          onEdit={edit}
          onMove={moveGroup}
          onSurvey={setSurveyed}
        />
      ) : view === 'list' ? (
        <BookingList
          items={items}
          zones={zones}
          today={day.today}
          date={day.date}
          now={livePlan.now}
          actions={actions}
          filters={filters}
          onFilters={onFilters}
          onDate={pickDate}
          onNew={() => open()}
          onEdit={edit}
          onMove={moveGroup}
          onSurvey={setSurveyed}
        />
      ) : (
        <div className={`items-start gap-4 space-y-4 lg:grid lg:space-y-0 ${panelCollapsed ? 'lg:grid-cols-[minmax(0,1fr)_3rem]' : 'lg:grid-cols-[minmax(0,1fr)_22rem]'}`}>
          <PlanView
            plan={livePlan.plan}
            items={items}
            date={day.date}
            now={livePlan.now}
            refresh={livePlan.refresh}
            setOccupation={livePlan.setOccupation}
            setBlock={livePlan.setBlock}
            zoneId={zoneId}
            onZone={onZone}
            onReserve={open}
            onMove={setMoving}
          />
          <ReservationPanel
            collapsed={panelCollapsed}
            onToggle={onTogglePanel}
            day={day}
            items={items}
            upsert={upsert}
            refresh={refresh}
            filters={filters}
            onFilters={onFilters}
            zones={zones}
            onDate={pickDate}
            onNew={() => open()}
            onWalkIn={onWalkIn}
            onEdit={edit}
            onMove={moveGroup}
            onSurvey={setSurveyed}
          />
        </div>
      )}
      {moving && (
        <MoveDialog
          target={moving}
          plan={livePlan.plan}
          onClose={() => setMoving(null)}
          onMoved={(b) => {
            upsert(b)
            void livePlan.refresh()
          }}
        />
      )}
      {surveyed && <SurveyDialog booking={surveyed} onClose={() => (setSurveyed(null), setSurveyHold(false))} onHold={setSurveyHold} />}
      {walkIn && (
        <WalkInDialog
          plan={livePlan.plan}
          refreshPlan={livePlan.refresh}
          onClose={() => setWalkIn(false)}
          onSeated={(tableId, occupation) => {
            livePlan.setOccupation(tableId, occupation)
            void refresh().catch(() => {}) // the seating already happened; live events and reconnection catch up
          }}
        />
      )}
      {form && <ReservationForm plan={livePlan.plan} initial={form} editing={form.editing} today={day.today} onClose={() => setForm(null)} onCreated={upsert} />}
    </div>
  )
}
