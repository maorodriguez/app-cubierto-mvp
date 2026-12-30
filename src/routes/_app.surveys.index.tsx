import { Link, createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Pagination } from '../components/customers/pagination'
import { checkSent, type ListData } from '../lib/checked-user'
import { serverAnswers } from '../components/server-answers'
import { useSearchText } from '../components/events/use-search-text'
import { IconSearch } from '../components/icons'
import { leaveStaleNotice } from '../components/leave-stale-notice'
import { useLive } from '../components/live'
import { LoadError } from '../components/load-error'
import { PageLoading } from '../components/page-loading'
import { StaleNotice } from '../components/stale-notice'
import { useRequestedSearch } from '../components/use-requested-search'
import { useStillHere } from '../components/use-still-here'
import { control } from '../components/surveys/control'
import { kept, type Mark, type Outcome } from '../components/surveys/kept-cards'
import { MetricsFigures, MetricsFilters } from '../components/surveys/metrics-view'
import { SummaryCard } from '../components/surveys/summary-card'
import { SurveyCard } from '../components/surveys/survey-card'
import { useRangeDraft } from '../components/surveys/use-range-draft'
import { can, SURVEYS_CAPABILITY, type Role } from '../lib/permissions'
import { isOtherAccount } from '../lib/screen-account'
import { surveysSearchSchema, type SurveysSearch } from '../lib/route-search'
import { RANGE_MAX_DAYS, SURVEY_STATUSES, surveyPeriod, SURVEY_SORTS } from '../lib/surveys'
import { getSurveyMetrics, listSurveys } from '../server/api'
import { clientMessage } from '../lib/client-errors'
import type { SurveyItem } from '../server/survey-list'
import type { SurveyMetrics } from '../server/survey-metrics'
import { useT } from '../i18n/react'

// The screen under the tabs of the parent route, which also guards and validates the search.
export const Route = createFileRoute('/_app/surveys/')({
  // Each change of criteria is its own match with its own load (as in Events).
  loaderDeps: ({ search }) => surveysSearchSchema.parse(search),
  shouldReload: true,
  gcTime: 0,
  loader: async ({ deps, context }): Promise<Data> => {
    const key = JSON.stringify(deps)
    // The router would also show a thrown error under the tabs, but on a failed server-rendered load the browser then discarded the server's
    // error screen, drew it again and logged two bare "Error" lines: so it is caught here. Anything else thrown (a redirect) goes on.
    // A plain string skips the serialization adapter of start.ts, so the text is withheld and logged here.
    if (deps.view === 'metrics') {
      try {
        return { view: 'metrics', metrics: await getSurveyMetrics({ data: deps }), key }
      } catch (err) {
        if (!(err instanceof Error)) throw err
        return { view: 'metrics', failed: clientMessage(err), key }
      }
    }
    const ahead = context.ahead // asked along with the check (routes/__root.tsx)
    return ahead?.key === key ? ahead : readList(deps)
  },
  pendingComponent: SurveysLoading,
  component: SurveysPage,
})

async function readList(deps: SurveysSearch, ahead?: boolean): Promise<ListData> {
  const key = JSON.stringify(deps)
  // In the browser only: on the server the count would be shared by every restaurant and go out in the page.
  const asked = typeof window === 'undefined' ? 0 : ++kept.loads
  const list = await listSurveys({ data: { ...deps, keep: kept.ids(key), ahead } })
  // A page in the server's place comes through as the Response itself; null, the session is over (only when `ahead`).
  if (!list || list instanceof Response) throw new Error('no usable answer')
  return { view: 'list', ...list, key, asked }
}

// What a change of criteria writes over the address: from page 1, unless it asks for a page.
const changed = (prev: unknown, patch: SurveysSearch): SurveysSearch => ({ ...surveysSearchSchema.parse(prev), page: undefined, ...patch })

type MetricsData = { view: 'metrics'; key: string } & ({ metrics: SurveyMetrics; failed?: undefined } | { failed: string })
type Data = ListData | MetricsData

