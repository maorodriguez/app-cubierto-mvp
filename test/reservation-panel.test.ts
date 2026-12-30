import { test } from 'node:test'
import assert from 'node:assert/strict'
import { find, load, reactFakes, text, useT, type Element } from './load-component.ts'
import { booking, walkin } from './booking-fixtures.ts'
import { DEFAULT_FILTERS, type Filters } from '../src/lib/booking-filters.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items: [] }
const idle = { busyId: null, errors: {}, orphanedErrors: () => [], clearErrors: () => {} }

async function mountPanel(props: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const react = reactFakes()
  const { ReservationPanel } = await load('src/components/reservations/panel.tsx', ['ReservationPanel'], { ...react.fakes, useT, useBookingActions: () => idle, ...more })
  const all = { day, items: [], upsert: () => {}, refresh: async () => {}, filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], onDate: () => {}, onNew: () => {}, onEdit: () => {}, onMove: () => {}, ...props }
  return react.mount<any>(() => ReservationPanel(all))
}

const byId = (node: unknown, id: string) => find(node, (e) => e.props['data-testid'] === id)
const facts = (e: Element) => [e.props.children].flat(3).filter((c) => c && typeof c === 'object').map(text)

test('panel headers: walk-ins and people of each hour as separate facts, left out when there is no walk-in', async () => {
  const items = [walkin({ time: '20:00', pax: 2 }), walkin({ time: '21:00', pax: 1 }), walkin({ time: '21:00', pax: 3 }), booking({ time: '22:00', status: BookingStatus.seated, pax: 1 })]
  const view = await mountPanel({ items })
  byId(view.current, 'tab-seated')!.props.onClick()
  assert.deepEqual(facts(byId(view.current, 'counters-20:00')!), ['1 walk-in', '2 people'])
  assert.deepEqual(facts(byId(view.current, 'counters-21:00')!), ['2 walk-ins', '4 people'])
  assert.deepEqual(facts(byId(view.current, 'counters-22:00')!), ['1 person'])
})

test('panel headers: cancelled bookings keep their card but add no people, and the counts follow the filters', async () => {
  const items = [
    walkin({ time: '20:00', pax: 2, status: BookingStatus.finished }),
    booking({ time: '20:00', pax: 4, status: BookingStatus.cancelled }),
    booking({ time: '21:00', pax: 5, status: BookingStatus.cancelled }),
  ]
  const view = await mountPanel({ items })
  byId(view.current, 'tab-finished')!.props.onClick()
  assert.deepEqual(facts(byId(view.current, 'counters-20:00')!), ['1 walk-in', '2 people'])
  assert.deepEqual(facts(byId(view.current, 'counters-21:00')!), ['0 people'])
  const cards: unknown[] = []
  find(view.current, (e) => ('onRelease' in e.props && cards.push(e), false))
  assert.equal(cards.length, 3)

  const filtered = await mountPanel({ items, filters: { ...DEFAULT_FILTERS, type: 'reservations' } satisfies Filters })
  byId(filtered.current, 'tab-finished')!.props.onClick()
  assert.deepEqual(facts(byId(filtered.current, 'counters-20:00')!), ['0 people'])
})

const fmt = { shortDate: (d: string) => `short ${d}` }
const withFmt = () => ({ ...useT(), fmt })
const toggleOf = (node: unknown) => byId(node, 'panel-toggle')!

test('panel toggle: constant name, expanded state and a controlled element that exists in both states', async () => {
  let toggled = 0
  for (const collapsed of [false, true]) {
    const view = await mountPanel({ collapsed, onToggle: () => toggled++ }, { useT: withFmt })
    const toggle = toggleOf(view.current)
    assert.equal(toggle.props['aria-label'], 'Reservations panel')
    assert.equal(toggle.props['aria-expanded'], !collapsed)
    const body = find(view.current, (e) => e.props.id === toggle.props['aria-controls'])!
    assert.equal(body.props.hidden, collapsed)
    toggle.props.onClick()
  }
  assert.equal(toggled, 2)
})

