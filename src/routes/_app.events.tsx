import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { guard } from '../components/route-guard'
import { leaveStaleNotice } from '../components/leave-stale-notice'
import { EventForm } from '../components/events/event-form'
import { EventList, Upcoming } from '../components/events/event-list'
import { serverAnswers } from '../components/server-answers'
import { MonthCalendar } from '../components/events/month-calendar'
import { useSearchText } from '../components/events/use-search-text'
import { PageLoading } from '../components/page-loading'
import { StaleNotice } from '../components/stale-notice'
import { useRequestedSearch } from '../components/use-requested-search'
import { useStillHere } from '../components/use-still-here'
import { Pagination } from '../components/customers/pagination'
import { IconSearch } from '../components/icons'
import type { CalendarEvent } from '../lib/calendar-events'
import { eventsSearchSchema, type EventsCriteria } from '../lib/route-search'
import { getCalendarEvents } from '../server/api'
import { useT } from '../i18n/react'

export const Route = createFileRoute('/_app/events')({
  beforeLoad: guard('extras'),
  validateSearch: eventsSearchSchema,
  // Each change of criteria is its own match with its own load: a load still running is for other criteria and must not answer for these.
  loaderDeps: ({ search }) => eventsSearchSchema.parse(search),
  shouldReload: true,
  gcTime: 0,
  loader: async ({ deps }) => ({ ...(await getCalendarEvents({ data: deps })), key: JSON.stringify(deps) }),
  pendingComponent: PageLoading,
  component: EventsPage,
})

// Saves still running whose form is gone, and the events screen on view. Both outlive the screen that sent the save: the one that
// comes back counts it too, and a save that ends late reads the list again through it. Only events write them.
let savesRunning = 0
let inView: { reload: () => Promise<void>; count: (running: number) => void } | undefined
function countSaves(by: number) {
  savesRunning += by
  inView?.count(savesRunning)
}

