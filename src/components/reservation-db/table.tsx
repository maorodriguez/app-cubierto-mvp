import { formatBirthday } from '../../lib/customers'
import { BookingStatus } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import type { RecordRow } from '../../server/reservation-database'
import { VipBadge } from '../customers/vip-badge'
import { BlockedBadge } from '../customers/blocked-badge'

type Props = { items: RecordRow[]; timezone: string; onOpen: (customerId: number) => void }

const th = 'whitespace-nowrap py-2 pr-4 text-left font-medium'
const td = 'whitespace-nowrap py-3 pr-4 align-middle'
const dash = <span className="text-muted">—</span>
const STATUS_STYLE: Record<string, string> = {
  [BookingStatus.upcoming]: 'bg-secondary/15 text-secondary',
  [BookingStatus.seated]: 'bg-sentada/15 text-sentada',
  [BookingStatus.finished]: 'bg-libre text-muted',
  [BookingStatus.cancelled]: 'bg-cancelada/15 text-cancelada',
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

// The name stays pinned on the left: on mobile the table scrolls inside its container, not the page.
export function RecordTable({ items, timezone, onOpen }: Props) {
  const { t, locale, fmt, origin, status } = useT()
  const sticky = 'sticky left-0 z-[1] bg-surface'
  return (
    <div className="overflow-x-auto rounded-card bg-surface p-3">
      <table className="w-full min-w-[1280px] text-sm" data-testid="record-table">
        <thead className="text-muted">
          <tr>
            <th className={`${th} ${sticky}`}>{t('customers.col.name')}</th>
            <th className={th}>{t('records.col.date')}</th>
            <th className={th}>{t('records.col.time')}</th>
            <th className={`${th} text-right`}>{t('records.col.pax')}</th>
            <th className={th}>{t('records.col.table')}</th>
            <th className={th}>{t('records.col.zone')}</th>
            <th className={th}>{t('records.col.status')}</th>
            <th className={th}>{t('records.col.origin')}</th>
            <th className={th}>{t('customers.col.phone')}</th>
            <th className={th}>{t('customers.col.email')}</th>
            <th className={th}>{t('customers.col.birthday')}</th>
            <th className={th}>{t('records.col.created')}</th>
            <th className={th}>{t('records.col.createdBy')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} data-testid={`record-${r.id}`} className="border-t border-line">
              <td className={`${td} ${sticky}`}>
                <button type="button" onClick={() => onOpen(r.customer.id)} className="touch-target text-left font-medium hover:underline" data-testid={`record-open-${r.id}`}>
                  {r.customer.name}
                </button>
                {r.customer.vip && (
                  <span className="ml-2">
                    <VipBadge id={`r${r.id}`} />
                  </span>
                )}
                {r.customer.blocked && (
                  <span className="ml-2">
                    <BlockedBadge id={`r${r.id}`} />
                  </span>
                )}
              </td>
              <td className={`${td} tabular-nums`}>{fmt.date(r.date)}</td>
              <td className={`${td} tabular-nums`}>{r.time}</td>
              <td className={`${td} text-right tabular-nums`}>{r.pax}</td>
              <td className={td}>{r.tableId}</td>
              <td className={td}>{r.zoneName}</td>
              <td className={td}>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[r.status]}`} data-testid={`record-status-${r.id}`}>
                  {status(r.status)}
                </span>
              </td>
              <td className={td}>{r.origin ? cap(origin(r.origin)) : dash}</td>
              <td className={`${td} tabular-nums`}>
                {r.customer.countryCode} {r.customer.phone}
              </td>
              <td className={td}>{r.customer.email ?? dash}</td>
              <td className={`${td} tabular-nums`}>{formatBirthday(r.customer.birthday, locale) || dash}</td>
              <td className={`${td} tabular-nums`}>{fmt.dateTime(r.createdAt, timezone)}</td>
              <td className={td}>{r.createdBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
