import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, detail } from './table-detail-harness.ts'
import { booking, occ, table } from './booking-fixtures.ts'
import { expand, fakes, find, i18n, load, reactFakes, render, text, type Element } from './load-component.ts'
import { msg, tr, type Locale } from '../src/i18n/core.ts'
import { en } from '../src/i18n/en/index.ts'
import { BookingStatus, nameOf } from '../src/lib/stored-values.ts'

const gone = (over: Parameters<typeof booking>[0] = {}) => booking({ status: BookingStatus.cancelled, tableId: '1S', ...over })

const actions = { error: null, setError: () => {}, busy: false, setBusy: () => {}, confirmUndo: false, setConfirmUndo: () => {}, seat: () => {}, undo: () => {}, release: () => {} }
// A still clock: the elapsed time of an occupied table is part of the text compared between two renders.
const props = { now: () => 0, timezone: 'America/Bogota', todayClose: null, date: '2026-10-19', onClose: () => {}, onOccupation: () => {}, onBlock: () => {}, onStale: () => {}, onReserve: () => {}, onMove: () => {} }
// One static render of the detail, in the given language.
function page(cancelled: unknown[], t = table('1S', 4), locale: Locale = 'en', date = props.date) {
  const base = i18n(locale)()
  const status = (s: BookingStatus) => tr(locale, msg(`status.${nameOf(BookingStatus, s)}` as 'status.cancelled'))
  const useT = () => ({ ...base, status })
  return render('src/components/floor-plan/table-detail.tsx', 'TableDetail', { ...props, date, table: t, cancelled }, { useT, useTableActions: () => actions, useDismiss: () => {} })
}
const block = (tree: unknown) => find(tree, (e) => e.props['data-testid'] === 'detail-cancelled')
const rows = (tree: unknown) => all(block(tree), (e) => e.type === 'li')
const facts = (row: Element) => all(row, (e) => e.type === 'span').map(text)

test('no cancelled bookings: no block and no heading', async () => {
  const tree = await page([])
  assert.equal(block(tree), undefined)
  assert.equal(all(tree, (e) => e.type === 'h4').length, 0)
})

test('one row per booking, in the order received, each fact its own element', async () => {
  const tree = await page([gone({ time: '13:00', pax: 1 }), gone({ time: '20:00', customer: { ...booking().customer!, name: 'Luis Mótest' } })])
  assert.deepEqual(rows(tree).map(facts), [
    ['13:00', 'Ana Pétest', 'Cancelled', '1 person'],
    ['20:00', 'Luis Mótest', 'Cancelled', '2 people'],
  ])
})

test('a booking with no customer name gets a fallback label', async () => {
  const tree = await page([gone({ customer: null }), gone({ customer: { ...booking().customer!, name: '' } })])
  assert.deepEqual(rows(tree).map((r) => facts(r)[1]), [en['floor.noName'], en['floor.noName']])
})

test('the heading writes the chosen date, in both languages', async () => {
  for (const [locale, heading] of [['es', 'Reservas canceladas del 21/10/2026'], ['en', 'Cancelled bookings for 10/21/2026']] as const) {
    const tree = await page([gone()], table('1S', 4), locale, '2026-10-21')
    assert.equal(text(find(block(tree), (e) => e.type === 'h4')), heading)
    assert.equal(block(tree)!.props['aria-label'], heading)
  }
})

test('shown on free, occupied and blocked tables, also for a date other than today, without counting in the header', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const free = table('1S', 4)
  const blocked = { ...free, block: { id: 1, reason: null, since: 0, endsAt: null }, blocks: [{ id: 1, reason: null, since: 0, endsAt: null }] }
  for (const [state, date] of [[free, '2026-10-19'], [table('1S', 4, occ('walkin', 2)), '2026-10-19'], [blocked, '2026-10-19'], [table('1S', 4, occ('reserva', 2)), '2026-10-20']] as const) {
    const [without, withList] = [await page([], state, 'en', date), await page([gone(), gone()], state, 'en', date)]
    assert.equal(rows(withList).length, 2)
    const header = (tree: unknown) => text(find(tree, (e) => e.props['data-testid'] === 'detail-pax'))
    assert.equal(header(withList), header(without))
    // The list is the last block: everything before it is as without it.
    const children = (tree: any) => tree.props.children.filter(Boolean)
    assert.equal(children(withList).at(-1), block(withList))
    assert.equal(text(children(withList).slice(0, -1)), text(without))
  }
})

