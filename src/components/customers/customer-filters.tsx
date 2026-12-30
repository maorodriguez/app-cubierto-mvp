import { hasCustomerFilters, type BlockedFilter, type EmailFilter, type CustomerFilters, type Sort, type VipFilter } from '../../lib/customers'
import { ExportLink, exportHref } from './export-link'
import type { TagInfo } from '../../lib/tags'
import { IconSearch } from '../icons'
import type { useSearchText } from '../events/use-search-text'
import { useT } from '../../i18n/react'

// `box` lives in the screen: its "Sin resultados" panel clears it too.
type Props = { box: ReturnType<typeof useSearchText>; filters: CustomerFilters; tags: TagInfo[]; onChange: (patch: Partial<CustomerFilters>) => void; onClear: () => void }

const select = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

export function CustomerFilterBar({ box, filters, tags, onChange, onClear }: Props) {
  const { t } = useT()

  return (
    <div className="space-y-2 rounded-card bg-surface p-3" role="search" aria-label={t('customers.filters.label')}>
      <label className="flex items-center gap-2 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
        <IconSearch width={18} height={18} />
        <input name="customer-q"
          type="search"
          value={box.text}
          onChange={(e) => box.type(e.target.value)}
          placeholder={t('customers.filters.placeholder')}
          aria-label={t('customers.filters.search')}
          data-testid="customer-q"
          className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
        />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <select name="customer-vip" aria-label={t('customers.filters.vip')} data-testid="customer-vip" className={select} value={filters.vip} onChange={(e) => onChange({ vip: e.target.value as VipFilter })}>
          <option value="all">{t('common.all')}</option>
          <option value="vip">{t('customers.filters.vipOnly')}</option>
          <option value="no">{t('customers.filters.vipNo')}</option>
        </select>
        <select name="customer-blocked" aria-label={t('customers.filters.blocked')} data-testid="customer-blocked" className={select} value={filters.blocked} onChange={(e) => onChange({ blocked: e.target.value as BlockedFilter })}>
          <option value="all">{t('common.all')}</option>
          <option value="blocked">{t('customers.filters.blockedOnly')}</option>
          <option value="no">{t('customers.filters.blockedNo')}</option>
        </select>
        <select name="customer-tag" aria-label={t('customers.filters.tag')} data-testid="customer-tag" className={select} value={filters.tag ?? ''} onChange={(e) => onChange({ tag: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{t('customers.filters.tagAny')}</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
        <select name="customer-email" aria-label={t('customers.filters.email')} data-testid="customer-email" className={select} value={filters.email} onChange={(e) => onChange({ email: e.target.value as EmailFilter })}>
          <option value="all">{t('customers.filters.emailAny')}</option>
          <option value="with">{t('customers.filters.emailWith')}</option>
          <option value="without">{t('customers.filters.emailWithout')}</option>
        </select>
        <select name="customer-sort" aria-label={t('customers.filters.sort')} data-testid="customer-sort" className={select} value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as Sort })}>
          <option value="name">{t('customers.filters.sortName')}</option>
          <option value="bookings">{t('customers.filters.sortBookings')}</option>
          <option value="last">{t('customers.filters.sortLast')}</option>
        </select>
        <button
          type="button"
          aria-pressed={filters.birthday}
          data-testid="customer-birthday"
          onClick={() => onChange({ birthday: !filters.birthday })}
          className={`touch-target rounded-control px-3 text-sm font-medium ${filters.birthday ? 'bg-primary text-on-primary' : 'bg-background text-ink'}`}
        >
          {t('customers.filters.birthday')}
        </button>
      </div>
      <ExportLink
        testId="customers-export"
        href={exportHref('customers', {
          q: box.text.trim() || undefined,
          vip: filters.vip === 'all' ? undefined : filters.vip,
          blocked: filters.blocked === 'all' ? undefined : filters.blocked,
          tag: filters.tag ?? undefined,
          email: filters.email === 'all' ? undefined : filters.email,
          birthday: filters.birthday || undefined,
          sort: filters.sort === 'name' ? undefined : filters.sort,
        })}
      />
      {hasCustomerFilters(filters) && (
        <button type="button" onClick={onClear} data-testid="customer-clear" className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
          {t('customers.clearFilters')}
        </button>
      )}
    </div>
  )
}
