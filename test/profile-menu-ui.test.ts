import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { all, render, sizePx } from './load-component.ts'

const openMenu = async () => {
  const page = await render('src/components/topbar.tsx', 'Topbar', { email: 'ana@example.com' }, {
    useState: () => [true, () => {}], // the menu is open
    useLive: () => ({ connected: true }),
    useRouterState: () => '/reservations',
    titleKeyFor: () => undefined,
    useDismiss: () => {},
  })
  return all(page, (e) => e.type === 'div' && e.props.role === 'dialog')[0].props.className.split(/\s+/) as string[]
}

// Sizes measured in a browser: the top bar grows when it wraps, the phone tab bar has one or two rows, and there is none from md up.
const screens = [
  { name: '375x667, one-row bars', vw: 375, vh: 667, root: 16, topbar: 64, tabbar: 44, top: 62 },
  { name: '320x460, two-row tab bar', vw: 320, vh: 460, root: 16, topbar: 64, tabbar: 88, top: 62 },
  { name: '320x568 at 24px, settings', vw: 320, vh: 568, root: 24, topbar: 146, tabbar: 98, top: 152 },
  { name: '320x568 at 32px', vw: 320, vh: 568, root: 32, topbar: 180, tabbar: 116, top: 188 },
  { name: '375x667 at 32px, settings', vw: 375, vh: 667, root: 32, topbar: 180, tabbar: 116, top: 188 },
  { name: '1440x900, no tab bar', vw: 1440, vh: 900, root: 16, topbar: 64, tabbar: 0, top: 62 },
]

test('profile menu: scrolls, and ends above the bottom edge and above the phone tab bar, whatever the bar heights', async () => {
  const menu = await openMenu()
  assert.ok(menu.includes('overflow-y-auto'), 'the menu scrolls')
  for (const { name, top, topbar, tabbar, ...screen } of screens) {
    const limit = (prefix: string) => menu.find((c) => c.startsWith(`${prefix}max-h-`))
    const used = (screen.vw < 768 && limit('max-md:')) || limit('')!
    const height = sizePx(used, { ...screen, vars: { '--topbar-height': topbar, '--tabbar-height': tabbar } })
    assert.ok(top + height <= screen.vh - tabbar, `${name}: the menu may end at ${top + height}px, the tab bar starts at ${screen.vh - tabbar}px`)
    assert.ok(height >= 44, `${name}: at least one line shows, got ${height}px`)
  }
})

test('profile menu: no wider than the window, and w-72 where it fits', async () => {
  const menu = await openMenu()
  for (const { name, vw, root } of screens) {
    const px = (prefix: string) => {
      const found = menu.find((c) => c.startsWith(prefix))
      return found ? sizePx(found, { vw, root }) : Infinity
    }
    const width = Math.min(px('w-'), px('max-w-'))
    // The menu's right edge sits 1rem (the bar's padding) from the window's.
    assert.ok(width <= vw - root, `${name}: ${width}px wide in ${vw}px`)
    if (18 * root <= vw - 2 * root) assert.equal(width, 18 * root, name)
  }
})

test('profile menu: the timeline\'s sticky rows (z-30, z-40) stay below the z-10 header', () => {
  const scroller = readFileSync('src/components/reservations/timeline.tsx', 'utf8').match(/className="([^"]*)" data-testid="timeline-scroll"/)
  assert.ok(scroller?.[1].split(' ').includes('isolate'), 'the scroller is its own stacking context')
})

