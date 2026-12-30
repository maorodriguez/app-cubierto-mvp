import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, render, sizePx } from './load-component.ts'
import { mountBar } from './size-observer.ts'

// Sizes measured in a browser: the tab bar has one row or two.
const screens = [
  { name: '375x667, one row', vh: 667, root: 16, tabbar: 44 },
  { name: '320x460, two rows', vh: 460, root: 16, tabbar: 88 },
  { name: '320x568 at 24px, two rows', vh: 568, root: 24, tabbar: 98 },
  { name: '320x568 at 32px, two rows', vh: 568, root: 32, tabbar: 116 },
]

test('phone "Más" sheet: scrolls, and its top stays inside the window, whatever the bar height', async () => {
  const page = await render('src/components/tab-bar.tsx', 'TabBar', { role: 'admin' }, {
    useState: () => [true, () => {}], // the sheet is open
    useDismiss: () => {},
  })
  const sheet: string[] = all(page, (e) => e.type === 'div' && e.props.role === 'dialog')[0].props.className.split(/\s+/)
  assert.ok(sheet.includes('overflow-y-auto'), 'the sheet scrolls')
  assert.ok(sheet.includes('bottom-full') && sheet.includes('mb-2'), 'the sheet sits 0.5rem above the tab bar')

  const limit = sheet.find((c) => c.startsWith('max-h-'))!
  for (const { name, vh, root, tabbar } of screens) {
    const top = vh - tabbar - root / 2 - sizePx(limit, { vh, root, vars: { '--tabbar-height': tabbar } })
    assert.ok(top >= 0, `${name}: the top of the sheet may be at ${top}px`)
  }
})

test('phone "Más" sheet: under the sign-out notice it ends below it, so nothing of it is covered', async () => {
  const sheetOf = async (underNotice: boolean) => {
    const page = await render('src/components/tab-bar.tsx', 'TabBar', { role: 'admin', underNotice }, { useState: () => [true, () => {}], useDismiss: () => {} })
    return all(page, (e) => e.type === 'div' && e.props.role === 'dialog')[0].props.className.split(/\s+/) as string[]
  }
  const limit = (await sheetOf(true)).find((c) => c.startsWith('max-h-'))!
  assert.notEqual(limit, (await sheetOf(false)).find((c) => c.startsWith('max-h-')))
  // The notice: 0.5rem from the top, its 44px button and 0.25rem above and under it.
  for (const vh of [375, 360, 320]) assert.ok(vh - 44 - 8 - sizePx(limit, { vh, vars: { '--tabbar-height': 44 } }) >= 8 + 44 + 8, `${vh}px tall`)
})

test('phone tab bar: publishes its height', async (t) => {
  const bar = await mountBar(t, 'src/components/tab-bar.tsx', 'TabBar', { role: 'admin' }, 88, {
    useDismiss: () => {},
    useFullscreen: () => ({ full: false, toggle: () => {} }),
  })
  bar.resize()
  assert.deepEqual(bar.published, ['--tabbar-height: 88px'])
  bar.view.unmount()
  bar.resize()
  assert.equal(bar.published.length, 1, 'no longer observed')
})