test('panel collapsed on another date: the date is on the bar and is its description', async () => {
  const bar = await mountPanel({ collapsed: true, day: { ...day, date: '2026-10-20' } }, { useT: withFmt })
  const toggle = toggleOf(bar.current)
  const date = find(bar.current, (e) => e.props.id !== undefined && text(e) === 'short 2026-10-20')!
  assert.equal(toggle.props['aria-describedby'], date.props.id)

  const today = await mountPanel({ collapsed: true }, { useT: withFmt })
  assert.equal(toggleOf(today.current).props['aria-describedby'], undefined)
  assert.doesNotMatch(text(toggleOf(today.current)), /short/)
})

test('panel collapse and expand: the chosen tab and a card error are still there', async () => {
  const items = [booking({ id: 7, status: BookingStatus.seated })]
  let collapsed = false
  const react = reactFakes()
  let ids = 0
  const { ReservationPanel } = await load('src/components/reservations/panel.tsx', ['ReservationPanel'], {
    ...react.fakes,
    useT: withFmt,
    useId: () => `id-${ids++ % 2}`,
    useBookingActions: () => ({ ...idle, errors: { 7: 'No way' }, orphanedErrors: () => [] }),
  })
  let rerender = () => {}
  globalThis.requestAnimationFrame = () => 0
  globalThis.cancelAnimationFrame = () => {}
  const view = react.mount<any>(() => {
    const [, bump] = react.fakes.useState(0) as [number, (next: (n: number) => number) => void]
    rerender = () => bump((n) => n + 1)
    return ReservationPanel({ day, items, upsert: () => {}, refresh: async () => {}, filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], collapsed, onToggle: () => {} })
  })
  byId(view.current, 'tab-seated')!.props.onClick()
  collapsed = true
  rerender()
  collapsed = false
  rerender()
  assert.equal(byId(view.current, 'tab-seated')!.props['aria-selected'], true)
  assert.equal(find(view.current, (e) => 'onRelease' in e.props)!.props.error, 'No way')
})

const classes = (e: Element) => String(e.props.className ?? '').split(/\s+/)
const DATES = [['2026-10-18', false], ['2026-10-19', true], ['2026-10-20', false]] as const

test('"Walk-in +" in the panel and the Timeline: only today, and "Booking +" stays the one primary button', async (ctx) => {
  for (const [date, isToday] of DATES) {
    let opened = 0
    // The route offers it only today (reservations-screen.test.ts).
    const onWalkIn = isToday ? () => opened++ : undefined
    const panel = await mountPanel({ day: { ...day, date }, onWalkIn }, { useT: withFmt })
    const timeline = reactFakes()
    const { Timeline: fresh } = await load('src/components/reservations/timeline.tsx', ['Timeline'], { ...timeline.fakes, useT, useDismiss: () => {}, SLOT_PX: 40, LANE_PX: 40 })
    const line = timeline.mount<any>(() =>
      fresh({ plan: { zones: [], tables: [] }, day: { ...day, date, rotationMinutes: 120, rotationRules: [], window: null }, items: [], zones: [], now: Date.now, actions: idle, filters: DEFAULT_FILTERS, onFilters: () => {}, onDate: () => {}, onNew: () => {}, onWalkIn, onEdit: () => {}, onMove: () => {} }),
    )
    ctx.after(() => line.unmount()) // stops the clock of the "now" line, also when an assertion fails
    for (const [name, view] of [['panel', panel], ['timeline', line]] as const) {
      const button = byId(view.current, 'walk-in-new')
      assert.equal(!!button, isToday, `${name} ${date}`)
      button?.props.onClick()
      const primary: unknown[] = []
      find(view.current, (e) => (e.type === 'button' && classes(e).includes('bg-primary') && primary.push(e), false))
      assert.equal(primary.length, 1, `${name} ${date}`)
      if (button) assert.ok(classes(button).includes('text-tertiary') && classes(button).includes('whitespace-nowrap'))
    }
    assert.equal(opened, isToday ? 2 : 0)
  }
})