test('profile menu and "Más": the language and mode rows wrap instead of overlapping their labels when narrow', async () => {
  const language = await render('src/components/locale-switch.tsx', 'LocaleSwitch', {}, {
    useChooseLocale: () => ({ locale: 'es', locales: ['es', 'en'], choose: () => {} }),
  })
  const look = await render('src/components/appearance-switch.tsx', 'AppearanceSwitch', {}, {
    THEMES: ['classic'],
    MODES: ['system', 'light', 'dark'],
    useChooseAppearance: () => ({ appearance: { theme: 'classic', mode: 'system' }, choose: () => {}, failed: false }),
  })
  const rows = all([language, look], (e) => e.props.role === 'group' && e.props.className.split(' ').includes('flex'))
  assert.equal(rows.length, 2)
  for (const row of rows) assert.ok(row.props.className.split(' ').includes('flex-wrap'), row.props['aria-label'])
})

test('short or large-text screens: the side bar scrolls, theme names wrap instead of being cut, the platform panel fits', async () => {
  const rail = readFileSync('src/components/rail.tsx', 'utf8')
  assert.match(rail, /<nav[\s\S]*?\[@media\(max-height:calc\([^\]]*\)\)\]:overflow-y-auto/)
  assert.match(rail, /role="tooltip"[\s\S]*?\[@media\(max-height:calc\([^\]]*\)\)\]:hidden/)

  const look = readFileSync('src/components/appearance-switch.tsx', 'utf8')
  assert.doesNotMatch(look, /truncate|grid-cols-2/)
  assert.match(look, /className="theme-grid grid gap-1"/)
  assert.match(readFileSync('src/styles.css', 'utf8'), /@utility theme-grid \{\s*grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, max\(8rem, calc\(50% - 0\.125rem\)\)\), 1fr\)\);/) // never a third column
  // With no room beside the dots the name goes under them, and only then breaks.
  assert.match(look, /flex min-w-0 flex-wrap items-center/)
  assert.match(look, /className="min-w-0 break-words"/)

  const panel = readFileSync('src/routes/_platform.tsx', 'utf8').match(/role="dialog"[^>]*className="([^"]*)"/)![1].split(' ')
  for (const { name, vw, root } of screens) {
    const width = Math.min(...['w-', 'max-w-'].map((p) => sizePx(panel.find((c) => c.startsWith(p))!, { vw, root })))
    assert.ok(width <= vw - root, `${name}: ${width}px wide in ${vw}px`) // 1rem stays on its right
  }
})

test('side bar: the hover names and the thin bar change at the same height as the scrolling', () => {
  const limits = [...readFileSync('src/components/rail.tsx', 'utf8').matchAll(/\[@media\(max-height:([^\]]*)\)\]:/g)].map((m) => m[1])
  assert.equal(limits.length, 3) // scroll, thin scrollbar, no tooltip
  assert.equal(new Set(limits).size, 1, limits.join(' | '))
})

test('side bar: the tallest one fits in any window too tall to scroll it, at any text size', async () => {
  for (const role of ['admin', 'host'] as const) {
    const page = await render('src/components/rail.tsx', 'Rail', { role, onLogout: () => {} })
    const nav = all(page, (e) => e.type === 'nav')[0].props.className.split(' ') as string[]
    const items = all(page, (e) => e.type !== 'nav' && !!e.props['aria-label'])
    assert.ok(items.length >= 3 && items.every((e) => e.props.className.split(' ').includes('touch-target')), role)
    const limit = nav.find((c) => c.endsWith(']:overflow-y-auto'))!.match(/max-height:(.*)\)\]:/)![1]
    assert.equal(sizePx(`h-[${limit}]`), 460, 'the default text size keeps its limit')
    for (const root of [16, 24, 32, 40]) {
      const size = (prefix: string) => sizePx(nav.find((c) => c.startsWith(prefix))!, { root })
      // 44px is `touch-target`; a very large text grows the icon (size-5) past it.
      const height = 2 * size('py-') + items.length * Math.max(44, 1.25 * root) + (items.length - 1) * size('gap-')
      const scrollsUpTo = sizePx(`h-[${limit}]`, { root })
      assert.ok(height <= scrollsUpTo, `${role} at ${root}px: ${height}px of buttons, scrolls only up to ${scrollsUpTo}px`)
    }
  }
})
