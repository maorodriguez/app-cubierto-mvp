import { guard } from '../components/route-guard'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { z } from 'zod'
import { customersSearchSchema } from '../lib/route-search'
import { BlockDialog } from '../components/customers/block-dialog'
import { CustomerDetail } from '../components/customers/customer-detail'
import { CustomerForm } from '../components/customers/customer-form'
import { CustomerFilterBar } from '../components/customers/customer-filters'
import { CustomerTable } from '../components/customers/customer-table'
import { useAskedText, useSearchText } from '../components/events/use-search-text'
import { Pagination } from '../components/customers/pagination'
import { TagManager } from '../components/customers/tag-manager'
import { RecordFilterBar } from '../components/reservation-db/filters'
import { RecordTable } from '../components/reservation-db/table'
import { CustomerTabs, type CustomersView } from '../components/reservation-db/tabs'
import { SummaryCards } from '../components/customers/summary-cards'
import { DEFAULT_RECORD_FILTERS, hasRecordFilters, normalizeRecordFilters, screenRecordFilters, recordSearch, peopleNumber, type RecordFilters } from '../lib/reservation-database'
import { DEFAULT_CUSTOMER_FILTERS, hasCustomerFilters, toCustomerFilters, type CustomerFilters } from '../lib/customers'
import { getCustomerDetail, getCustomerSummary, getRecordOptions, getTags, listCustomers, listReservationRecords, setCustomerBlocked, setCustomerTags, setCustomerVip } from '../server/api'
import type { CustomerRow } from '../server/customers'
import type { TagUsage } from '../lib/tags'
import { useT } from '../i18n/react'
import { reloadUnlessSilent } from '../components/server-answers'
import { saveAnswer } from '../lib/save-answer'

type Search = z.infer<typeof customersSearchSchema>

const toFilters = (s: Search): CustomerFilters => toCustomerFilters(s)

export const Route = createFileRoute('/_app/customers')({
  beforeLoad: guard('customers'),
  validateSearch: customersSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const detail = deps.customer ? getCustomerDetail({ data: { id: deps.customer } }) : Promise.resolve(null)
    const tags = getTags()
    if (deps.view === 'bookings') {
      const [records, options, d, allTags] = await Promise.all([listReservationRecords({ data: deps }), getRecordOptions(), detail, tags])
      return { view: 'bookings' as const, records, options, detail: d, tags: allTags }
    }
    const [list, summary, d, allTags] = await Promise.all([listCustomers({ data: toFilters(deps) }), getCustomerSummary(), detail, tags])
    return { view: 'customers' as const, list, summary, detail: d, tags: allTags }
  },
  component: CustomersPage,
})

type Data = ReturnType<typeof Route.useLoaderData>

// A typed box also sends what was typed and undone: one criterion, unchanged. The same search, which keeps its page.
const sameSearch = <F extends { q: string }>(patch: Partial<F>, current: F) => {
  const [key, ...more] = Object.keys(patch) as (keyof F)[]
  return !more.length && patch[key] === (key === 'q' ? current.q.trim() : current[key])
}

function CustomersPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()
  // Customer form: without `editing` it creates, with `editing` it edits.
  const [form, setForm] = useState<{ editing?: CustomerRow } | null>(null)
  // Customer whose blacklist reason is being asked, and the message of a failed removal of the mark.
  const [blocking, setBlocking] = useState<CustomerRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [managingTags, setManagingTags] = useState(false)
  const { t, tr } = useT()
  const { detail, tags } = data
  const view: CustomersView = data.view === 'bookings' ? 'bookings' : 'customers'
  const reload = () => router.invalidate()
  const open = (id: number | undefined) => navigate({ search: (prev) => ({ ...prev, customer: id }) })
  // A nonexistent customer in the URL is ignored: the parameter is removed.
  useEffect(() => {
    if (search.customer && !detail) void navigate({ replace: true, search: (prev) => ({ ...prev, customer: undefined }) })
  }, [search.customer, detail, navigate])
  const toggleVip = async (c: CustomerRow) => {
    setNotice(null)
    try {
      const res = saveAnswer(await setCustomerVip({ data: { id: c.id, vip: !c.vip } }), 'customer')
      if (!res.ok) setNotice(tr(res.error))
    } catch {
      return setNotice(t('customers.blacklist.failed')) // no reload: with the server down it replaces the page, notice included, with the error page
    }
    await reload()
  }
  // Adding to the blacklist asks for the optional reason first; removing the mark goes straight to the server.
  const toggleBlocked = async (c: CustomerRow) => {
    setNotice(null)
    if (!c.blocked) return setBlocking(c)
    let answered = true
    try {
      const res = saveAnswer(await setCustomerBlocked({ data: { id: c.id, blocked: false } }), 'customer')
      if (!res.ok) setNotice(tr(res.error))
    } catch {
      answered = false
      setNotice(t('customers.blacklist.failed'))
    } finally {
      await reloadUnlessSilent(answered, reload)
    }
  }
  // The detail saves a customer's tags at once: the result is the message to show in the picker, or null.
  const setTags = async (c: CustomerRow, ids: number[]): Promise<string | null> => {
    let answered = true
    try {
      const res = saveAnswer(await setCustomerTags({ data: { id: c.id, tagIds: ids } }), 'tags')
      return res.ok ? null : tr(res.error)
    } catch {
      answered = false
      return t('customers.tags.failed')
    } finally {
      await reloadUnlessSilent(answered, reload)
    }
  }
  // Switching tabs starts with blank criteria.
  const goTab = (v: CustomersView) => navigate({ search: v === 'bookings' ? { view: 'bookings' as const } : {} })

  return (
    <div className="mx-auto max-w-[86rem] space-y-4 p-4">
      <CustomerTabs view={view} onChange={goTab} />
      {notice && (
        <p role="alert" data-testid="customers-notice" className="rounded-card bg-cancelada/10 px-4 py-3 text-sm text-cancelada">
          {notice}
        </p>
      )}
      <div role="tabpanel" id="customers-panel" aria-labelledby={`customers-tab-${view}`} className="space-y-4">
        {data.view === 'bookings' ? (
          <ReservationsView data={data} onOpen={open} />
        ) : (
          <CustomersView data={data} search={search} onCreate={() => setForm({})} onOpen={open} onEdit={(c) => setForm({ editing: c })} onVip={toggleVip} onBlock={toggleBlocked} onTags={() => setManagingTags(true)} />
        )}
      </div>
      {detail && !form && <CustomerDetail key={detail.customer.id} detail={detail} onClose={() => open(undefined)} onEdit={(c) => setForm({ editing: c })} onVip={toggleVip} onBlock={toggleBlocked} allTags={tags} onTags={setTags} onTagCreated={reload} />}
      {managingTags && <TagManager tags={tags} onClose={() => setManagingTags(false)} onChanged={reload} />}
      {blocking && <BlockDialog customer={blocking} onClose={() => setBlocking(null)} onDone={reload} />}
      {form && <CustomerForm editing={form.editing} allTags={tags} onClose={() => setForm(null)} onSaved={reload} onTagCreated={reload} />}
    </div>
  )
}

type CustomersProps = {
  data: Extract<Data, { view: 'customers' }>
  search: Search
  onCreate: () => void
  onOpen: (id: number | undefined) => void
  onEdit: (c: CustomerRow) => void
  onVip: (c: CustomerRow) => void
  onBlock: (c: CustomerRow) => void
  onTags: () => void
}

