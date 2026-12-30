import { useT } from '../../i18n/react'
import { legend, type Segment, type Series, type TypeKey, type Unit } from '../../lib/metrics'
import { ChartCard, SrTable, TYPE_COLOR, compact, niceScale, useHitFocus, useWidth, type ChartPoint, type ChartSeries } from './chart-parts'

const H = 220
const M = { top: 10, right: 10, bottom: 24, left: 34 }

type Key = TypeKey
// `edge`: draws an edge in the card's color around the line.
type AreaSeries<P> = ChartSeries<P> & { edge?: boolean }

// Evolution over time: one area per type (two in General), months or days with zeros.
export function AreaChart({ data, segment, unit }: { data: Series; segment: Segment; unit: Unit }) {
  const { t, tr } = useT()
  const NAMES: Record<Key, string> = { reservation: t('metrics.type.reservation'), walkIn: t('metrics.type.walkIn') }
  const keys: Key[] = segment === 'general' ? ['reservation', 'walkIn'] : [segment === 'walkin' ? 'walkIn' : 'reservation']
  const unitName = t(unit === 'people' ? 'metrics.unit.people' : 'metrics.unit.bookings')
  const per = t(data.granularity === 'month' ? 'metrics.per.month' : 'metrics.per.day')
  const caption = t('metrics.area.caption', { per, unit: unitName })
  const points = data.points.map((p) => ({ ...p, label: typeof p.label === 'string' ? p.label : tr(p.label) }))
  const series: AreaSeries<(typeof points)[number]>[] = keys.map((k) => ({ key: k, name: NAMES[k], color: TYPE_COLOR[k], value: (p) => p.values[k], edge: k === 'walkIn' }))

  return (
    <AreaBody
      id="evolution"
      title={t('metrics.area.title')}
      points={points}
      series={series}
      legend
      texts={{
        caption,
        colHead: t(data.granularity === 'month' ? 'metrics.area.colMonth' : 'metrics.area.colDay'),
        aria: (summary) => t('metrics.chart.aria', { caption, summary }),
        summary: (total, label, value) => t('metrics.area.summary', { total, unit: unitName, per, label, value }),
        hit: (p) => t('metrics.area.hit', { label: p.label, values: series.map((s) => t('metrics.area.count', { value: s.value(p), name: s.name.toLowerCase() })).join(', ') }),
      }}
    />
  )
}

type AreaTexts<P> = { caption: string; colHead: string; aria: (summary: string) => string; summary: (total: number, label: string, value: number) => string; hit: (p: P) => string }

// The drawing, shared with the QR scans: series and texts come as data.
export function AreaBody<P extends ChartPoint>({ id, title, points: pts, series: sers, texts, legend: withLegend }: { id: string; title: string; points: P[]; series: AreaSeries<P>[]; texts: AreaTexts<P>; legend?: boolean }) {
  const { ref, width } = useWidth()
  const { active, setActive, hitProps } = useHitFocus(pts.length)

  const n = pts.length
  const innerW = Math.max(1, width - M.left - M.right)
  const innerH = H - M.top - M.bottom
  const x = (i: number) => M.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW)
  // A single day has no line to draw: each type gets its own marker and figure, side by side.
  const px = (i: number, k: number) => x(i) + (n === 1 ? (k - (sers.length - 1) / 2) * 56 : 0)
  const max = Math.max(0, ...pts.flatMap((p) => sers.map((s) => s.value(p))))
  const { top, ticks } = niceScale(max)
  const y = (v: number) => M.top + innerH - (v / top) * innerH
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(innerW / 32))))
  const at = (p: P) => sers.reduce((sum, s) => sum + s.value(p), 0)
  const totals = sers.map((s) => ({ key: s.key, label: s.name, value: pts.reduce((sum, p) => sum + s.value(p), 0), color: s.color }))
  const lg = legend(totals)
  const peak = pts.reduce((b, p, i) => (at(p) > at(pts[b]) ? i : b), 0)
  const summary = lg.total === 0 ? '' : texts.summary(lg.total, pts[peak].label, at(pts[peak]))

  const line = (s: ChartSeries<P>) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.value(p)).toFixed(1)}`).join('')
  const area = (s: ChartSeries<P>) => `${line(s)}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`
  const cur = active === null ? null : pts[active]
  const tipLeft = active === null ? 0 : Math.min(Math.max(x(active), 80), width - 80)

  return (
    <ChartCard id={id} title={title} legend={withLegend ? lg.items.map((l, i) => ({ ...l, color: totals[i].color })) : undefined} total={lg.total} empty={lg.total === 0}>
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
          {pts.map((p, i) =>
            i % step === 0 ? (
              <text key={p.key} x={x(i)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-muted)">
                {p.label}
              </text>
            ) : null,
          )}
          {sers.map((s) => (
            <path key={s.key} d={area(s)} fill={s.color} opacity={0.1} />
          ))}
          {/* In light the QR scan line, and in General the walk-in line, are under 3:1 against the tint below them: an edge in the card's color
              separates them from it (the Walk-in segment keeps it too). Edges go beneath every line, so they cover none. */}
          {sers.map((s) => s.edge && <path key={s.key} d={line(s)} fill="none" stroke="var(--color-surface)" strokeWidth={4} />)}
          {sers.map((s) => (
            <path key={s.key} d={line(s)} fill="none" stroke={s.color} strokeWidth={2} />
          ))}
          {n === 1 &&
            sers.map((s, k) => (
              <g key={s.key}>
                <rect x={px(0, k) - 4} y={y(s.value(pts[0])) - 4} width={8} height={8} fill={s.color} />
                <text x={px(0, k)} y={y(s.value(pts[0])) - 10} textAnchor="middle" fontSize={14} fontWeight={600} fill="var(--color-ink)" data-testid={`area-value-${s.key}`}>
                  {s.value(pts[0])}
                </text>
              </g>
            ))}
          {active !== null && (
            <g pointerEvents="none">
              {/* With a single day the guide would cross the figures, which already sit on the column. */}
              {n > 1 && <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} stroke="var(--color-muted)" strokeWidth={1} />}
              {sers.map((s, k) => (
                <rect key={s.key} x={px(active, k) - 4} y={y(s.value(pts[active])) - 4} width={8} height={8} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />
              ))}
            </g>
          )}
          {pts.map((p, i) => {
            const w = n === 1 ? innerW : innerW / (n - 1)
            return (
              <rect
                key={p.key}
                {...hitProps(i)}
                x={x(i) - w / 2}
                y={M.top}
                width={w}
                height={innerH}
                aria-label={texts.hit(p)}
                data-testid={`area-hit-${i}`}
              />
            )
          })}
        </svg>
        {cur && (
          <div role="status" className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-control bg-surface px-3 py-2 text-sm shadow-overlay" style={{ left: tipLeft }} data-testid="area-tooltip">
            <p className="text-xs text-muted">{cur.label}</p>
            {sers.map((s) => (
              <p key={s.key} className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: s.color }} />
                <strong>{s.value(cur)}</strong>
                <span className="text-muted">{s.name}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <SrTable caption={texts.caption} head={[texts.colHead, ...sers.map((s) => s.name)]} rows={pts.map((p) => [p.label, ...sers.map((s) => s.value(p))])} />
    </ChartCard>
  )
}
