import { formatBirthday } from '../../lib/customers'
import type { CustomerRow } from '../../server/customers'
import { IconEvents } from '../icons'
import { VipBadge } from './vip-badge'
import { BlockedBadge } from './blocked-badge'
import { TagChips } from './tag-chips'
import { useT } from '../../i18n/react'

type Props = { items: CustomerRow[]; onOpen: (c: CustomerRow) => void; onEdit: (c: CustomerRow) => void; onVip: (c: CustomerRow) => void; onBlock: (c: CustomerRow) => void }

const th = 'py-2 pr-4 text-left font-medium'
const td = 'py-3 pr-4 align-middle'

export function CustomerTable({ items, onOpen, onEdit, onVip, onBlock }: Props) {
  const { t, locale, fmt } = useT()
  const day = (d: string | null) => (d ? fmt.date(d) : '—')
  return (
    <div className="overflow-x-auto rounded-card bg-surface p-3">
      <table className="w-full min-w-[960px] text-sm" data-testid="customer-table">
        <thead className="text-muted">
          <tr>
            <th className={th}>{t('customers.col.name')}</th>
            <th className={th}>{t('customers.col.phone')}</th>
            <th className={th}>{t('customers.col.email')}</th>
            <th className={`${th} text-right`}>{t('customers.col.bookings')}</th>
            <th className={`${th} text-right`}>{t('customers.col.arrived')}</th>
            <th className={th}>{t('customers.col.last')}</th>
            <th className={th}>{t('customers.col.next')}</th>
            <th className={th}>{t('customers.col.birthday')}</th>
            <th className={th}>{t('customers.col.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id} data-testid={`customer-${c.id}`} data-vip={c.vip} data-blocked={c.blocked} className="border-t border-line">
              <td className={td}>
                <button type="button" onClick={() => onOpen(c)} className="touch-target text-left font-medium hover:underline" data-testid={`open-${c.id}`}>
                  {c.name}
                </button>
                {c.vip && (
                  <span className="ml-2">
                    <VipBadge id={c.id} />
                  </span>
                )}
                {c.blocked && (
                  <span className="ml-2">
                    <BlockedBadge id={c.id} />
                  </span>
                )}
                {c.tags.length > 0 && (
                  <div className="mt-1">
                    <TagChips tags={c.tags} testId={`tags-${c.id}`} />
                  </div>
                )}
              </td>
              <td className={`${td} whitespace-nowrap tabular-nums`}>
                {c.countryCode} {c.phone}
              </td>
              <td className={`${td} min-w-[12rem] break-words`}>{c.email ?? <span className="text-muted">—</span>}</td>
              <td className={`${td} text-right tabular-nums`}>{c.bookings}</td>
              <td className={`${td} text-right tabular-nums`}>{c.arrived}</td>
              <td className={`${td} whitespace-nowrap tabular-nums`}>{day(c.last)}</td>
              <td className={`${td} whitespace-nowrap tabular-nums`}>{day(c.next)}</td>
              <td className={`${td} whitespace-nowrap tabular-nums`}>{formatBirthday(c.birthday, locale) || '—'}</td>
              <td className={`${td} whitespace-nowrap`}>
                <button
                  type="button"
                  aria-pressed={c.vip}
                  aria-label={c.vip ? t('customers.vip.removeFor', { name: c.name }) : t('customers.vip.addFor', { name: c.name })}
                  data-testid={`vip-toggle-${c.id}`}
                  onClick={() => onVip(c)}
                  className={`touch-target inline-grid place-items-center rounded-control hover:bg-ink/5 ${c.vip ? 'text-alerta' : 'text-muted'}`}
                >
                  <IconEvents fill={c.vip ? 'currentColor' : 'none'} />
                </button>
                <button
                  type="button"
                  aria-pressed={c.blocked}
                  aria-label={c.blocked ? t('customers.blacklist.removeFor', { name: c.name }) : t('customers.blacklist.addFor', { name: c.name })}
                  data-testid={`block-toggle-${c.id}`}
                  onClick={() => onBlock(c)}
                  className={`touch-target rounded-control px-3 text-sm font-medium hover:bg-ink/5 ${c.blocked ? 'bg-cancelada/15 text-cancelada' : 'text-muted'}`}
                >
                  {t('customers.blacklist.rowAction')}
                </button>
                <button type="button" onClick={() => onEdit(c)} data-testid={`edit-${c.id}`} className="touch-target rounded-control px-3 text-sm font-medium hover:bg-ink/5">
                  {t('common.edit')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
