import { useEffect, useState } from 'react'
import { useT } from '../../i18n/react'
import { formatPct } from '../../lib/metrics'
import type { SurveysSearch } from '../../lib/route-search'
import type { Tile } from '../../lib/survey-metrics'
import { RANGE_MAX_DAYS, surveyPeriod } from '../../lib/surveys'
import type { SurveyMetrics } from '../../server/survey-metrics'
import { ExportLink, exportHref } from '../customers/export-link'
import { CommentAlerts, WordCloud } from './comment-panels'
import { control } from './control'
import { DailyChart, MonthlyChart, OriginBar, SatisfactionByOrigin, SatisfactionDonut } from './metric-charts'

// The "Métricas" tab of /surveys: filters, the six figures against the previous period, the charts and the download.

type Props = { data: SurveyMetrics; search: SurveysSearch; onChange: (patch: SurveysSearch) => void; onClear: () => void }

export function MetricsFilters({ data, search, onChange, onClear }: Props) {
  const { t } = useT()
  // The dates being typed: they reach the URL once both are valid.
  const [range, setRange] = useState({ from: search.from ?? '', to: search.to ?? '' })
  useEffect(() => setRange({ from: search.from ?? '', to: search.to ?? '' }), [search.from, search.to])
  const valid = (r: { from: string; to: string }) => surveyPeriod(r, data.today).range
  const applied = valid({ from: search.from ?? '', to: search.to ?? '' })
  function pick(side: 'from' | 'to', value: string) {
    const next = { ...range, [side]: value }
    setRange(next)
    if (valid(next)) onChange(next)
    else if (!next.from && !next.to) onChange({ from: undefined, to: undefined })
  }
  const active = !!(search.from || search.to || search.rating || search.comments || range.from || range.to)

  return (
    <div role="search" aria-label={t('surveys.metrics.filters')} className="flex flex-wrap items-end gap-2 rounded-card bg-surface p-3">
      {(['from', 'to'] as const).map((side) => (
        <label key={side} className="grid gap-1 text-xs text-muted">
          {t(`surveys.${side}`)}
          <input type="date" name={`metrics-${side}`} data-testid={`metrics-${side}`} value={range[side]} onChange={(e) => pick(side, e.target.value)} className={`${control} text-ink`} />
        </label>
      ))}
      <label className="grid gap-1 text-xs text-muted">
        {t('surveys.metrics.rating')}
        <select name="metrics-rating" data-testid="metrics-rating" value={search.rating ?? ''} onChange={(e) => onChange({ rating: Number(e.target.value) || undefined })} className={`${control} text-ink`}>
          <option value="">{t('surveys.metrics.rating.all')}</option>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">
        {t('surveys.metrics.comments')}
        <select name="metrics-comments" data-testid="metrics-comments" value={search.comments ?? ''} onChange={(e) => onChange({ comments: (e.target.value || undefined) as SurveysSearch['comments'] })} className={`${control} text-ink`}>
          <option value="">{t('surveys.metrics.comments.all')}</option>
          <option value="with">{t('surveys.metrics.comments.with')}</option>
          <option value="without">{t('surveys.metrics.comments.without')}</option>
        </select>
      </label>
      <ExportLink testId="surveys-export" href={exportHref('surveys', { from: applied ? search.from : undefined, to: applied ? search.to : undefined, rating: search.rating, comments: search.comments })} />
      {active && (
        <button
          type="button"
          onClick={() => {
            setRange({ from: '', to: '' })
            onClear()
          }}
          data-testid="metrics-clear"
          className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink"
        >
          {t('metrics.filter.clear')}
        </button>
      )}
      {(range.from || range.to) && !valid(range) && (
        <p role="alert" className="w-full text-sm text-cancelada">
          {t('surveys.rangeInvalid', { max: RANGE_MAX_DAYS })}
        </p>
      )}
    </div>
  )
}

export function MetricTiles({ tiles, period }: { tiles: Tile[]; period: SurveyMetrics['period'] }) {
  const { t } = useT()
  const against = period.range ? t('surveys.metrics.vsDays', { count: period.days }) : t('surveys.metrics.vsMonth')
  const label = (key: Tile['key']) => (key === 'ambience' || key === 'service' || key === 'food' ? t(`survey.rating.${key}`) : t(`surveys.metrics.tile.${key}`))
  const shown = (tile: Tile) => (tile.value === null ? 'N/A' : tile.key === 'answered' || tile.key === 'comments' ? String(tile.value) : tile.value.toFixed(1))
  // Rounded as written, so a change too small to show has no sign.
  const change = (value: number) => (Math.round(value * 10) / 10 > 0 ? `+${formatPct(value)}` : formatPct(value))
  return (
    <section aria-label={t('surveys.metrics.figures')} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((tile) => (
        <div key={tile.key} className="flex min-w-0 flex-col rounded-card bg-surface p-4" data-testid={`tile-${tile.key}`}>
          <p className="text-sm text-muted">{label(tile.key)}</p>
          <p className="mt-auto pt-1 text-3xl font-semibold tabular-nums" data-testid={`tile-${tile.key}-value`}>
            {shown(tile)}
          </p>
          <p className="text-xs text-muted" data-testid={`tile-${tile.key}-change`}>
            {tile.change === null ? (
              t('surveys.metrics.noChange')
            ) : (
              <>
                <strong className="tabular-nums text-ink">{change(tile.change)}</strong> {against}
              </>
            )}
          </p>
        </div>
      ))}
    </section>
  )
}

export function MetricsFigures({ data }: { data: SurveyMetrics }) {
  return (
    <>
      <MetricTiles tiles={data.tiles} period={data.period} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OriginBar origins={data.origins} />
        <DailyChart series={data.series} />
        <MonthlyChart months={data.months} year={data.year} />
        <SatisfactionDonut satisfaction={data.satisfaction} />
        <SatisfactionByOrigin satisfaction={data.satisfaction} />
        <WordCloud words={data.words} cut={data.wordsCut} />
        <div className="min-w-0 lg:col-span-2">
          <CommentAlerts split={data.split} positive={data.positive} negative={data.negative} />
        </div>
      </div>
    </>
  )
}
