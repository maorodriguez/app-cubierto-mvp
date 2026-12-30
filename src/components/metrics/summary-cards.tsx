import { useT } from '../../i18n/react'
import type { TextKey } from '../../i18n/core'
import { formatPct, type Pair, type Segment, type Summary } from '../../lib/metrics'

type Card = { id: string; labelKey: TextKey; main: number; people: number; extra?: string }

const card = (id: string, labelKey: TextKey, p: Pair, extra?: string): Card => ({ id, labelKey, main: p.bookings, people: p.people, extra })

function cards(s: Summary, segment: Segment): Card[] {
  if (segment === 'general')
    return [
      card('bookings', 'metrics.card.effective.bookings', s.reservation.effective, formatPct(s.share.reservation)),
      card('walkin', 'metrics.type.walkIn', s.walkIn.effective, formatPct(s.share.walkIn)),
    ]
  const t = segment === 'bookings' ? s.reservation : s.walkIn
  const noun = segment === 'bookings' ? 'bookings' : 'walkin'
  return [card('total', `metrics.card.total.${noun}`, t.total), card('effective', `metrics.card.effective.${noun}`, t.effective)]
}

// The cards don't depend on the chosen unit or status: always reservations and people for the period.
export function MetricSummaryCards({ summary, segment }: { summary: Summary; segment: Segment }) {
  const { t } = useT()
  return (
    <section aria-label={t('metrics.summary.aria')} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {cards(summary, segment).map((c) => (
        <div key={c.id} className="rounded-card bg-surface p-4" data-testid={`metric-card-${c.id}`}>
          <p className="text-sm text-muted">{t(c.labelKey)}</p>
          <p className="mt-1 flex items-baseline justify-between gap-x-4 tabular-nums">
            <span className="text-3xl font-semibold leading-none" data-testid={`metric-card-${c.id}-bookings`}>
              {c.main}
            </span>
            {c.extra && (
              <span className="text-lg font-semibold" data-testid={`metric-card-${c.id}-pct`}>
                {c.extra}
              </span>
            )}
          </p>
          <p className="mt-1 text-sm text-muted tabular-nums" data-testid={`metric-card-${c.id}-people`}>
            {t('people.count', { count: c.people })}
          </p>
        </div>
      ))}
    </section>
  )
}