function SurveysLoading() {
  return <PageLoading framed />
}

function SurveysPage() {
  const data: Data = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  const { search, loading } = useRequestedSearch(Route, surveysSearchSchema, data.key)
  const view = search.view ?? 'list'

  // While the other tab's answer is on its way there is nothing of this one to show yet.
  const stale = data.view !== view
  const change = (patch: SurveysSearch) => navigate({ replace: true, search: (prev) => changed(prev, patch) })

  if (stale) return <SurveysLoading />
  if (data.view === 'metrics') return <MetricsPanel data={data} search={search} loading={loading} change={change} />
  // Keyed by account: what one has typed, asked for or kept never shows under another that signed in meanwhile.
  return <SurveyList key={data.account} data={data} search={search} loading={loading} change={change} />
}

function MetricsPanel({ data, search, loading, change }: { data: MetricsData; search: SurveysSearch; loading: boolean; change: (patch: SurveysSearch) => Promise<unknown> | void }) {
  const navigate = useNavigate({ from: Route.fullPath })
  const { t } = useT()
  if (data.failed !== undefined) return <LoadError error={new Error(data.failed)} />
  return (
    <div aria-busy={loading} className="space-y-4">
      <MetricsFilters data={data.metrics} search={search} onChange={(patch) => void change(patch)} onClear={() => void navigate({ replace: true, search: { view: 'metrics' } })} />
      <p role="status" className="text-sm text-muted empty:hidden">
        {loading ? t('common.loading') : ''}
      </p>
      <MetricsFigures data={data.metrics} />
    </div>
  )
}

