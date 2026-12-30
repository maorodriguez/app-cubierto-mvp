import { ORIGINS } from '../../lib/reservations'
import { Origin, nameOf } from '../../lib/stored-values'
import { RECORD_STATUSES, hasRecordFilters, peopleNumber, recordSearch, type RecordFilters } from '../../lib/reservation-database'
import type { RecordOptions } from '../../server/reservation-database'
import { ExportLink, exportHref } from '../customers/export-link'
import { IconSearch } from '../icons'
import type { useSearchText } from '../events/use-search-text'
import { useT } from '../../i18n/react'

// The boxes live in the screen: its "Sin resultados" panel clears them too.
type Box = ReturnType<typeof useSearchText>
type Props = { box: Box; minBox: Box; maxBox: Box; filters: RecordFilters; options: RecordOptions; onChange: (patch: Partial<RecordFilters>) => void; onClear: () => void }

const field = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

// A "-" or "2." may be a number half typed, and emptying the box would make the rest another one ("-3" would filter by 3): it waits longer.
const HALF_TYPED_MS = 1000

function NumberField({ label, testId, box }: { label: string; testId: string; box: Box }) {
  return (
    <label className="grid gap-1 text-xs text-muted">
      {label}
      {/* `onInput`: React's `onChange` skips a key that leaves the box reading as empty, such as the "-" of an empty one. */}
      <input ref={box.input} name={testId} type="number" inputMode="numeric" min={1} step={1} aria-label={label} data-testid={testId} className={field} value={box.text} onInput={(e) => box.type(e.currentTarget.value, e.currentTarget.validity.badInput ? HALF_TYPED_MS : undefined)} />
    </label>
  )
}

export function RecordFilterBar({ box, minBox, maxBox, filters, options, onChange, onClear }: Props) {
  const { t, origin } = useT()
  const tables = options.tables.filter((tb) => filters.zone === null || tb.zoneId === filters.zone)
  const select = (label: string, testId: string, value: string, onPick: (v: string) => void, items: { value: string; label: string }[], all: string) => (
    <label className="grid gap-1 text-xs text-muted">
      {label}
      <select name={testId} aria-label={label} data-testid={testId} className={field} value={value} onChange={(e) => onPick(e.target.value)}>
        <option value="">{all}</option>
        {items.map((i) => (
          <option key={i.value} value={i.value}>
            {i.label}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <div className="space-y-3 rounded-card bg-surface p-3" role="search" aria-label={t('records.filters.label')}>
      <label className="flex items-center gap-2 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
        <IconSearch width={18} height={18} />
        <input name="record-q"
          type="search"
          value={box.text}
          onChange={(e) => box.type(e.target.value)}
          placeholder={t('customers.filters.placeholder')}
          aria-label={t('records.filters.search')}
          data-testid="record-q"
          className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
        />
      </label>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <label className="grid gap-1 text-xs text-muted">
          {t('records.filters.from')}
          <input name="record-from" type="date" aria-label={t('records.filters.from')} data-testid="record-from" className={field} value={filters.from} onChange={(e) => onChange({ from: e.target.value })} />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          {t('records.filters.to')}
          <input name="record-to" type="date" aria-label={t('records.filters.to')} data-testid="record-to" className={field} value={filters.to} onChange={(e) => onChange({ to: e.target.value })} />
        </label>
        {select(t('records.filters.status'), 'record-status', filters.status === 'all' ? '' : filters.status, (v) => onChange({ status: (v || 'all') as RecordFilters['status'] }), RECORD_STATUSES.map((s) => ({ value: s.value, label: t(s.key) })), t('common.all'))}
        {select(t('records.filters.origin'), 'record-origin', filters.origin === 'all' ? '' : filters.origin, (v) => onChange({ origin: (v || 'all') as RecordFilters['origin'] }), ORIGINS.map((o) => ({ value: nameOf(Origin, o.value) as string, label: cap(origin(o.value)) })), t('common.all'))}
        {select(t('records.filters.zone'), 'record-zone', filters.zone === null ? '' : String(filters.zone), (v) => onChange({ zone: v ? Number(v) : null, table: '' }), options.zones.map((z) => ({ value: String(z.id), label: z.name })), t('records.filters.allFem'))}
        {select(t('records.filters.table'), 'record-table-filter', filters.table, (v) => onChange({ table: v }), tables.map((tb) => ({ value: tb.id, label: tb.id })), t('records.filters.allFem'))}
        <NumberField label={t('records.filters.min')} testId="record-min" box={minBox} />
        <NumberField label={t('records.filters.max')} testId="record-max" box={maxBox} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={filters.birthday}
          data-testid="record-birthday"
          onClick={() => onChange({ birthday: !filters.birthday })}
          className={`touch-target rounded-control px-3 text-sm font-medium ${filters.birthday ? 'bg-primary text-on-primary' : 'bg-background text-ink'}`}
        >
          {t('customers.filters.birthday')}
        </button>
        <ExportLink testId="records-export" href={exportHref('reservations', recordSearch({ ...filters, q: box.text.trim(), min: peopleNumber(minBox.text), max: peopleNumber(maxBox.text), page: 1 }))} />
        {hasRecordFilters(filters) && (
          <button type="button" onClick={onClear} data-testid="record-clear" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
            {t('customers.clearFilters')}
          </button>
        )}
      </div>
    </div>
  )
}
