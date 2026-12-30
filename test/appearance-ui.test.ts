import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The selector and the server-rendered attributes are small and CSS-driven; these checks pin their contract in the source.
const read = (f: string) => readFileSync(f, 'utf8')

test('the selector is accessible: pressed state, 44px targets, labelled groups', () => {
  const s = read('src/components/appearance-switch.tsx')
  assert.match(s, /aria-pressed=\{appearance\.theme === th\}/)
  assert.match(s, /aria-pressed=\{appearance\.mode === m\}/)
  assert.equal((s.match(/touch-target/g) ?? []).length >= 2, true)
  assert.match(s, /role="group" aria-label=\{t\('theme\.label'\)\}/)
  assert.match(s, /role="group" aria-label=\{t\('mode\.label'\)\}/)
  assert.match(s, /THEMES\.map/)
  assert.match(s, /MODES\.map/)
})

test('the selector is offered in the profile menu, in "Más" and in the platform header', () => {
  for (const f of ['src/components/topbar.tsx', 'src/components/tab-bar.tsx', 'src/routes/_platform.tsx']) assert.match(read(f), /<AppearanceSwitch(?:\s+persist=|\s*$)/m, f)
})

test('signed-out pages have no language switch; the signed-in surfaces keep it', () => {
  for (const f of ['login', 'platform.login', 'forgot-password', 'reset-password']) assert.doesNotMatch(read(`src/routes/${f}.tsx`), /locale-switch|LocaleSwitch/, f)
  for (const f of ['src/components/topbar.tsx', 'src/components/tab-bar.tsx', 'src/routes/_platform.tsx']) assert.match(read(f), /<LocaleSwitch/, f)
})

test('the page carries the theme and, except for system, the mode', () => {
  const root = read('src/routes/__root.tsx')
  assert.match(root, /data-theme=\{look\.theme\}/)
  assert.match(root, /data-mode=\{look\.mode === 'system' \? undefined : look\.mode\}/)
})

test('the server functions delegate to the tested resolvers and the root sends the scope of the page', () => {
  const api = read('src/server/api.ts')
  assert.match(api.slice(api.indexOf('export const getAppearance')), /resolveAppearance\(\{[\s\S]*scope: data\?\.scope/)
  assert.match(api.slice(api.indexOf('export const getLocale')), /resolveLocale\(\{[\s\S]*scope: data\?\.scope/)
  assert.match(read('src/routes/__root.tsx'), /isPlatformPath\(location\.pathname\)/)
})

test('signing in refreshes the theme and mode cookies, for restaurants and for the platform', () => {
  for (const f of ['src/server/api.ts', 'src/server/platform-api.ts']) {
    const s = read(f)
    assert.match(s, /setCookie\(THEME_COOKIE, me\.theme/, f)
    assert.match(s, /setCookie\(MODE_COOKIE, me\.mode/, f)
  }
})

test('every text of the selector comes from the catalogs in both languages', async () => {
  const { es } = await import('../src/i18n/es/index.ts')
  const { en } = await import('../src/i18n/en/index.ts')
  for (const k of ['appearance.label', 'theme.label', 'theme.classic', 'theme.ocean', 'theme.forest', 'theme.sunset', 'mode.label', 'mode.system', 'mode.light', 'mode.dark'] as const) {
    assert.ok(es[k] && en[k], k)
  }
})

test('the profile and "Más" panels are dialogs with a name, not menus holding non-menu items', () => {
  for (const f of ['src/components/topbar.tsx', 'src/components/tab-bar.tsx']) {
    const s = read(f)
    assert.match(s, /role="dialog" aria-label=\{t\('shell\.(?:profile|more)'\)\}/, f)
    assert.ok(!/role="menu"|role="menuitem"/.test(s), `${f} has no menu roles`)
  }
})

test('the platform appearance panel is a button plus a dialog that closes with Escape and outside click', () => {
  const s = read('src/routes/_platform.tsx')
  assert.match(s, /useDismiss\(panel, panelRef/)
  assert.match(s, /aria-expanded=\{panel\}/)
  assert.ok(!s.includes('<details'), 'no details element')
})

test('selected toggles show a check mark besides color, and forced colors keep an outline', () => {
  for (const f of ['src/components/appearance-switch.tsx', 'src/components/locale-switch.tsx', 'src/components/metrics/segmented.tsx']) assert.match(read(f), /<span aria-hidden="true">✓ <\/span>/, f)
  const css = read('src/styles.css')
  assert.match(css, /@media \(forced-colors: active\)[\s\S]*\[aria-pressed='true'\][\s\S]*outline: 2px solid Highlight/)
})

test('a failed save is announced', () => {
  assert.match(read('src/components/appearance-switch.tsx'), /role="status"[\s\S]*appearance\.saveFailed/)
})

test('panels that hold the selector announce a dialog, not a menu', () => {
  for (const f of ['src/components/topbar.tsx', 'src/components/tab-bar.tsx', 'src/routes/_platform.tsx']) {
    const src = read(f)
    assert.ok(!src.includes('aria-haspopup="menu"'), `${f} must not say menu`)
    assert.match(src, /aria-haspopup="dialog"/, f)
  }
})

test('walk-in surfaces carry a dashed outline besides color, in the floor plan, the timeline and its legend', () => {
  const dashed = /bg-tertiary[^'"`]*outline-dashed/
  for (const f of ['src/components/floor-plan/plan-canvas.tsx', 'src/components/reservations/timeline-block.tsx', 'src/components/reservations/timeline.tsx']) assert.match(read(f), dashed, f)
})

test('saving the look refreshes the page data afterwards, for restaurants and for the platform', () => {
  assert.match(read('src/components/shell.tsx'), /setAppearance\(\{ data: look \}\)[\s\S]*router\.invalidate\(\)/)
  assert.match(read('src/routes/_platform.tsx'), /setPlatformAppearance\(\{ data: look \}\)[\s\S]*router\.invalidate\(\)/)
})

test('one selector unmounting cannot remove the way of saving of another', () => {
  const s = read('src/themes/react.tsx')
  assert.match(s, /if \(persistRef\.current === p\) persistRef\.current = undefined/)
})
