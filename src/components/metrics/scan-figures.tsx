import { useT } from '../../i18n/react'
import { hourText, type ScanPoint, type ScanSummary } from '../../lib/metrics'
import { AreaBody } from './area-chart'
import { BarsBody } from './weekday-chart'

// One color for scans, neither the one of bookings nor of walk-ins; no legend, there is one series.
const COLOR = 'var(--series-3)'

// The figures of the "Métricas QR" tab: two cards and three charts.
export function ScanFigures({ data }: { data: ScanSummary }) {
  const { t, tr } = useT()
  const series = [{ key: 'scans', name: t('metrics.scans.name'), color: COLOR, value: (p: ScanPoint) => p.count, edge: true }]
  const text = (points: ScanPoint[]) => points.map((p) => ({ ...p, label: typeof p.label === 'string' ? p.label : tr(p.label) }))
  const hit = (label: string, count: number) => t('metrics.scans.hit', { label, value: t('metrics.scans.count', { count }) })
  const per = t(data.granularity === 'month' ? 'metrics.per.month' : 'metrics.per.day')
  const caption = t('metrics.scans.caption', { per })
  const cards = [
    { id: 'total', label: t('metrics.scans.total'), value: data.total },
    { id: 'peak', label: t('metrics.scans.peak'), value: data.peakHour === null ? t('metrics.scans.none') : hourText(data.peakHour) },
  ]

  return (
    <>
      <section aria-label={t('metrics.summary.aria')} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.id} className="rounded-card bg-surface p-4">
            <p className="text-sm text-muted">{c.label}</p>
            <p className="mt-1 text-3xl font-semibold leading-none tabular-nums" data-testid={`scan-card-${c.id}`}>
              {c.value}
            </p>
          </div>
        ))}
      </section>
      <AreaBody
        id="evolution"
        title={t('metrics.area.title')}
        points={text(data.evolution)}
        series={series}
        texts={{
          caption,
          colHead: t(data.granularity === 'month' ? 'metrics.area.colMonth' : 'metrics.area.colDay'),
          aria: (summary) => t('metrics.chart.aria', { caption, summary }),
          summary: (total, label, value) => t('metrics.scans.summary', { total, per, label, value }),
          hit: (p) => hit(p.label as string, p.count),
        }}
      />
      <BarsBody
        id="weekday"
        title={t('metrics.weekdayChart.title')}
        points={text(data.weekdays) as (ScanPoint & { label: string })[]}
        series={series}
        texts={{
          caption: t('metrics.scans.weekdayCaption'),
          colHead: t('metrics.weekdayChart.colDay'),
          aria: (summary) => t('metrics.scans.weekdayAria', { summary }),
          summary: (total, label, value) => t('metrics.scans.weekdaySummary', { total, label, value }),
          hit: (p) => hit(p.label, p.count),
        }}
      />
      <BarsBody
        id="hour"
        title={t('metrics.scans.hourTitle')}
        points={data.hours.map((p, h) => ({ ...p, label: String(h), name: hourText(h) }))}
        series={series}
        thinLabels
        texts={{
          caption: t('metrics.scans.hourCaption'),
          colHead: t('metrics.scans.hour'),
          aria: (summary) => t('metrics.scans.hourAria', { summary }),
          summary: (total, label, value) => t('metrics.scans.hourSummary', { total, label, value }),
          hit: (p) => hit(p.name, p.count),
        }}
      />
    </>
  )
}
