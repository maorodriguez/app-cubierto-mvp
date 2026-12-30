import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, load, reactFakes, useT } from './load-component.ts'

// Against the 10% tint below them the walk-in and QR scan lines are under 3:1 in light; an edge in the card's color keeps them apart from it.
// (The series colors against the card itself are checked by themes.test.ts.)

async function paths(component: 'AreaChart' | 'ScanFigures', segment = 'general') {
  const react = reactFakes()
  const base = { ...fakes(react.fakes), useT, useWidth: () => ({ ref: () => {}, width: 640 }) }
  const parts = await load('src/components/metrics/chart-parts.tsx', ['niceScale', 'compact', 'TYPE_COLOR', 'useHitFocus', 'SrTable', 'ChartCard'], base)
  const chart = await load('src/components/metrics/area-chart.tsx', ['AreaChart', 'AreaBody'], { ...base, ...parts })
  let render = () => chart.AreaChart({ data: { granularity: 'day', points: [1, 2].map((n) => ({ key: `d${n}`, label: `d${n}`, values: { reservation: n, walkIn: 3 - n } })) }, segment, unit: 'bookings' })
  if (component === 'ScanFigures') {
    const figures = await load('src/components/metrics/scan-figures.tsx', ['ScanFigures'], { ...base, AreaBody: chart.AreaBody, BarsBody: () => null })
    const points = [1, 2].map((n) => ({ key: `d${n}`, label: `d${n}`, count: n }))
    render = () => figures.ScanFigures({ data: { total: 3, peakHour: 9, granularity: 'day', evolution: points, weekdays: [], hours: [] } })
  }
  const view = react.mount<any>(() => expand(render()))
  // The edge is the card's color only while the card is painted with it.
  const card = all(view.current, (e) => e.props['data-testid'] === 'chart-evolution')[0]
  assert.match(card.props.className, /(^| )bg-surface( |$)/)
  return all(view.current, (e) => e.type === 'path').map((p) => p.props)
}

// Every edge is above every tint and under every data line (so it covers none), and wider than its own line, the one on the same path.
function edged(drawn: Record<string, any>[]) {
  const lastTint = drawn.map((p) => p.opacity).lastIndexOf(0.1)
  assert.ok(lastTint >= 0, 'the tints are found')
  const lines = drawn.filter((p) => p.fill === 'none' && p.stroke !== 'var(--color-surface)')
  const firstLine = drawn.indexOf(lines[0])
  return drawn.flatMap((p, i) => {
    if (p.stroke !== 'var(--color-surface)') return []
    const line = lines.find((l) => l.d === p.d)!
    assert.ok(line, 'the edge has its own line')
    assert.ok(p.strokeWidth >= line.strokeWidth + 2, 'at least 1px on each side')
    assert.ok(i > lastTint, 'no tint is painted over the edge')
    assert.ok(i < firstLine, 'the edge is painted over no data line')
    return [line.stroke]
  })
}

test('the walk-in line of the evolution chart has an edge in the card color', async () => {
  assert.deepEqual(edged(await paths('AreaChart')), ['var(--series-2)'])
})

test('the Walk-in segment keeps the edge and the Reservations segment, whose line passes, has none', async () => {
  assert.deepEqual(edged(await paths('AreaChart', 'walkin')), ['var(--series-2)'])
  assert.deepEqual(edged(await paths('AreaChart', 'reservation')), [])
})

test('the QR scans line has an edge in the card color', async () => {
  assert.deepEqual(edged(await paths('ScanFigures')), ['var(--series-3)'])
})
