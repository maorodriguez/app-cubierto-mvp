import type { Summary } from '../../server/survey-list'
import { RATINGS, formatRating } from '../../lib/surveys'
import { useT } from '../../i18n/react'

// A ring with the average of the four aspects, the four figures and, expanded, the three totals.
export function SummaryCard({ title, summary, testId }: { title: string; summary: Summary; testId: string }) {
  const { t } = useT()
  const share = ((summary.overall ?? 0) / 5) * 100
  return (
    <section aria-label={title} data-testid={testId} className="space-y-3 rounded-card bg-surface p-4">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="flex flex-wrap items-center gap-4">
        <div className="relative grid size-24 shrink-0 place-items-center">
          <svg viewBox="0 0 36 36" aria-hidden="true" className="absolute inset-0 -rotate-90">
            <circle cx="18" cy="18" r="16" fill="none" strokeWidth="3" className="stroke-libre" />
            {share > 0 && <circle cx="18" cy="18" r="16" fill="none" strokeWidth="3" pathLength="100" strokeDasharray={`${share} 100`} className="stroke-primary" />}
          </svg>
          <span className="text-2xl font-semibold tabular-nums" data-testid={`${testId}-overall`}>
            {formatRating(summary.overall)}
          </span>
        </div>
        <dl className="min-w-40 flex-1 space-y-1 text-sm">
          {RATINGS.map((key) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted">{t(`survey.rating.${key}`)}</dt>
              <dd className="tabular-nums" data-testid={`${testId}-${key}`}>{formatRating(summary[key])}</dd>
            </div>
          ))}
        </dl>
      </div>
      <details>
        <summary className="touch-target flex cursor-pointer items-center text-sm font-medium text-primary">{t('surveys.totals')}</summary>
        <dl className="space-y-1 text-sm">
          {(['ratings', 'comments', 'customers'] as const).map((key) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted">{t(`surveys.totals.${key}`)}</dt>
              <dd className="tabular-nums" data-testid={`${testId}-${key}`}>{summary[key]}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  )
}