test('the list is read-only', async () => {
  const tree = block(await page([gone()]))
  assert.deepEqual(all(tree, (e) => e.type === 'button' || e.type === 'a' || 'tabIndex' in e.props || 'onClick' in e.props), [])
})

test('a labelled section with a list; red only on the tint and the status word; a long name wraps', async () => {
  const tree = await page([gone({ customer: { ...booking().customer!, name: 'x'.repeat(100) } })])
  assert.equal(block(tree)!.type, 'section')
  assert.equal(all(block(tree), (e) => e.type === 'ul').length, 1)
  const [row] = rows(tree)
  const classes = (e: Element) => String(e.props.className).split(' ')
  assert.ok(classes(row).includes('bg-cancelada/10'))
  assert.deepEqual(all(row, (e) => classes(e).includes('text-cancelada')).map(text), ['Cancelled'])
  const name = all(row, (e) => e.type === 'span')[1]
  assert.ok(classes(name).includes('wrap-anywhere') && classes(name).includes('min-w-0'), 'a name with no spaces wraps')
})

test('a row arriving live keeps the open walk-in form, the typed block reason and the undo confirmation', async (t) => {
  const d = await detail(t)
  d.press(en['reservations.walkIn'])
  d.press('+')
  d.arrive([gone()])
  assert.equal(text(d.byId('walkin-pax')), '2')
  d.press(en['floor.block'])
  d.byId('block-reason').props.onChange({ target: { value: 'broken leg' } })
  d.arrive([gone(), gone()])
  assert.equal(d.byId('block-reason').props.value, 'broken leg')
  d.change({ occupation: occ('walkin', 2) })
  d.press(en['reservations.action.undo'])
  d.arrive([gone(), gone(), gone()])
  assert.ok(d.byId('detail-undo-yes'))
  d.view.unmount()
})

// With the server unreachable every action throws: a repeatable failure for both.
for (const { label, start, action } of [
  { label: '"Unblock table"', action: 'unblockTable', start: (d: Awaited<ReturnType<typeof detail>>) => (d.change({ blocks: [{ id: 7, reason: null, since: 0, endsAt: null }] }), d.byId('unblock').props.onClick()) },
  { label: '"Confirm block"', action: 'blockTable', start: (d: Awaited<ReturnType<typeof detail>>) => d.startBlock() },
]) {
  test(`${label} offline: its message stays above the list, also when a row arrives`, async (t) => {
    const d = await detail(t)
    d.arrive([gone()])
    start(d)
    await d.settle(action, 'throw')
    d.arrive([gone(), gone()])
    assert.deepEqual(d.alerts(), [en['floor.blockFailed']])
    const order = all(d.view.tree, (e) => e.props.role === 'alert' || e.props['data-testid'] === 'detail-cancelled')
    assert.equal(order.at(-1)!.props['data-testid'], 'detail-cancelled')
    d.view.unmount()
  })
}

test('the plan view lists only the open table’s cancelled bookings, with the chosen date', async () => {
  const react = reactFakes()
  const { PlanView } = await load('src/components/floor-plan/plan-view.tsx', ['PlanView'], fakes({ ...react.fakes }))
  const items = [
    gone({ time: '13:00' }),
    booking({ tableId: '1S' }),
    booking({ tableId: '1S', status: BookingStatus.seated }),
    booking({ tableId: '1S', status: BookingStatus.finished }),
    gone({ tableId: '2S' }),
    gone({ time: '21:00' }),
  ]
  const plan = { zones: [{ id: 1, name: 'Salón' }], tables: [table('1S', 4), table('2S', 4)], timezone: 'America/Bogota', todayClose: null }
  const view = react.mount<any>(() => expand(PlanView({ plan, items, date: '2026-10-20', now: Date.now, refresh: async () => {}, setOccupation: () => {}, setBlock: () => {}, zoneId: 1, onZone: () => {}, onReserve: () => {}, onMove: () => {} })))
  find(view.current, (e) => 'onSelect' in e.props)!.props.onSelect('1S')
  const open = find(view.current, (e) => 'cancelled' in e.props)!.props
  assert.deepEqual(open.cancelled, [items[0], items[5]])
  assert.equal(open.date, '2026-10-20')
  view.unmount()
})

