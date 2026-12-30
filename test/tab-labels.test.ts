import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { all, expand, fakes, idle, load, reactFakes, render, type Element } from './load-component.ts'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { mountBar } from './size-observer.ts'

// node:test has no layout engine, so these are class rules; the widths themselves are checked in a browser.
const classes = (e: Element): string[] => String(e.props.className ?? '').split(/\s+/)
const CUTS = /^(truncate|text-ellipsis|overflow-(x-)?(hidden|clip)|line-clamp-.+)$/
const cutters = (e: Element) => classes(e).filter((c) => CUTS.test(c.replace(/^.*:/, '')))

test('phone tab bar: no label is cut with an ellipsis or clipped', async () => {
  const noop = () => {}
  const bar = await render('src/components/tab-bar.tsx', 'TabBar', { role: 'admin', onLogout: noop, onChooseLocale: noop, onChooseAppearance: noop })
  const labels = all(bar, (e) => e.type === 'span')
  assert.equal(labels.length, 6)
  assert.deepEqual(labels.flatMap(cutters), [])
})

test('top bar: the page title is not cut', async () => {
  const bar = await render('src/components/topbar.tsx', 'Topbar', { email: 'a@example.com', restaurant: 'Demo', unseen: 0 }, {
    useRouterState: () => '/reservations',
    useLive: () => ({ connected: true }),
  })
  const [title] = all(bar, (e) => e.type === 'h1')
  assert.deepEqual(cutters(title), [])
})

// Three settings tabs in Spanish are wider than a 320px screen: a strip that cannot wrap pushes the whole page sideways.
test('tabs: the strip wraps instead of growing past the screen', async () => {
  for (const variant of ['pill', 'segmented']) {
    const tree = await render('src/components/tabs.tsx', 'Tabs', { items: [{ value: 'a', label: 'A' }], value: 'a', onChange: () => {}, label: 'x', variant })
    const [list] = all(tree, (e) => e.props.role === 'tablist')
    assert.ok(classes(list).includes('flex-wrap'), `${variant} tab strip cannot wrap`)
  }
})

// A grid column or a no-wrap row can be narrower than its word: these two strips have to move items to a new row instead.
test('phone tab bar: items wrap onto a new row instead of shrinking into equal columns', async () => {
  const noop = () => {}
  const bar = await render('src/components/tab-bar.tsx', 'TabBar', { role: 'admin', onLogout: noop, onChooseLocale: noop, onChooseAppearance: noop })
  const [nav] = all(bar, (e) => e.type === 'nav')
  assert.ok(classes(nav).includes('flex-wrap'))
  // An item that may shrink below its label never moves to a new row: it cuts the word instead.
  const items = [...all(nav, (e) => typeof e.props.to === 'string'), ...all(nav, (e) => e.type === 'button')]
  assert.equal(items.length, 6)
  for (const item of items) {
    assert.ok(classes(item).includes('flex-auto'))
    assert.deepEqual(classes(item).filter((c) => /^(min-w-0|w-0|flex-1|basis-0|shrink)$/.test(c.replace(/^.*:/, ''))), [])
  }
})

// The Timeline's time row is sticky inside the page; the More menu opens from the bar and has to cover it.
test('phone tab bar: it stacks above the Timeline time row, so More takes its own taps', async () => {
  const noop = () => {}
  const bar = await render('src/components/tab-bar.tsx', 'TabBar', { role: 'admin', onLogout: noop, onChooseLocale: noop, onChooseAppearance: noop })
  const z = (list: string) => Number(/(?:^| )z-(\d+)(?: |$)/.exec(list)?.[1])
  const row = /role="row" className="(sticky top-0[^"]*)"/.exec(readFileSync('src/components/reservations/timeline.tsx', 'utf8'))![1]
  // Same level is enough: the bar comes later in the page.
  assert.ok(z(String(bar.props.className)) >= z(row), `bar ${z(String(bar.props.className))}, time row ${z(row)}`)
})

test('top bar: it grows when its content wraps and publishes its height', async (t) => {
  const bar = await mountBar(t, 'src/components/topbar.tsx', 'Topbar', { email: 'a@example.com', restaurant: 'Demo', unseen: 0 }, 112, {
    useRouterState: () => '/reservations',
    useLive: () => ({ connected: true }),
  })
  const header = classes(bar.view.current as Element)
  for (const wanted of ['flex-wrap', 'min-h-16']) assert.ok(header.includes(wanted), wanted)
  assert.ok(!header.includes('h-16'))
  bar.resize()
  assert.deepEqual(bar.published, ['--topbar-height: 112px'])
  bar.view.unmount()
  bar.resize()
  assert.equal(bar.published.length, 1, 'no longer observed')
})

test('settings: the jump row, the anchors and the reading line follow the height of the top bar', async () => {
  const lines: string[] = []
  // What a browser computes for the anchors when the top bar is 128px high (text size doubled).
  const margin = '256px'
  const section = (id: string) => ({ id, getBoundingClientRect: () => ({ top: id === 'sec-service' ? -400 : id === 'sec-bookings' ? 256 : 900 }) })
  const saved = { IntersectionObserver: globalThis.IntersectionObserver, document: (globalThis as any).document, getComputedStyle: globalThis.getComputedStyle }
  ;(globalThis as any).document = { getElementById: (id: string) => (id === 'settings-end' ? null : section(id)) }
  ;(globalThis as any).getComputedStyle = () => ({ scrollMarginTop: margin })
  ;(globalThis as any).IntersectionObserver = class {
    constructor(_: unknown, options?: { rootMargin?: string }) { if (options?.rootMargin) lines.push(options.rootMargin) }
    observe() {}
    disconnect() {}
  }
  try {
    const react = reactFakes()
    const { JumpRow, SettingsPage } = await load<Record<string, (p?: object) => any>>('src/routes/_app.settings.tsx', ['JumpRow', 'SettingsPage'], fakes({
      ...react.fakes,
      createFileRoute: () => () => ({ useLoaderData: () => ({ tab: 'information', rules: { stamps: {} }, exceptions: {}, limits: {}, zoneHours: {}, rotation: {} }) }),
    }))
    const view = react.mount(() => JumpRow())
    assert.ok(classes(view.current as Element).includes('top-[var(--topbar-height,4rem)]'))
    // The section a jump has just left at its scroll margin is the one being read.
    const [marked] = all(view.current, (e) => e.props['aria-current'] === 'true')
    assert.equal(marked.props.href, '#sec-bookings')
    assert.deepEqual(lines, ['-264px 0px -60% 0px'])
    view.unmount()

    const anchors = all(expand(SettingsPage()), (e) => e.type === 'div' && /^sec-/.test(e.props.id ?? ''))
    assert.equal(anchors.length, 8)
    for (const a of anchors) assert.ok(classes(a).includes('scroll-mt-[calc(var(--topbar-height,4rem)+4rem)]'), a.props.id)
  } finally {
    Object.assign(globalThis, saved)
  }
})

test('map panel: the status tabs wrap instead of shrinking into three columns', async () => {
  const panel = await render(
    'src/components/reservations/panel.tsx',
    'ReservationPanel',
    { day: { date: '2026-10-19', today: '2026-10-19' }, items: [], filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], collapsed: false },
    { useBookingActions: () => idle },
  )
  const [list] = all(panel, (e) => e.props.role === 'tablist')
  assert.ok(classes(list).includes('flex-wrap'))
})
