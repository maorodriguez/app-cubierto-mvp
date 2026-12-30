import { useT } from '../../i18n/react'
import { formatPct, type OriginRow, type Unit } from '../../lib/metrics'
import { Origin, nameOf } from '../../lib/stored-values'

// Only in Reservations: walk-ins have no origin. It already arrives sorted by the chosen unit and with all six origins.
export function OriginTable({ rows, unit }: { rows: OriginRow[]; unit: Unit }) {
  const { t, origin } = useT()
  return (
    <section aria-label={t('metrics.origin.aria')} className="rounded-card bg-surface p-4" data-testid="origin-table">
      <h2 className="mb-2 text-base font-semibold">{t('metrics.origin.title')}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-2 pr-2 font-medium">
                {t('metrics.origin.colOrigin')}
              </th>
              <th scope="col" className={`px-2 py-2 text-right font-medium ${unit === 'bookings' ? 'text-ink' : ''}`}>
                {t('metrics.origin.colBookings')}
              </th>
              <th scope="col" className={`px-2 py-2 text-right font-medium ${unit === 'people' ? 'text-ink' : ''}`}>
                {t('metrics.origin.colPeople')}
              </th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">
                %
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.origin} className="border-t border-line" data-testid={`origin-row-${r.origin}`}>
                <th scope="row" className="py-2 pr-2 text-left font-normal first-letter:uppercase">
                  {origin(r.origin)}
                </th>
                <td className="px-2 py-2 text-right" data-testid={`origin-${nameOf(Origin, r.origin)}-bookings`}>
                  {r.bookings}
                </td>
                <td className="px-2 py-2 text-right" data-testid={`origin-${nameOf(Origin, r.origin)}-people`}>
                  {r.people}
                </td>
                <td className="py-2 pl-2 text-right text-muted" data-testid={`origin-${nameOf(Origin, r.origin)}-pct`}>
                  {formatPct(r.pct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
