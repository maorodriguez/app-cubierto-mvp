import type { ReactNode } from 'react'
import { useT } from '../../i18n/react'
import { formatPct } from '../../lib/metrics'
import { SURVEY_ORIGINS, type SurveyOrigin } from '../../lib/survey-metrics'
import { formatRating } from '../../lib/surveys'
import type { SurveyMetrics } from '../../server/survey-metrics'
import { ChartCard, SrTable, useHitFocus, useWidth } from '../metrics/chart-parts'

// The five charts of the "Métricas" tab. Their legends are their own, and QR is also striped: never color alone.

const ORIGIN_FILL: Record<SurveyOrigin, string> = {
  booking: 'var(--series-1)',
  qr: 'repeating-linear-gradient(45deg, var(--series-2) 0 4px, var(--stripe-qr) 4px 6px)',
}
const STAR_COLOR: Record<number, string> = { 5: 'var(--series-1)', 4: 'var(--series-2)', 3: 'var(--series-3)', 2: 'var(--series-4)', 1: 'var(--series-5)' }

const Swatch = ({ origin }: { origin: SurveyOrigin }) => <span aria-hidden className="inline-block size-3 shrink-0" style={{ background: ORIGIN_FILL[origin] }} />

export function OriginBar({ origins }: { origins: SurveyMetrics['origins'] }) {
  const { t } = useT()
  const total = origins.booking + origins.qr
  const rows = SURVEY_ORIGINS.map((o) => ({ origin: o, label: t(`surveys.origin.${o}`), count: origins[o], share: formatPct(total ? (origins[o] / total) * 100 : 0) }))
  const title = t('surveys.metrics.origins')
  return (
    <ChartCard id="survey-origins" title={title} empty={total === 0}>
      <p className="sr-only">{t('surveys.metrics.originsSummary', { booking: origins.booking, qr: origins.qr })}</p>
      <div aria-hidden className="flex h-8 gap-0.5 overflow-hidden rounded-control">
        {rows.map((r) => r.count > 0 && <span key={r.origin} style={{ background: ORIGIN_FILL[r.origin], flexGrow: r.count }} />)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {rows.map((r) => (
          <li key={r.origin} className="flex items-center gap-2" data-testid={`origin-${r.origin}`}>
            <Swatch origin={r.origin} />
            <span>{r.label}</span>
            <strong className="tabular-nums">{r.count}</strong>
            <span className="tabular-nums text-muted">{r.share}</span>
          </li>
        ))}
      </ul>
      <SrTable caption={title} head={[t('surveys.metrics.colOrigin'), t('surveys.metrics.colAnswers'), t('surveys.metrics.colShare')]} rows={rows.map((r) => [r.label, r.count, r.share])} />
    </ChartCard>
  )
}

const H = 220
const M = { top: 10, right: 10, bottom: 24, left: 28 }
const TICKS = [0, 1, 2, 3, 4, 5]

type Point = { key: string; tick: string; label: string; values: (number | null)[] }
type Serie = { key: string; label: string; color: string }

// Ratings from 0 to 5 over time: grouped bars or a line. No answers is a gap. Each point is reachable with the arrow keys.
function RatingChart({ id, title, column, type, points, series, children }: { id: string; title: string; column: string; type: 'bar' | 'line'; points: Point[]; series: Serie[]; children?: ReactNode }) {
  const { t } = useT()
  const { ref, width } = useWidth()
  const { active, setActive, hitProps } = useHitFocus(points.length)

  const n = points.length
  const innerW = Math.max(1, width - M.left - M.right)
  const innerH = H - M.top - M.bottom
  const group = innerW / n
  const x = (i: number) => M.left + group * (i + 0.5)
  const y = (v: number) => M.top + innerH - (v / 5) * innerH
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(innerW / 28))))
  const barW = Math.max(1, Math.min(20, (group * 0.8) / series.length))
  const said = (v: number | null) => (v === null ? t('surveys.metrics.noValue') : formatRating(v))
  const valuesOf = (p: Point) => series.map((s, i) => `${s.label}: ${said(p.values[i])}`).join(', ')

  const filled = points.filter((p) => p.values.some((v) => v !== null))
  const top = (p: Point) => Math.max(...p.values.map((v) => v ?? 0))
  const best = filled.reduce((b, p) => (top(p) > top(b) ? p : b), filled[0])
  const summary = best ? t('surveys.metrics.chartSummary', { count: filled.length, value: formatRating(top(best)), label: best.label }) : ''

  // A line only joins neighbours that both have a value.
  const path = points.map((p, i) => (p.values[0] === null ? '' : `${i && points[i - 1].values[0] !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.values[0]).toFixed(1)}`)).join('')
  const current = active === null ? undefined : points[active]

  return (
    <ChartCard id={id} title={title} empty={filled.length === 0}>
      <p className="sr-only">{summary}</p>
      <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={H} role="group" aria-label={title} className="block overflow-visible">
          <defs>
            <pattern id={`${id}-stripes`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--series-2)" />
              <rect width="2" height="6" fill="var(--stripe-qr)" />
            </pattern>
          </defs>
          {TICKS.map((v) => (
            <g key={v}>
              <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
              <text x={M.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize={12} fill="var(--color-muted)">
                {v}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % step === 0 ? (
              <text key={p.key} x={x(i)} y={H - 6} textAnchor="middle" fontSize={12} fill="var(--color-muted)">
                {p.tick}
              </text>
            ) : null,
          )}
          {type === 'bar' ? (
            points.map((p, i) =>
              series.map((s, si) => {
                const v = p.values[si]
                return v === null ? null : <rect key={`${p.key}-${s.key}`} x={x(i) - (barW * series.length) / 2 + barW * si} y={y(v)} width={Math.max(1, barW - 1)} height={y(0) - y(v)} fill={s.color} />
              }),
            )
          ) : (
            <>
              <path d={path} fill="none" stroke={series[0].color} strokeWidth={2} />
              {points.map((p, i) => (p.values[0] === null ? null : <rect key={p.key} x={x(i) - 4} y={y(p.values[0]) - 4} width={8} height={8} fill={series[0].color} />))}
            </>
          )}
          {points.map((p, i) => (
            <rect
              key={p.key}
              {...hitProps(i)}
              x={x(i) - group / 2}
              y={M.top}
              width={group}
              height={innerH}
              role="img"
              aria-label={`${p.label}. ${valuesOf(p)}`}
              data-testid={`${id}-hit-${i}`}
            />
          ))}
        </svg>
        <div role="status" className="pointer-events-none absolute top-0 z-10 -translate-x-1/2" style={{ left: current ? Math.min(Math.max(x(active!), 80), width - 80) : 0 }}>
          {current && (
            <div className="rounded-control bg-surface px-3 py-2 text-sm shadow-overlay">
              <p className="text-xs text-muted">{current.label}</p>
              {series.map((s, i) => (
                <p key={s.key} className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                  <strong>{said(current.values[i])}</strong>
                  <span className="text-muted">{s.label}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
      {children}
      <SrTable caption={title} head={[column, ...series.map((s) => s.label)]} rows={points.map((p) => [p.label, ...p.values.map(said)])} />
    </ChartCard>
  )
}

export function DailyChart({ series }: { series: SurveyMetrics['series'] }) {
  const { t, fmt } = useT()
  const monthOf = (key: string) => t(`metrics.month.${Number(key.slice(5, 7))}` as 'metrics.month.1')
  const byDay = series.granularity === 'day'
  const points = series.points.map((p) => ({
    key: p.key,
    tick: byDay ? p.key.slice(8) : monthOf(p.key),
    label: byDay ? fmt.date(p.key) : `${monthOf(p.key)} ${p.key.slice(0, 4)}`,
    values: SURVEY_ORIGINS.map((o) => p[o]),
  }))
  const names = SURVEY_ORIGINS.map((o) => ({ key: o, label: t(`surveys.origin.${o}`), color: o === 'qr' ? 'url(#survey-daily-stripes)' : 'var(--series-1)' }))
  return (
    <RatingChart id="survey-daily" title={t(byDay ? 'surveys.metrics.daily' : 'surveys.metrics.dailyMonthly')} column={t(byDay ? 'surveys.metrics.colDay' : 'surveys.metrics.colMonth')} type="bar" points={points} series={names}>
      <ul className="mt-3 flex flex-wrap gap-x-6 text-sm">
        {SURVEY_ORIGINS.map((o) => (
          <li key={o} className="flex items-center gap-2">
            <Swatch origin={o} />
            <span>{t(`surveys.origin.${o}`)}</span>
          </li>
        ))}
      </ul>
    </RatingChart>
  )
}

export function MonthlyChart({ months, year }: { months: SurveyMetrics['months']; year: string }) {
  const { t } = useT()
  const points = months.map((value, i) => {
    const name = t(`metrics.month.${i + 1}` as 'metrics.month.1')
    return { key: String(i), tick: name, label: `${name} ${year}`, values: [value] }
  })
  return <RatingChart id="survey-monthly" title={t('surveys.metrics.monthly', { year })} column={t('surveys.metrics.colMonth')} type="line" points={points} series={[{ key: 'average', label: t('surveys.metrics.average'), color: 'var(--series-1)' }]} />
}

const Figure = ({ value, children }: { value: string; children: ReactNode }) => (
  <p className="pointer-events-none absolute inset-0 grid place-content-center text-center">
    <span className="text-2xl font-semibold tabular-nums">{value}</span>
    <span className="text-xs text-muted">{children}</span>
  </p>
)

// A donut with the share of each rating, its number written on the arc, and in the middle the share of 4 and 5.
export function SatisfactionDonut({ satisfaction }: { satisfaction: SurveyMetrics['satisfaction'] }) {
  const { t } = useT()
  const title = t('surveys.metrics.satisfaction')
  const rate = satisfaction.rate === null ? 'N/A' : formatPct(satisfaction.rate)
  let start = 0
  // The circle is 100 long: each arc is a dash of its share, with a small gap unless it is the whole circle.
  const arcs = satisfaction.stars.map((s) => {
    const at = start
    start += s.share
    return { ...s, at, dash: s.share < 100 ? Math.max(0.1, s.share - 0.8) : 100 }
  })
  return (
    <ChartCard id="survey-satisfaction" title={title} empty={satisfaction.rate === null}>
      <p className="sr-only">{t('surveys.metrics.satisfactionSummary', { rate })}</p>
      <div className="flex flex-wrap items-center justify-center gap-6">
        <div className="relative size-44 shrink-0">
          <svg viewBox="-20 -20 40 40" aria-hidden className="size-full">
            {arcs.map(
              (a) =>
                a.share > 0 && <circle key={a.stars} r="15.9155" fill="none" stroke={STAR_COLOR[a.stars]} strokeWidth="7" strokeDasharray={`${a.dash} ${100 - a.dash}`} strokeDashoffset={25 - a.at} />,
            )}
            {arcs.map((a) => {
              const angle = ((a.at + a.share / 2) / 100) * 2 * Math.PI - Math.PI / 2
              return a.share >= 7 ? (
                <text key={a.stars} x={15.9155 * Math.cos(angle)} y={15.9155 * Math.sin(angle)} textAnchor="middle" dominantBaseline="central" fontSize="3.6" fontWeight="700" fill="var(--color-ink)" stroke="var(--color-surface)" strokeWidth="0.9" paintOrder="stroke">
                  {a.stars}
                </text>
              ) : null
            })}
          </svg>
          <Figure value={rate}>{t('surveys.metrics.satisfied')}</Figure>
        </div>
        <ul className="min-w-40 space-y-1 text-sm">
          {arcs.map((a) => (
            <li key={a.stars} className="flex items-center gap-2" data-testid={`stars-${a.stars}`}>
              <span aria-hidden className="inline-block size-3" style={{ background: STAR_COLOR[a.stars] }} />
              <span>{t('surveys.metrics.stars', { n: a.stars })}</span>
              <strong className="ml-auto pl-3 tabular-nums">{a.count}</strong>
              <span className="w-14 text-right tabular-nums text-muted">{formatPct(a.share)}</span>
            </li>
          ))}
        </ul>
      </div>
      <SrTable caption={title} head={[t('surveys.metrics.colRating'), t('surveys.metrics.colAnswers'), t('surveys.metrics.colShare')]} rows={arcs.map((a) => [a.stars, a.count, formatPct(a.share)])} />
    </ChartCard>
  )
}

export function SatisfactionByOrigin({ satisfaction }: { satisfaction: SurveyMetrics['satisfaction'] }) {
  const { t } = useT()
  const title = t('surveys.metrics.byType')
  const rows = SURVEY_ORIGINS.map((o) => {
    const rate = satisfaction.byOrigin[o]
    return { origin: o, label: t(`surveys.origin.${o}`), rate, text: rate === null ? 'N/A' : formatPct(rate) }
  })
  return (
    <ChartCard id="survey-by-type" title={title} empty={satisfaction.rate === null}>
      <p className="sr-only">{t('surveys.metrics.byTypeSummary', { booking: rows[0].text, qr: rows[1].text })}</p>
      <ul className="space-y-3 text-sm">
        {rows.map((r) => (
          <li key={r.origin} data-testid={`rate-${r.origin}`}>
            <p className="flex items-center gap-2">
              <Swatch origin={r.origin} />
              <span>{r.label}</span>
              <strong className="ml-auto tabular-nums">{r.text}</strong>
            </p>
            <div aria-hidden className="mt-1 h-3 overflow-hidden rounded-full bg-libre">
              <div className="h-full" style={{ width: `${r.rate ?? 0}%`, background: ORIGIN_FILL[r.origin] }} />
            </div>
          </li>
        ))}
      </ul>
      <SrTable caption={title} head={[t('surveys.metrics.colOrigin'), t('surveys.metrics.colShare')]} rows={rows.map((r) => [r.label, r.text])} />
    </ChartCard>
  )
}