function SurveyList({ data, search, loading, change }: { data: ListData; search: SurveysSearch; loading: boolean; change: (patch: SurveysSearch) => Promise<unknown> | void }) {
  const router = useRouter()
  const { t } = useT()
  const stillHere = useStillHere()
  // Criteria asked for that wait for the server to answer, with the address they were asked from and whether a reading of the list was
  // under way then: the controls show them, the list and its cards stay as they are.
  const asked = useRef<{ criteria: SurveysSearch; from: string; loading: boolean } | null>(null)
  const shownSearch = { ...search, ...asked.current?.criteria }
  const period = surveyPeriod(shownSearch, data.today)
  const draft = useRangeDraft(search, data.today)
  const { range } = draft
  const list = useRef<HTMLElement>(null)

  // The cards that stay even if a reading leaves them out (docs/surveys.md, "Follow-up and internal comments").
  // The store is the module, which the loader reads too; a write to it redraws.
  const [, redraw] = useState(0)
  // The first render under another account comes before the last one's cleanup: its marks are not this one's.
  const marks = kept.account === data.account ? kept.of(data.key) : new Map<number, Mark>()
  // An action started under other criteria ends by writing into the current ones.
  const criteria = useRef(data.key)
  criteria.current = data.key
  function write(change: (next: Map<number, Mark>) => void) {
    const next = new Map(kept.of(criteria.current))
    change(next)
    Object.assign(kept, { account: data.account, criteria: criteria.current, marks: next })
    redraw((n) => n + 1)
  }
  // New criteria let every card go but the pinned ones.
  useEffect(
    () => () => {
      kept.marks = kept.pinned(kept.marks)
    },
    [data.key],
  )
  // A list of new criteria pays an owed reading only if it was asked for after it: an earlier one may lack the change.
  useEffect(() => {
    if (kept.owed !== null && data.asked > kept.owed) kept.owed = null
  }, [data.key])
  // Leaving the list lets go of the pinned ones too.
  useEffect(() => () => void Object.assign(kept, { criteria: '', marks: new Map(), owed: null }), [])
  // `fresh`: an action places a new mark, so one that ends late never touches a newer one. Returns how the action ends it.
  function keep(survey: SurveyItem, at: number, fresh?: boolean) {
    const current = kept.of(criteria.current).get(survey.id)
    const mark: Mark = current && !fresh ? current : { survey, at, pinned: fresh }
    mark.emptied = false // marked again: there is something to keep
    if (mark !== current) write((next) => void (next.delete(survey.id), next.set(survey.id, mark)))
    return (outcome: Outcome) => {
      if (kept.marks.get(survey.id) !== mark) return
      mark.pinned = outcome === 'failed'
      mark.commented = outcome === 'commented'
      // Written again, also when it stays: it now belongs to the current criteria.
      write((next) => void (outcome === 'leaves' ? next.delete(survey.id) : next.set(survey.id, mark)))
    }
  }
  const listed = new Set(data.items.map((s) => s.id))
  const shown = [...data.items]
  for (const [id, mark] of [...marks].filter(([id]) => !listed.has(id)).sort((a, b) => a[1].at - b[1].at)) shown.splice(mark.at, 0, data.kept.find((s) => s.id === id) ?? mark.survey)
  // A reading lets go of the cards off the list whose box was erased.
  useEffect(() => {
    const gone = [...marks].filter(([id, mark]) => mark.emptied && !listed.has(id))
    if (gone.length) write((next) => gone.forEach(([id]) => next.delete(id)))
  }, [data.items, data.kept])
  // What a mark shows, and where, if a later reading asked for before it lacks the card: what was drawn last.
  useEffect(() => {
    shown.forEach((survey, at) => {
      const mark = marks.get(survey.id)
      if (mark) Object.assign(mark, { survey, at })
    })
  })
  // The box was erased. A card of the list leaves it as any other; one off the list, at the next reading, not under the cursor.
  const drop = (id: number) => write((next) => void next.delete(id))
  function unkeep(id: number) {
    const mark = kept.of(criteria.current).get(id)
    if (listed.has(id)) drop(id)
    else if (mark && !mark.commented) mark.emptied = true
  }

  // The one way the list is read again after an action, however it ended. While the server does not answer, the screen stays as it is.
  async function reload(): Promise<void> {
    const { connections, loads } = kept
    // With the session over, reading the list would leave for the login and drop what is typed: it counts as no answer.
    const answers = await serverAnswers(true)
    if (!stillHere()) return // the next arrival loads its own list
    kept.owed = answers ? null : loads
    // `sync`: resolve once the new list is on screen, not before.
    if (answers) await router.invalidate({ sync: true })
    // The connection came back while the check was failing: it found nothing owed yet.
    else if (kept.connections !== connections) await reload()
  }
  const { connected } = useLive()
  useEffect(() => {
    if (!connected) return
    kept.connections++
    if (kept.owed !== null) void reload()
  }, [connected])

  // A navigation the server does not answer would put the error screen in the list's place, and the cards' messages with it: it is
  // asked first (docs/surveys.md). `checking` is the round whose answer is awaited, or 0; `failures` counts the rounds without one.
  const [checking, setChecking] = useState(0)
  const [failures, setFailures] = useState(0)
  const round = useRef(0)
  useEffect(() => () => void round.current++, []) // a check still out when the list is left changes nothing
  // What was asked is not applied: the controls go back to what the address says, as the list does. `newer`: the choice that
  // replaces it, whose own control is left as it is.
  function dropAsked(newer: SurveysSearch = {}) {
    const dropped = asked.current?.criteria ?? {}
    // With another screen asked for, its address says nothing about this list.
    const now = stillHere() ? surveysSearchSchema.parse(router.state.location.search) : search
    round.current++ // nor is it applied by a check still out
    asked.current = null
    setChecking(0)
    setFailures(0)
    if ('q' in dropped && !('q' in newer)) box.revert(now.q ?? '')
    if ('from' in dropped && !('from' in newer)) draft.revert(now)
  }
  // Without a `patch` it is "Reintentar": what waits, asked again.
  async function ask(patch?: SurveysSearch) {
    const from = router.state.location.href
    // The address changed since the last choice: that was the later one, so what waited from before it goes.
    if (asked.current && asked.current.from !== from) {
      dropAsked(patch)
      if (!patch) return
    }
    const criteria = { ...asked.current?.criteria, ...patch }
    // The boxes make no range: the dates asked before them are superseded, whichever control asks now.
    if (!(patch && 'days' in patch) && !draft.valid()) {
      delete criteria.from
      delete criteria.to
      delete criteria.days
    }
    // A page is of the list on screen: with other criteria waiting, they start at page 1.
    const { page, ...rest } = criteria
    // Read from the router now: this may be the `ask` of an older render, and the same address read again is not in its `loading`.
    const reading = router.state.isLoading || router.state.matches.some((match) => match.isFetching)
    asked.current = { criteria: Object.keys(rest).length ? { ...rest, page: undefined } : { page }, from, loading: reading }
    const n = ++round.current
    setChecking(n)
    // With the session over, going on leads to the login.
    const keep = checkSent()
    // The list is asked along with the check, as the loader would ask it (docs/surveys.md).
    const sent = readList(surveysSearchSchema.parse(changed(router.state.location.search, asked.current.criteria)), true).catch(() => undefined)
    let user: unknown
    const answers = await serverAnswers(false, (answer) => (user = answer))
    // The person first: whoever cannot see the list gets what the navigation answers, and its list is not waited for.
    const me = user as { account?: string; role: Role } | null | undefined
    const sees = answers && !!me?.account && !isOtherAccount(me.account) && can(me.role, SURVEYS_CAPABILITY)
    const ahead = sees ? await sent : undefined
    if (n !== round.current) return // a later choice asks for both
    if (router.state.location.href !== from) return dropAsked() // the address changed meanwhile: that was the later choice
    setChecking(0)
    if (!answers || (sees && !ahead)) return setFailures((f) => f + 1)
    leaveStaleNotice(list.current)
    setFailures(0)
    const next = asked.current!.criteria
    if ('from' in next) draft.wrote(next)
    const forget = keep(user, ahead) // the navigation asks for nothing
    void Promise.resolve(change(next)).finally(forget)
    asked.current = null
  }
  // The list was read again, or another one arrived: what waits goes, and the notice with it (as in Events). Not a check out for this
  // same address when it is newer than the data: a retry under the notice, or a choice made while a reading was under way.
  useEffect(() => {
    const waiting = asked.current
    if (!waiting) return
    if (checking && (failures || waiting.loading) && router.state.location.href === waiting.from) return void (waiting.loading = false)
    dropAsked()
  }, [data])
  // From the foot of a long list (the pages) the notice is out of sight.
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (failures) notice.current?.scrollIntoView({ block: 'nearest' })
  }, [failures])

  // Every change of criteria goes back to page 1 (`change`); default values are not written.
  const box = useSearchText(search.q ?? '', (q) => void ask({ q: q || undefined }))
  const filtered = !!(search.status || search.days || search.q || period.range)
  const clear = () => {
    box.reset()
    draft.setRange(null)
    void ask({ status: undefined, days: undefined, from: undefined, to: undefined, q: undefined })
  }

  function choosePeriod(value: string) {
    if (value === 'range') return draft.setRange({ from: period.from, to: period.to })
    draft.setRange(null)
    void ask({ days: value === '7' ? undefined : (Number(value) as 30 | 90), from: undefined, to: undefined })
  }
  function pick(side: 'from' | 'to', value: string) {
    const next = { from: period.from, to: period.to, ...range, [side]: value }
    draft.setRange(next)
    if (draft.complete(next)) void ask({ from: next.from, to: next.to, days: undefined })
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
      {failures > 0 && (
        <div ref={notice} className="scroll-mt-[calc(var(--topbar-height,4rem)+0.5rem)] lg:col-span-2">
          <StaleNotice data-testid="surveys-stale" onRetry={() => void ask()} />
        </div>
      )}
      <div role="search" aria-label={t('surveys.filters')} className="flex flex-wrap items-end gap-2 rounded-card bg-surface p-3 lg:col-span-2">
        <label className="flex min-w-[min(16rem,100%)] flex-1 basis-full items-center gap-2 lg:basis-0 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
          <IconSearch width={18} height={18} />
          <input
            name="survey-q"
            type="search"
            value={box.text}
            maxLength={100}
            onChange={(e) => box.type(e.target.value)}
            placeholder={t('surveys.searchPlaceholder')}
            aria-label={t('surveys.search')}
            data-testid="survey-q"
            className="h-11 w-full min-w-0 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
          />
        </label>
        <select name="survey-status-filter" aria-label={t('surveys.status')} data-testid="survey-status-filter" value={shownSearch.status ?? ''} onChange={(e) => void ask({ status: (e.target.value || undefined) as SurveysSearch['status'] })} className={control}>
          <option value="">{t('surveys.status.all')}</option>
          {SURVEY_STATUSES.map((v) => (
            <option key={v} value={v}>
              {t(`surveys.status.${v}`)}
            </option>
          ))}
        </select>
        <select name="survey-period" aria-label={t('surveys.period')} data-testid="survey-period" value={range ? 'range' : String(shownSearch.days ?? 7)} onChange={(e) => choosePeriod(e.target.value)} className={control}>
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              {t('surveys.period.days', { n })}
            </option>
          ))}
          <option value="range">{t('surveys.period.range')}</option>
        </select>
        {range &&
          (['from', 'to'] as const).map((side) => (
            <label key={side} className="grid gap-1 text-xs text-muted">
              {t(`surveys.${side}`)}
              <input type="date" name={`survey-${side}`} data-testid={`survey-${side}`} value={range[side]} onChange={(e) => pick(side, e.target.value)} className={`${control} text-ink`} />
            </label>
          ))}
        <select name="survey-sort" aria-label={t('surveys.sort')} data-testid="survey-sort" value={shownSearch.sort ?? 'recent'} onChange={(e) => void ask({ sort: e.target.value === 'recent' ? undefined : (e.target.value as SurveysSearch['sort']) })} className={control}>
          {(['recent', ...SURVEY_SORTS] as const).map((v) => (
            <option key={v} value={v}>
              {t(`surveys.sort.${v}`)}
            </option>
          ))}
        </select>
        {!draft.valid() && (
          <p role="alert" className="w-full text-sm text-cancelada">
            {t('surveys.rangeInvalid', { max: RANGE_MAX_DAYS })}
          </p>
        )}
      </div>

      <div className="space-y-4">
        <SummaryCard title={t('surveys.general')} summary={data.general} testId="summary-general" />
        <SummaryCard title={t('surveys.average')} summary={data.period} testId="summary-period" />
      </div>

      <section ref={list} tabIndex={-1} aria-busy={loading || checking > 0} aria-label={t('surveys.list')} className="min-w-0 space-y-3">
        <p role="status" className="text-sm text-muted empty:m-0">
          {loading || checking ? t('common.loading') : ''}
        </p>
        {shown.length === 0 ? (
          <div className="space-y-3 rounded-card bg-surface px-4 py-12 text-center text-sm text-muted" data-testid="surveys-empty">
            <p>{t(data.any ? 'surveys.empty.match' : 'surveys.empty.none')}</p>
            {!data.any ? (
              <Link to="/reservations" className="touch-target inline-flex items-center rounded-control bg-ink/5 px-4 font-medium text-ink">
                {t('module.empty.cta')}
              </Link>
            ) : (
              filtered && (
                <button type="button" onClick={clear} data-testid="surveys-clear" className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
                  {t('reservations.clearFilters')}
                </button>
              )
            )}
          </div>
        ) : (
          <>
            <ul className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
              {shown.map((s, i) => (
                <SurveyCard key={s.id} survey={s} timezone={data.timezone} criteria={data.key} keep={(fresh) => keep(s, i, fresh)} unkeep={() => unkeep(s.id)} reload={reload} onDismiss={listed.has(s.id) ? undefined : () => drop(s.id)} />
              ))}
            </ul>
            <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} label={t('surveys.pages')} onPage={(page) => void ask({ page: page > 1 ? page : undefined })} />
          </>
        )}
      </section>
    </div>
  )
}
