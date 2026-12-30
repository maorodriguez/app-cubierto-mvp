import { useT } from '../../i18n/react'
import { WORD_COMMENTS_MAX } from '../../lib/survey-metrics'
import type { RecentComment, SurveyMetrics } from '../../server/survey-metrics'
import { ChartCard } from '../metrics/chart-parts'

// The words the comments repeat and the comments by the rating given with them. Comments are the diner's text: shown as text only.

const SIZES = ['text-sm', 'text-base', 'text-xl', 'text-3xl']

export function WordCloud({ words, cut }: { words: SurveyMetrics['words']; cut: boolean }) {
  const { t } = useT()
  const most = words[0]?.count ?? 0
  const least = words.at(-1)?.count ?? 0
  // Shown alphabetically, so the big ones are spread out; the size and the written count say how often.
  const listed = [...words].sort((a, b) => a.word.localeCompare(b.word, 'es'))
  return (
    <ChartCard id="survey-words" title={t('surveys.metrics.words')} empty={words.length === 0} emptyText={t('surveys.metrics.wordsEmpty')}>
      <ul className="flex flex-wrap items-baseline justify-center gap-x-4 gap-y-2">
        {listed.map((w) => (
          <li key={w.word} className="min-w-0 break-words">
            <span className={`font-semibold ${SIZES[most === least ? 1 : Math.round(((w.count - least) / (most - least)) * (SIZES.length - 1))]}`}>{w.word}</span>
            <span aria-hidden className="ml-1 text-xs tabular-nums text-muted">
              {w.count}
            </span>
            <span className="sr-only">, {t('surveys.metrics.wordCount', { count: w.count })}</span>
          </li>
        ))}
      </ul>
      {cut && <p className="mt-3 text-xs text-muted">{t('surveys.metrics.wordsCut', { n: WORD_COMMENTS_MAX })}</p>}
    </ChartCard>
  )
}

function Recent({ title, items, testId }: { title: string; items: RecentComment[]; testId: string }) {
  const { t, fmt } = useT()
  return (
    <div className="min-w-0 space-y-2" data-testid={testId}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{t('surveys.metrics.none')}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-control bg-background p-3 text-sm">
              <p className="flex flex-wrap justify-between gap-x-3 text-xs text-muted">
                <span>{fmt.date(c.day)}</span>
                <span>{t('surveys.metrics.stars', { n: c.stars })}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words">{c.comment}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function CommentAlerts({ split, positive, negative }: Pick<SurveyMetrics, 'split' | 'positive' | 'negative'>) {
  const { t } = useT()
  return (
    <ChartCard id="survey-alerts" title={t('surveys.metrics.alerts')} empty={split.positive + split.neutral + split.negative === 0}>
      <dl className="grid grid-cols-3 gap-2 text-center">
        {(['positive', 'neutral', 'negative'] as const).map((key) => (
          <div key={key} className="rounded-control bg-background p-2">
            <dt className="text-xs text-muted">{t(`surveys.metrics.${key}`)}</dt>
            <dd className="text-2xl font-semibold tabular-nums" data-testid={`split-${key}`}>
              {split[key]}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted">{t('surveys.metrics.alertsRule')}</p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <Recent title={t('surveys.metrics.recentPositive')} items={positive} testId="recent-positive" />
        <Recent title={t('surveys.metrics.recentNegative')} items={negative} testId="recent-negative" />
      </div>
    </ChartCard>
  )
}