// The open detail in a fake browser that lays it out as the CSS does: a sheet at the bottom, or a popover centered on the middle of
// the plan until it is told otherwise. `change` lays it out again and reports what changed size, as ResizeObserver does.
async function placed(t: import('node:test').TestContext, large: boolean) {
  const page = { above: 300, list: 0, plan: 800, wide: 1280, scroll: 0, height: 900 }
  const style: Record<string, string> = {}
  const px = (value: string | undefined, or: number) => (value ? parseFloat(value) : or)
  const box = () => {
    const height = Math.min(px(style.height, page.above + page.list), px(style.maxHeight, page.height - 32))
    const top = large ? page.plan / 2 - page.scroll + px(style.marginTop, 0) - (style.translate === 'none' ? 0 : height / 2) : page.height - height
    return { top, height, bottom: top + height }
  }
  const plan = { size: () => page.wide, get offsetWidth() { return page.wide } }
  const body = { size: () => page.above }
  const el = { style, parentElement: plan, getBoundingClientRect: box }
  const watched = new Map<{ size: () => number }, number>()
  let resized: (entries: object[]) => void = () => {}
  const listeners = new Map<string, () => void>()
  const had = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver }
  t.after(() => void Object.assign(globalThis, had))
  Object.assign(globalThis, {
    window: {
      get innerHeight() { return page.height },
      matchMedia: () => ({ matches: large }),
      addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
      removeEventListener: (type: string, fn: () => void) => void (listeners.get(type) === fn && listeners.delete(type)),
    },
    ResizeObserver: class {
      constructor(callback: typeof resized) { resized = callback }
      observe(target: typeof plan) { watched.set(target, target.size()) }
      disconnect() { watched.clear() }
    },
  })
  const nodes: unknown[] = [el, body] // the detail and what is above its list, in the order the component asks for them
  let layout!: () => () => void
  await render('src/components/floor-plan/table-detail.tsx', 'TableDetail', { ...props, table: table('1S', 4), cancelled: [] }, {
    useTableActions: () => actions,
    useDismiss: () => {},
    useRef: (current: unknown) => ({ current: current === null ? nodes.shift() : current }),
    useLayoutEffect: (effect: typeof layout) => void (layout = effect),
  })
  const close = layout()
  const change = (patch: Partial<typeof page>) => {
    const window = 'height' in patch
    Object.assign(page, patch)
    if (window) listeners.get('resize')?.()
    const changed = [...watched].filter(([target, size]) => target.size() !== size)
    changed.forEach(([target]) => watched.set(target, target.size()))
    if (changed.length) resized(changed.map(([target]) => ({ target })))
    return box()
  }
  return { change, box, close, watching: () => watched.size + listeners.size }
}

test('popover: a row arriving live keeps the top and grows downwards, inside the window', async (t) => {
  const d = await placed(t, true)
  assert.deepEqual(d.box(), { top: 250, height: 300, bottom: 550 })
  assert.deepEqual(d.change({ list: 100 }), { top: 250, height: 400, bottom: 650 })
  assert.deepEqual(d.change({ list: 900 }), { top: 250, height: 642, bottom: 892 })
})

test('popover: a cancellation that also takes away the page’s own scrollbar moves nothing', async (t) => {
  const d = await placed(t, true)
  assert.deepEqual(d.change({ list: 100, wide: 1295 }), { top: 250, height: 400, bottom: 650 })
})