function EventsPage() {
  const data = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()
  const stillHere = useStillHere()
  const { t, fmt } = useT()
  const [form, setForm] = useState<{ editing?: CalendarEvent } | null>(null)
  // The list could not be reloaded after closing the form.
  const [stale, setStale] = useState(false)
  // Reloading with the same criteria: the key does not change, so `loading` below does not tell.
  const [reloading, setReloading] = useState(false)
  // Forms closed while their save was still running.
  const [closedSaves, setClosedSaves] = useState(savesRunning)
  // False once this screen was left: a save that ends later must not move the screen that came back.
  const mounted = useRef(true)
  // Another screen was asked for since the save was sent, also one that never opened.
  const left = useRef(false)
  const opener = useRef<HTMLElement | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLElement>(null)

  const { search, loading: requested } = useRequestedSearch(Route, eventsSearchSchema, data.key)
  // The list is behind what was just saved: it says so, and cannot be edited until read again.
  const behind = reloading || closedSaves > 0
  const loading = requested || behind
  const selected = search.date ?? data.today

  // Default values are not written, and the page only counts with a search. A chosen day always is, even today's: the server's today moves on at midnight.
  const url = (next: EventsCriteria): EventsCriteria => ({
    date: next.date,
    q: next.q || undefined,
    status: next.status,
    page: next.q && (next.page ?? 1) > 1 ? next.page : undefined,
  })
  const change = (patch: EventsCriteria) => navigate({ replace: true, search: (prev) => url({ ...eventsSearchSchema.parse(prev), ...patch }) })
  const box = useSearchText(search.q ?? '', (q) => change({ q, page: undefined }))
  const pick = (date?: string, patch: EventsCriteria = {}) => {
    box.reset()
    void change({ date, q: undefined, page: undefined, ...patch })
  }
  const clearAll = () => {
    box.reset()
    void change({ q: undefined, status: undefined, page: undefined })
  }

  // Left and back: the screen on view reads its list again, on the day it shows.
  const elsewhere = () => (inView ? inView.reload() : router.invalidate())
  const reload = async (next?: EventsCriteria): Promise<void> => {
    if (!stillHere()) return // the next arrival loads its own list
    if (!mounted.current) return elsewhere()
    setReloading(true)
    const from = router.state.location.href
    const answers = await serverAnswers()
    // Someone chose another day or left meanwhile: that navigation has its own, newer load.
    if (router.state.location.href !== from) return
    if (!mounted.current) return elsewhere() // left and back during the check
    if (left.current) next = undefined
    if (!answers) return (setReloading(false), setStale(true))
    leaveStaleNotice(list.current)
    setStale(false)
    const current = JSON.stringify(eventsSearchSchema.parse(router.state.location.search))
    if (next && JSON.stringify(eventsSearchSchema.parse(url(next))) !== current) await navigate({ search: url(next) })
    else await router.invalidate()
  }
  const saved = (event: CalendarEvent) => {
    if (!form?.editing) return void reload({ date: event.date })
    void reload(search.q ? undefined : { date: event.date, status: search.status })
  }

  const open = (from: HTMLElement, editing?: CalendarEvent) => {
    opener.current = from
    setForm({ editing })
  }
  // Focus goes back to the button that opened the form, or to "Create event" if a reload removed it.
  const restoreFocus = () => {
    const from = opener.current
    const active = document.activeElement
    if (form || !from || (active && active !== document.body && active !== from)) return
    ;(from.isConnected ? from : createButton.current)?.focus()
  }
  useEffect(restoreFocus, [form])
  useEffect(() => {
    mounted.current = true
    const view = { reload, count: setClosedSaves }
    inView = view
    setClosedSaves(savesRunning) // one may have ended since the first render
    const unwatch = router.subscribe('onBeforeNavigate', ({ toLocation }) => {
      if (toLocation.pathname !== Route.fullPath) left.current = true
    })
    return () => {
      mounted.current = false
      if (inView === view) inView = undefined
      unwatch()
    }
  }, [])
  useEffect(() => {
    setStale(false)
    setReloading(false)
    restoreFocus()
    if (!form) opener.current = null
  }, [data])

  const { results } = data
  const empty = (text: string, action?: React.ReactNode) => (
    <div className="space-y-3 rounded-card bg-surface px-4 py-12 text-center text-sm text-muted" data-testid="events-empty">
      <p>{text}</p>
      {action}
    </div>
  )
  const quiet = (text: string, onClick: (from: HTMLElement) => void) => (
    <button type="button" onClick={(e) => onClick(e.currentTarget)} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
      {text}
    </button>
  )

  return (
    <div className="mx-auto grid max-w-[86rem] grid-cols-1 gap-4 p-4 lg:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start">
      <MonthCalendar selected={selected} today={data.today} counts={data.counts} onPick={pick} className="lg:col-start-1 lg:row-start-1" />

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {stale && <StaleNotice data-testid="events-stale" onRetry={() => void reload()} />}
        <div role="search" aria-label={t('events.search')} className="flex flex-wrap gap-2 rounded-card bg-surface p-3">
          <label className="flex min-w-48 flex-1 items-center gap-2 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
            <IconSearch width={18} height={18} />
            <input
              name="event-q"
              type="search"
              value={box.text}
              maxLength={100}
              onChange={(e) => box.type(e.target.value)}
              placeholder={t('events.placeholder')}
              aria-label={t('events.search')}
              data-testid="event-q"
              className="h-11 w-full min-w-0 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
            />
          </label>
          <select
            name="event-status"
            aria-label={t('events.filter')}
            data-testid="event-status"
            value={search.status ?? ''}
            onChange={(e) => void change({ status: (e.target.value || undefined) as EventsCriteria['status'], page: undefined })}
            className="h-11 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary"
          >
            <option value="">{t('events.filter.all')}</option>
            <option value="active">{t('events.filter.active')}</option>
            <option value="inactive">{t('events.filter.inactive')}</option>
          </select>
          <button type="button" ref={createButton} onClick={(e) => open(e.currentTarget)} data-testid="event-create" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary">
            {t('events.create')}
          </button>
        </div>

        <section ref={list} tabIndex={-1} aria-busy={loading} aria-label={results ? t('events.results') : fmt.date(data.date)} className="space-y-3">
          <p role="status" className="text-sm text-muted empty:m-0">
            {loading ? t('common.loading') : ''}
          </p>
          {results ? (
            results.total === 0 ? (
              empty(t('events.empty.search'), quiet(t('events.clearFilters'), clearAll))
            ) : (
              <>
                <EventList items={results.items} withDate locked={behind} onEdit={(event, from) => open(from, event)} />
                <Pagination page={results.page} pages={results.pages} total={results.total} pageSize={results.pageSize} label={t('events.pages')} onPage={(page) => void change({ page })} />
              </>
            )
          ) : (
            <>
              <h2 className="text-lg font-semibold tabular-nums">{fmt.date(data.date)}</h2>
              {data.events.length > 0 ? (
                <EventList items={data.events} locked={behind} onEdit={(event, from) => open(from, event)} />
              ) : data.hidden > 0 ? (
                empty(t('events.empty.filter'), quiet(t('events.clearFilters'), () => void change({ status: undefined })))
              ) : (
                empty(t('events.empty.day'), quiet(t('events.create'), (from) => open(from)))
              )}
            </>
          )}
        </section>
      </div>

      <Upcoming items={data.upcoming} onPick={(date) => pick(date, { status: undefined })} className="lg:col-start-1 lg:row-start-2" />

      {form && (
        <EventForm
          editing={form.editing}
          date={selected < data.today ? data.today : selected}
          today={data.today}
          onClose={(saving) => {
            setForm(null)
            if (!saving) return
            countSaves(1)
            void saving.then(() => countSaves(-1))
          }}
          onSend={() => (left.current = false)}
          onSaved={saved}
          onStale={() => void reload()}
        />
      )}
    </div>
  )
}