function CustomersView({ data, search, onCreate, onOpen, onEdit, onVip, onBlock, onTags }: CustomersProps) {
  const { t } = useT()
  const { list, summary } = data
  // A tag that no longer exists (deleted after the URL was saved) counts as no tag selected.
  const known = (id: number | undefined) => (id !== undefined && data.tags.some((tag: TagUsage) => tag.id === id) ? id : undefined)
  const navigate = useNavigate({ from: Route.fullPath })
  const filters = toFilters({ ...search, tag: known(search.tag) })

  // Any criteria change returns to the first page; default values are removed from the URL.
  const change = (patch: Partial<CustomerFilters>) =>
    navigate({
      replace: true,
      search: (prev) => {
        const current = toFilters(prev)
        if (sameSearch(patch, current)) return prev
        const next = { ...current, ...patch, page: patch.page ?? 1 }
        return {
          q: next.q.trim() || undefined,
          vip: next.vip === 'all' ? undefined : next.vip,
          blocked: next.blocked === 'all' ? undefined : next.blocked,
          tag: next.tag ?? undefined,
          email: next.email === 'all' ? undefined : next.email,
          birthday: next.birthday ? (true as const) : undefined,
          sort: next.sort === 'name' ? undefined : next.sort,
          page: next.page > 1 ? next.page : undefined,
          customer: prev.customer,
        }
      },
    })

  const box = useSearchText(useAskedText((s) => toFilters(customersSearchSchema.parse(s)).q), (q) => change({ q }))
  // Also cancels a text still waiting, from the filter bar or from "Sin resultados".
  const clear = () => {
    box.reset()
    void change({ ...DEFAULT_CUSTOMER_FILTERS, page: 1 })
  }

  return (
    <>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onTags} data-testid="tags-open" className="touch-target rounded-control bg-surface px-5 text-sm font-medium hover:bg-ink/5">
          {t('customers.tagManager.open')}
        </button>
        <button type="button" onClick={onCreate} data-testid="customer-create" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary">
          {t('customers.create')}
        </button>
      </div>
      <SummaryCards summary={summary} />
      <CustomerFilterBar box={box} filters={filters} tags={data.tags} onChange={change} onClear={clear} />

      {list.total === 0 ? (
        <div className="space-y-3 rounded-card bg-surface py-12 text-center text-sm text-muted" data-testid={hasCustomerFilters(filters) ? 'customers-no-results' : 'customers-empty'}>
          <p>{hasCustomerFilters(filters) ? t('customers.noResults') : t('customers.empty')}</p>
          {hasCustomerFilters(filters) ? (
            <button type="button" onClick={clear} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('customers.clearFilters')}
            </button>
          ) : (
            <button type="button" onClick={onCreate} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('customers.createPlain')}
            </button>
          )}
        </div>
      ) : (
        <>
          <CustomerTable items={list.items} onOpen={(c) => onOpen(c.id)} onEdit={onEdit} onVip={onVip} onBlock={onBlock} />
          <Pagination page={list.page} pages={list.pages} total={list.total} pageSize={list.pageSize} onPage={(p) => change({ page: p })} />
        </>
      )}
    </>
  )
}

function ReservationsView({ data, onOpen }: { data: Extract<Data, { view: 'bookings' }>; onOpen: (customerId: number) => void }) {
  const { t } = useT()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const filters = screenRecordFilters(search)
  const { records } = data
  // With nothing that filters (a pair that does not fit is ignored), an empty list is an empty restaurant, not "no results".
  const applied = hasRecordFilters(normalizeRecordFilters(filters))

  // Any criteria change returns to the first page; default values are removed from the URL.
  const change = (patch: Partial<RecordFilters>) =>
    navigate({
      replace: true,
      search: (prev) => {
        const current = screenRecordFilters(prev)
        if (sameSearch(patch, current)) return prev
        return { view: 'bookings' as const, ...recordSearch({ ...current, ...patch, page: patch.page ?? 1 }), customer: prev.customer }
      },
    })

  const asked = (s: unknown) => screenRecordFilters(customersSearchSchema.parse(s))
  const box = useSearchText(useAskedText((s) => asked(s).q), (q) => change({ q }))
  // What is not a number of people filters nothing: the box drops it, so it never shows a criterion that is not applied. A text such as
  // "2-4" arrives here as '', so the box is emptied for that too.
  const people = (side: 'min' | 'max', box: () => { reset: () => void }) => (text: string) => {
    const value = peopleNumber(text)
    if (value === null) box().reset()
    void change({ [side]: value })
  }
  const minBox: ReturnType<typeof useSearchText> = useSearchText(useAskedText((s) => String(asked(s).min ?? '')), people('min', () => minBox))
  const maxBox: ReturnType<typeof useSearchText> = useSearchText(useAskedText((s) => String(asked(s).max ?? '')), people('max', () => maxBox))
  // Also cancels what is still waiting, from the filter bar or from "Sin resultados".
  const clear = () => {
    box.reset()
    minBox.reset()
    maxBox.reset()
    void change({ ...DEFAULT_RECORD_FILTERS })
  }

  return (
    <>
      <RecordFilterBar box={box} minBox={minBox} maxBox={maxBox} filters={filters} options={data.options} onChange={change} onClear={clear} />
      {records.total === 0 ? (
        <div className="space-y-3 rounded-card bg-surface py-12 text-center text-sm text-muted" data-testid={applied ? 'records-no-results' : 'records-empty'}>
          <p>{applied ? t('customers.noResults') : t('records.empty')}</p>
          {applied && (
            <button type="button" onClick={clear} className="touch-target rounded-control bg-ink/5 px-4 font-medium text-ink">
              {t('customers.clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <>
          <RecordTable items={records.items} timezone={records.timezone} onOpen={onOpen} />
          <Pagination page={records.page} pages={records.pages} total={records.total} pageSize={records.pageSize} onPage={(p) => change({ page: p })} />
        </>
      )}
    </>
  )
}
