import { useT } from '../../i18n/react'
import { ORIGINS } from '../../lib/reservations'
import { legend, type Segment, type Unit, type WeekdayPoint } from '../../lib/metrics'
import { ChartCard, ORIGIN_COLOR, SrTable, TYPE_COLOR, compact, niceScale, useHitFocus, useWidth, type ChartPoint, type ChartSeries } from './chart-parts'

const H = 220
const M = { top: 10, right: 10, bottom: 24, left: 34 }
const BAR_MAX = 24
const GAP = 2

type Serie = ChartSeries<Pick<WeekdayPoint, 'byType' | 'byOrigin'>>

function seriesFor(segment: Segment, data: WeekdayPoint[], t: ReturnType<typeof useT>): Serie[] {
  const reservation: Serie = { key: 'reservation', name: t.t('metrics.type.reservation'), color: TYPE_COLOR.reservation, value: (p) => p.byType.reservation }
  const walkIn: Serie = { key: 'walkIn', name: t.t('metrics.type.walkIn'), color: TYPE_COLOR.walkIn, value: (p) => p.byType.walkIn }
  if (segment === 'walkin') return [walkIn]
  if (segment === 'general') return [reservation, walkIn]
  // Reservations: one bar per origin with data in the period, always with the same color.
  return ORIGINS.map((o): Serie => ({ key: o.value, name: t.origin(o.value), color: ORIGIN_COLOR[o.value], value: (p) => p.byOrigin[o.value] })).filter((s) => data.some((p) => s.value(p) > 0))
}

// Distribution by day of the week (Monday to Sunday): bars grouped by origin, or by type.
export function WeekdayChart({ data, segment, unit }: { data: WeekdayPoint[]; segment: Segment; unit: Unit }) {
  const i18n = useT()
  const { t, tr } = i18n
  const unitName = t(unit === 'people' ? 'metrics.unit.people' : 'metrics.unit.bookings')
  const points = data.map((p) => ({ ...p, key: String(p.weekday), label: tr(p.label) }))

  return (
    <BarsBody
      id="weekday"
      title={t('metrics.weekdayChart.title')}
      points={points}
      series={seriesFor(segment, data, i18n)}
      legend
      texts={{
        caption: t('metrics.weekdayChart.caption', { unit: `${unitName[0].toUpperCase()}${unitName.slice(1)}` }),
        colHead: t('metrics.weekdayChart.colDay'),
        aria: (summary) => t('metrics.weekdayChart.aria', { unit: unitName, summary }),
        summary: (total, label, value) => t('metrics.weekdayChart.summary', { total, unit: unitName, label, value }),
        hit: (p, s) => t('metrics.weekdayChart.hit', { day: p.label, series: s.name, value: s.value(p), unit: unitName }),
      }}
    />
  )
}

// `name` is the point's full text when the axis label is too short to read alone.
type Bar = ChartPoint & { name?: string }
type BarsTexts<P> = { caption: string; colHead: string; aria: (summary: string) => string; summary: (total: number, label: string, value: number) => string; hit: (p: P, s: ChartSeries<P>) => string }

// The drawing, shared with the QR scans: series and texts come as data. `thinLabels` writes only the axis labels that fit.
export function BarsBody<P extends Bar>({ id, title, points: data, series: sers, texts, legend: withLegend, thinLabels }: { id: string; title: string; points: P[]; series: ChartSeries<P>[]; texts: BarsTexts<P>; legend?: boolean; thinLabels?: boolean }) {
  const { ref, width } = useWidth()
  // One hit area per day and series, in reading order.
  const flat = data.flatMap((_, d) => sers.map((__, s) => ({ d, s })))
  const { active: at, setActive, hitProps } = useHitFocus(flat.length)
  const active = at === null ? null : (flat[at] ?? null)

  const cols = data.length
  const innerW = Math.max(1, width - M.left - M.right)
  const innerH = H - M.top - M.bottom
  const groupW = innerW / cols
  const slot = Math.min(BAR_MAX + GAP, (groupW * 0.8) / Math.max(1, sers.length))
  const barW = Math.max(2, slot - GAP)
  const clusterW = slot * sers.length
  const max = Math.max(0, ...data.flatMap((p) => sers.map((s) => s.value(p))))
  const { top, ticks } = niceScale(max)
  const y = (v: number) => M.top + innerH - (v / top) * innerH
  const step = thinLabels ? Math.max(1, Math.ceil(cols / Math.max(1, Math.floor(innerW / 32)))) : 1
  const full = (p: P) => p.name ?? p.label
  const gx = (d: number) => M.left + groupW * d + (groupW - clusterW) / 2

  const lg = legend(sers.map((s) => ({ key: s.key, label: s.name, value: data.reduce((n, p) => n + s.value(p), 0) })))
  const best = data.reduce((b, p, i) => (sers.reduce((n, s) => n + s.value(p), 0) > sers.reduce((n, s) => n + s.value(data[b]), 0) ? i : b), 0)
  const summary = lg.total === 0 ? '' : texts.summary(lg.total, full(data[best]), sers.reduce((n, s) => n + s.value(data[best]), 0))

  const tip = active ? { p: data[active.d], s: sers[active.s] } : null
  const tipLeft = active ? Math.min(Math.max(gx(active.d) + slot * active.s + barW / 2, 70), width - 70) : 0

  return (
    <ChartCard id={id} title={title} legend={withLegend ? lg.items.map((l, i) => ({ ...l, color: sers[i].color })) : undefined} total={lg.total} empty={lg.total === 0}>
      <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={H} role="img" aria-label={texts.aria(summary)} className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
              <text x={M.left - 6} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--color-muted)">
                {compact(t)}
              </text>
            </g>
          ))}
          {data.map((p, d) =>
            d % step === 0 ? (
              <text key={p.key} x={M.left + groupW * d + groupW / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-muted)">
                {p.label}
              </text>
            ) : null,
          )}
          {data.map((p, d) =>
            sers.map((s, si) => {
              const v = s.value(p)
              const hot = active?.d === d && active.s === si
              // The active bar gets a 2px ring outside it; no bar fades, so every one keeps its 3:1.
              return v > 0 ? <rect key={`${d}-${s.key}`} x={gx(d) + slot * si} y={y(v)} width={barW} height={y(0) - y(v)} fill={s.color} stroke={hot ? 'var(--color-ink)' : undefined} strokeWidth={4} paintOrder="stroke" /> : null
            }),
          )}
          {flat.map(({ d, s }, i) => (
            <rect
              key={`${d}-${s}`}
              {...hitProps(i)}
              x={gx(d) + slot * s - GAP / 2}
              y={M.top}
              width={slot}
              height={innerH}
              aria-label={texts.hit(data[d], sers[s])}
              data-testid={`${id}-hit-${d}-${sers[s].key}`}
            />
          ))}
        </svg>
        {tip && (
          <div role="status" className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-control bg-surface px-3 py-2 text-sm shadow-overlay" style={{ left: tipLeft }} data-testid={`${id}-tooltip`}>
            <p className="text-xs text-muted">{full(tip.p)}</p>
            <p className="flex items-center gap-2 whitespace-nowrap tabular-nums">
              <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: tip.s.color }} />
              <strong>{tip.s.value(tip.p)}</strong>
              <span className="text-muted">{tip.s.name}</span>
            </p>
          </div>
        )}
      </div>
      <SrTable caption={texts.caption} head={[texts.colHead, ...sers.map((s) => s.name)]} rows={data.map((p) => [full(p), ...sers.map((s) => s.value(p))])} />
    </ChartCard>
  )
}
