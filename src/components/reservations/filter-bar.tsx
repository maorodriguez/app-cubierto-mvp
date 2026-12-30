import { DEFAULT_FILTERS, isFiltering, type StatusFilter, type Filters, type TypeFilter } from '../../lib/booking-filters'
import { useT } from '../../i18n/react'
import { IconSearch } from '../icons'

type Props = {
  filters: Filters
  onChange: (f: Filters) => void
  zones: string[]
  // Status only makes sense in the List; the Map panel already filters by status with its tabs.
  showStatus?: boolean
  // In the narrow panel the selectors go one per row.
  stacked?: boolean
}

const select = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

export function FilterBar({ filters, onChange, zones, showStatus = false, stacked = false }: Props) {
  const { t } = useT()
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch })
  return (
    <div className="space-y-2" role="search" aria-label={t('reservations.filter.aria')}>
      <label className="flex items-center gap-2 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
        <IconSearch width={18} height={18} />
        <input name="filter-q"
          type="search"
          value={filters.q}
          onChange={(e) => set({ q: e.target.value })}
          placeholder={t('reservations.filter.placeholder')}
          aria-label={t('reservations.filter.searchAria')}
          data-testid="filter-q"
          className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
        />
      </label>
      <div className={stacked ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2 sm:grid-cols-3'}>
        <select name="filter-type" aria-label={t('reservations.filter.type')} data-testid="filter-type" className={select} value={filters.type} onChange={(e) => set({ type: e.target.value as TypeFilter })}>
          <option value="all">{t('reservations.filter.allTypes')}</option>
          <option value="reservations">{t('reservations.filter.bookings')}</option>
          <option value="walkIns">{t('reservations.filter.walkIns')}</option>
        </select>
        <select name="filter-zone"
          aria-label={t('reservations.zone')}
          data-testid="filter-zone"
          className={select}
          value={filters.zone ?? ''}
          onChange={(e) => set({ zone: e.target.value || null })}
        >
          <option value="">{t('reservations.filter.allZones')}</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {showStatus && (
          <select name="filter-status" aria-label={t('reservations.filter.status')} data-testid="filter-status" className={select} value={filters.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
            <option value="all">{t('reservations.filter.allStatuses')}</option>
            <option value="upcoming">{t('reservations.statusPlural.upcoming')}</option>
            <option value="seated">{t('reservations.statusPlural.seated')}</option>
            <option value="finished">{t('reservations.statusPlural.finished')}</option>
            <option value="cancelled">{t('reservations.statusPlural.cancelled')}</option>
          </select>
        )}
      </div>
      {isFiltering(filters) && (
        <button type="button" onClick={() => onChange(DEFAULT_FILTERS)} data-testid="filter-clear" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
          {t('reservations.clearFilters')}
        </button>
      )}
    </div>
  )
}
