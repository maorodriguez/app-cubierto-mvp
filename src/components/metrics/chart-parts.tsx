import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useT } from '../../i18n/react'
import type { LegendItem } from '../../lib/metrics'
import { Origin } from '../../lib/stored-values'

// Color by entity, never by position: reservations and walk-ins keep theirs in any segment.
export const TYPE_COLOR = { reservation: 'var(--series-1)', walkIn: 'var(--series-2)' } as const
export const ORIGIN_COLOR: Record<string, string> = {
  [Origin.phone]: 'var(--series-1)',
  instagram: 'var(--series-2)',
  web: 'var(--series-3)',
  google: 'var(--series-4)',
  metaads: 'var(--series-5)',
  [Origin.restaurant]: 'var(--series-6)',
}

export type LegendEntry = LegendItem & { color: string }

// What the shared chart bodies (area and bars) draw: points with an axis label, and one series or more.
export type ChartPoint = { key: string; label: string }
export type ChartSeries<P> = { key: string; name: string; color: string; value: (p: P) => number }

// Real width of the container: the SVG text is drawn at a fixed size and doesn't shrink on mobile.
export function useWidth(initial = 640) {
  // Ref as state: the container can appear and disappear (empty state) without losing the observer.
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    if (!el) return
    setWidth(Math.max(240, Math.floor(el.clientWidth)))
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref: setEl, width }
}

// A chart's points are one tab stop: the arrow keys, Home and End move between them. `hitProps` goes on each point's hit area.
export function useHitFocus(count: number) {
  const [active, setActive] = useState<number | null>(null)
  const [tab, setTab] = useState(0)
  const hits = useRef<(SVGRectElement | null)[]>([])
  const move = (e: KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null
    if (to === null || to < 0 || to >= count) return
    e.preventDefault()
    setTab(to)
    hits.current[to]?.focus()
  }
  const hitProps = (i: number) => ({
    ref: (el: SVGRectElement | null) => {
      hits.current[i] = el
    },
    fill: 'transparent',
    // Clamped: new data can have fewer points than the one last focused.
    tabIndex: i === Math.min(tab, count - 1) ? 0 : -1,
    onPointerMove: () => setActive(i),
    onFocus: () => {
      setActive(i)
      setTab(i)
    },
    onBlur: () => setActive(null),
    onKeyDown: (e: KeyboardEvent) => move(e, i),
    className: 'outline-none focus-visible:stroke-ink focus-visible:[stroke-width:2px]',
  })
  return { active, setActive, hitProps }
}

// The same figures as the drawing, for screen readers. The first cell of each row is its header. The block is hidden, not the table:
// a table ignores the 1px width of sr-only.
export function SrTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([first, ...rest], r) => (
            <tr key={r}>
              <th scope="row">{first}</th>
              {rest.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Y axis: "round" maximum and four divisions.
export function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 4, ticks: [0, 1, 2, 3, 4] }
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw)
  return { top: step * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * step) }
}

export const compact = (n: number) => (n >= 1000 ? `${Number((n / 1000).toFixed(1))}K` : String(n))

export function ChartCard({ id, title, children, legend, total = 0, empty, emptyText }: { id: string; title: string; children: ReactNode; legend?: LegendEntry[]; total?: number; empty: boolean; emptyText?: string }) {
  const { t } = useT()
  return (
    <section aria-label={title} className="min-w-0 rounded-card bg-surface p-4" data-testid={`chart-${id}`}>
      <h2 className="text-base font-semibold">{title}</h2>
      {empty ? (
        <p className="py-10 text-center text-sm text-muted" data-testid="chart-empty">
          {emptyText ?? t('metrics.chart.empty')}
        </p>
      ) : (
        <>
          <div className="mt-3">{children}</div>
          {legend && <Legend items={legend} total={total} />}
        </>
      )}
    </section>
  )
}

export function Legend({ items, total }: { items: LegendEntry[]; total: number }) {
  const { t } = useT()
  return (
    <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" aria-label={t('metrics.legend.aria')} data-testid="legend">
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-2" data-testid={`legend-${i.key}`}>
          <span aria-hidden className="inline-block h-2.5 w-2.5" style={{ background: i.color }} />
          <span className="first-letter:uppercase">{i.label}</span>
          <span className="tabular-nums text-muted">
            {i.value} · {i.pctText}
          </span>
        </li>
      ))}
      <li className="ml-auto tabular-nums text-muted" data-testid="legend-total">
        {t('metrics.legend.total', { total })}
      </li>
    </ul>
  )
}
