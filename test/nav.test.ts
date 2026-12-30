import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TAB_COUNT, splitNav } from '../src/lib/nav-layout.ts'
import { visibleModules } from '../src/lib/permissions.ts'

test('administrator: five destinations in the bar, two in "Más"', () => {
  const r = splitNav(visibleModules('admin'))
  assert.equal(TAB_COUNT, 5)
  assert.deepEqual([r.tabs.length, r.more], [5, ['/settings', '/updates']])
})

test('host: only Reservas and "Más", no extra destinations', () => {
  const r = splitNav(visibleModules('host'))
  assert.deepEqual([r.tabs, r.more], [['/reservations'], []])
})

test('without destinations only "Más" remains; with exactly five there are no extra destinations', () => {
  assert.deepEqual(splitNav([]), { tabs: [], more: [] })
  const five = splitNav([1, 2, 3, 4, 5])
  assert.deepEqual([five.tabs.length, five.more.length], [5, 0])
})