test('sheet: a row arriving live keeps the top and the height', async (t) => {
  const d = await placed(t, false)
  const before = d.box()
  assert.deepEqual(before, { top: 600, height: 300, bottom: 900 })
  assert.deepEqual(d.change({ list: 100 }), before)
})

test('popover: with the page scrolled, a row arriving live never makes it taller than the window', async (t) => {
  const d = await placed(t, true)
  assert.equal(d.change({ scroll: 400 }).top, -150)
  assert.deepEqual(d.change({ list: 2000 }), { top: -150, height: 642, bottom: 492 })
})

for (const large of [false, true]) {
  test(`${large ? 'popover' : 'sheet'}: a change above the list, of the plan or of the window places it again`, async (t) => {
    const d = await placed(t, large)
    d.change({ list: 100 })
    const at = (height: number, center: number, bottom: number) => (large ? { top: center - height / 2, height, bottom: center + height / 2 } : { top: bottom - height, height, bottom })
    assert.deepEqual(d.change({ wide: 1600, plan: 1000 }), at(400, 500, 900))
    assert.deepEqual(d.change({ above: 500 }), at(600, 500, 900))
    assert.deepEqual(d.change({ height: 1000 }), at(600, 500, 1000))
    assert.deepEqual(d.change({ height: 700 }), large ? { top: 92, height: 600, bottom: 692 } : at(600, 500, 700))
    d.close()
    assert.equal(d.watching(), 0, 'nothing is watched once closed')
  })
}

test('the detail reserves the room of its scrollbar, so one appearing wraps nothing', async () => {
  assert.ok(String((await page([])).props.className).split(' ').includes('[scrollbar-gutter:stable]'))
})

// The real useReservations feeding the real PlanView: what another device does reaches the open detail.
test('live: cancellations of this table and day enter the open list in time order; others do not; one missed offline appears on reconnect', async (t) => {
  const react = reactFakes()
  const channel = { connected: false }
  let live: (e: object) => void = () => {}
  let server: unknown[] = []
  const deps = fakes({
    ...react.fakes,
    useLive: () => channel,
    useLiveEvents: (handler: typeof live) => void (live = handler),
    listReservations: async () => ({ items: server }),
  })
  const { useReservations } = await load('src/components/reservations/use-reservations.ts', ['useReservations'], deps)
  const { PlanView } = await load('src/components/floor-plan/plan-view.tsx', ['PlanView'], deps)
  const date = '2099-10-20' // never passed, so the day-change check stays quiet
  const late = gone({ date, time: '21:00' })
  const early = booking({ date, time: '13:00', tableId: '1S' })
  const day = { date, today: date, timezone: 'America/Bogota', items: [early, late] }
  const plan = { zones: [{ id: 1, name: 'Salón' }], tables: [table('1S', 4)], timezone: 'America/Bogota', todayClose: null }
  const view = react.mount<any>(() => {
    const { items } = useReservations(day, Date.now)
    return expand(PlanView({ plan, items, date, now: Date.now, refresh: async () => {}, setOccupation: () => {}, setBlock: () => {}, zoneId: 1, onZone: () => {}, onReserve: () => {}, onMove: () => {} }))
  })
  t.after(view.unmount) // also after a failed assertion: the hook holds a timer
  find(view.current, (e) => 'onSelect' in e.props)!.props.onSelect('1S')
  const listed = () => find(view.current, (e) => 'cancelled' in e.props)!.props.cancelled.map((b: { time: string }) => b.time)
  assert.deepEqual(listed(), ['21:00'])

  live({ type: 'booking.changed', booking: { ...early, status: BookingStatus.cancelled } })
  assert.deepEqual(listed(), ['13:00', '21:00'])
  live({ type: 'booking.changed', booking: gone({ date, time: '14:00', tableId: '2S' }) })
  live({ type: 'booking.changed', booking: gone({ date: '2099-10-21', time: '15:00' }) })
  assert.deepEqual(listed(), ['13:00', '21:00'])

  server = [gone({ date, time: '17:00' })]
  channel.connected = true
  live({ type: 'booking.removed', id: -1 }) // renders again, now connected
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(listed(), ['17:00'])
})