// What is left to see, reach with the keyboard or hear: nothing under a `hidden` element.
function reachable(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(reachable)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const e = node as Element
  if (e.props.hidden) return []
  // Buttons and child components (date navigator, filters, cards) are the controls; what is inside them goes with them.
  return e.type === 'button' || typeof e.type === 'function' ? [e] : reachable(e.props.children)
}

test('panel collapsed: the toggle is the only control left, and the content stays mounted', async () => {
  const items = [booking({ status: BookingStatus.upcoming })]
  const open = await mountPanel({ items }, { useT: withFmt })
  assert.ok(reachable(open.current).length > 5)

  const view = await mountPanel({ items, collapsed: true, onToggle: () => {} }, { useT: withFmt })
  assert.deepEqual(reachable(view.current).map((e) => e.props['data-testid']), ['panel-toggle'])
  assert.ok(byId(view.current, 'tab-upcoming') && find(view.current, (e) => 'onRelease' in e.props), 'hidden, not unmounted')
  assert.equal(text(toggleOf(view.current)), 'Reservations')
  assert.ok(classes(toggleOf(view.current)).includes('touch-target'))
})

test('panel toggle: scroll anchoring is off only until the toggled layout is painted', async () => {
  const frames: FrameRequestCallback[] = []
  globalThis.requestAnimationFrame = (fn) => frames.push(fn)
  globalThis.cancelAnimationFrame = () => {}
  let collapsed = false
  let rerender = () => {}
  const react = reactFakes()
  const { ReservationPanel } = await load('src/components/reservations/panel.tsx', ['ReservationPanel'], { ...react.fakes, useT: withFmt, useBookingActions: () => idle })
  const view = react.mount<any>(() => {
    const [, bump] = react.fakes.useState(0) as [number, (next: (n: number) => number) => void]
    rerender = () => bump((n) => n + 1)
    return ReservationPanel({ day, items: [], upsert: () => {}, refresh: async () => {}, filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], collapsed, onToggle: () => {} })
  })
  const off = () => !!view.current.props['data-panel-toggling']
  assert.equal(off(), false, 'a live update must keep scroll anchoring')
  for (const next of [true, false]) {
    collapsed = next
    rerender()
    assert.equal(off(), true)
    frames.shift()!(0)
    assert.equal(off(), true, 'the first frame has not painted yet')
    frames.shift()!(0)
    assert.equal(off(), false)
  }
})

test('an action error with no card left is shown above the list, and choosing a tab drops it', async () => {
  let cleared = 0
  const asked: number[][] = []
  const view = await mountPanel(
    { items: [booking({ id: 7 }), booking({ id: 8, status: BookingStatus.seated })] },
    { useBookingActions: () => ({ ...idle, orphanedErrors: (shown: { id: number }[]) => (asked.push(shown.map((b) => b.id)), [[9, 'No way']]), clearErrors: () => cleared++ }) },
  )
  assert.equal(text(byId(view.current, 'panel-error')!), 'No way')
  assert.deepEqual(asked.at(-1), [7], 'the cards of the open tab are the ones on screen')
  byId(view.current, 'tab-seated')!.props.onClick()
  assert.equal(cleared, 1)
  assert.deepEqual(asked.at(-1), [8])
})

test('panel cards offer seating only on today', async () => {
  for (const [date, isToday] of DATES) {
    const view = await mountPanel({ day: { ...day, date }, items: [booking()] }, { useT: withFmt })
    assert.equal(find(view.current, (e) => 'onSeat' in e.props)!.props.canSeat, isToday, date)
  }
})
