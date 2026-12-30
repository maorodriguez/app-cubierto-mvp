import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, find, load, reactFakes, text, useT, type Element } from './load-component.ts'

async function mountMenu(onWalkIn: boolean) {
  const log: string[] = []
  const react = reactFakes()
  const { CreateMenu } = await load('src/components/reservations/kpi-strip.tsx', ['CreateMenu'], { ...react.fakes, useT, useDismiss: () => {} })
  const view = react.mount<any>(() => CreateMenu({ onNew: () => log.push('booking'), onWalkIn: onWalkIn ? () => log.push('walk-in') : undefined }))
  const plus = () => find(view.current, (e) => e.props['data-testid'] === 'kpi-create')!
  plus().props.ref.current = { focus: () => log.push('focus +') }
  const items = () => all(view.current, (e) => e.props.role === 'menuitem')
  return { log, view, plus, items }
}

test('KPI "+": today offers a booking and a walk-in; focus returns to "+" before either opens', async () => {
  const ui = await mountMenu(true)
  assert.equal(ui.plus().props['aria-label'], 'Create booking or walk-in')
  assert.equal(ui.plus().props['aria-haspopup'], 'menu')
  assert.equal(ui.plus().props['aria-expanded'], false)
  for (const [i, action] of [[0, 'booking'], [1, 'walk-in']] as const) {
    ui.plus().props.onClick()
    assert.deepEqual(ui.items().map((e) => text(e)), ['Booking', 'Walk-in'])
    ui.log.length = 0
    ui.items()[i].props.onClick()
    assert.deepEqual(ui.log, ['focus +', action])
    assert.equal(ui.items().length, 0, 'the menu closed')
  }
})

test('KPI "+": on another date the menu keeps only the booking, and Escape returns focus to "+"', async () => {
  const ui = await mountMenu(false)
  assert.equal(ui.plus().props['aria-label'], 'Create booking')
  ui.plus().props.onClick()
  assert.deepEqual(ui.items().map((e) => text(e)), ['Booking'])
  find(ui.view.current, (e) => 'onKeyDown' in e.props)!.props.onKeyDown({ key: 'Escape' })
  assert.deepEqual(ui.log, ['focus +'])
})

test('KPI "+": the strip holds the menu, and Escape or a press outside closes it', async () => {
  let dismiss: { open: boolean; close: () => void } | undefined
  const onNew = () => {}
  const onWalkIn = () => {}
  const fakes = () => {
    const react = reactFakes()
    return { react, all: { ...react.fakes, useT, useDismiss: (open: boolean, _box: unknown, close: () => void) => (dismiss = { open, close }) } }
  }
  const names = ['KpiStrip', 'CreateMenu']
  const outer = fakes()
  const strip = await load('src/components/reservations/kpi-strip.tsx', names, outer.all)
  const rendered = outer.react.mount<any>(() => strip.KpiStrip({ tables: [], items: [], onNew, onWalkIn }))
  const menu = find(rendered.current, (e) => e.type === strip.CreateMenu)!
  assert.deepEqual([menu.props.onNew, menu.props.onWalkIn], [onNew, onWalkIn])

  const inner = fakes()
  const { CreateMenu } = await load('src/components/reservations/kpi-strip.tsx', names, inner.all)
  const view = inner.react.mount<any>(() => CreateMenu({ onNew }))
  const plus = () => find(view.current, (e) => e.props['data-testid'] === 'kpi-create')!
  assert.match(plus().props.className, /touch-target/)
  assert.doesNotMatch(plus().props.className, /bg-primary/)
  plus().props.onClick()
  assert.equal(plus().props['aria-expanded'], true)
  assert.equal(dismiss!.open, true)
  dismiss!.close()
  assert.equal(plus().props['aria-expanded'], false)
  assert.equal(find(view.current, (e) => e.props.role === 'menu'), undefined)
})
