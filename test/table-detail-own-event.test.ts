import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detail } from './table-detail-harness.ts'
import { occ, table } from './booking-fixtures.ts'
import { type Element, expand, find, load, reactFakes, text } from './load-component.ts'
import { en } from '../src/i18n/en/index.ts'

// The live event of an action arrives before its answer: the table already shows what the answer says.

const party = occ('walkin', 2)

test('"Seat": its own live event before the answer does not ask for the plan again', async (t) => {
  const d = await detail(t)
  d.press(en['reservations.walkIn'])
  d.press(en['reservations.action.seat'])
  d.change({ occupation: { ...party } })
  await d.settle('seatWalkIn', { ok: true, occupation: { ...party } })
  assert.ok(d.button(en['reservations.action.releaseTable']), 'the table is taken')
  assert.equal(d.stale(), 0, 'the plan was requested again')
  d.view.unmount()
})

for (const { label, press, action } of [
  { label: '"Free table"', press: ['reservations.action.releaseTable'], action: 'releaseTable' },
  { label: '"Undo" of a walk-in', press: ['reservations.action.undo', 'reservations.confirm.undoYes'], action: 'undoBooking' },
] as const) {
  test(`${label}: its own live event before the answer does not ask for the plan again`, async (t) => {
    const d = await detail(t, table('1S', 4, party))
    for (const key of press) d.press(en[key])
    d.change({ occupation: null })
    await d.settle(action, { ok: true })
    assert.ok(d.button(en['reservations.walkIn']), 'the table is free')
    assert.equal(d.stale(), 0, 'the plan was requested again')
    d.view.unmount()
  })
}

// The same guard for the answers that carry the table's blocks.
const block = { id: 7, reason: null, since: 0, endsAt: null }

test('"Block table": its own live event before the answer does not ask for the plan again', async (t) => {
  const d = await detail(t)
  d.startBlock()
  d.change({ blocks: [block] })
  await d.settle('blockTable', { ok: true, block, blocks: [block] })
  assert.ok(d.byId('detail-blocked'), 'the table is blocked')
  assert.equal(d.stale(), 0, 'the plan was requested again')
  d.view.unmount()
})

test('"Block table": an answer that no longer fits the table is not applied and the plan is requested again', async (t) => {
  const d = await detail(t)
  d.startBlock()
  d.change({ blocks: [{ ...block, id: 8 }] })
  d.change({ blocks: [] })
  await d.settle('blockTable', { ok: true, block, blocks: [block] })
  assert.equal(d.byId('detail-blocked'), undefined, 'the late answer was applied')
  assert.equal(d.stale(), 1)
  d.view.unmount()
})

// The real usePlan and PlanView: what the detail calls when an answer no longer fits.
test('floor plan: a failed follow-up plan request is handled and the screen keeps working', async (t) => {
  const unhandled: unknown[] = []
  const listen = (reason: unknown) => void unhandled.push(reason)
  process.on('unhandledRejection', listen)
  t.after(() => process.off('unhandledRejection', listen))

  const react = reactFakes()
  let live: (e: object) => void = () => {}
  let requests = 0
  const fakes = {
    ...react.fakes,
    useT: () => ({ t: String }),
    useLive: () => ({ connected: false }),
    useLiveEvents: (handler: typeof live) => void (live = handler),
    getPlan: async () => {
      requests++
      throw new Error('offline')
    },
  }
  const { usePlan } = await load('src/components/floor-plan/use-plan.ts', ['usePlan'], fakes)
  const { PlanView } = await load('src/components/floor-plan/plan-view.tsx', ['PlanView'], fakes)
  const initial = { zones: [{ id: 1, name: 'Salón' }], tables: [table('1S', 4)], serverNow: Date.now(), timezone: 'America/Bogota', todayClose: null }
  const view = react.mount<any>(() => PlanView({ ...usePlan(initial), items: [], date: '2026-10-19', zoneId: 1, onZone: () => {}, onReserve: () => {}, onMove: () => {} }))
  t.after(view.unmount) // usePlan holds a timer
  const element = (prop: string) => find(view.current, (e) => prop in e.props)!

  element('onSelect').props.onSelect('1S')
  element('onStale').props.onStale()
  await new Promise((r) => setImmediate(r))

  assert.equal(requests, 1)
  assert.deepEqual(unhandled, [], 'the failed request was left unhandled')
  live({ type: 'table.changed', tableId: '1S', occupation: party })
  assert.equal(element('onStale').props.table.occupation, party, 'live events still apply')
})

test('"Until today\'s close", pressed after the restaurant\'s midnight on a form drawn before it, ends on the new day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-19T23:58:00-05:00') })
  const react = reactFakes()
  const fakes = { ...react.fakes, useT: () => ({ t: String, tr: String, trFields: () => ({}), status: String, fmt: { dateTime: String } }), useDismiss: () => {} }
  const { TableDetail } = await load('src/components/floor-plan/table-detail.tsx', ['TableDetail'], fakes)
  const view = react.mount<any>(() =>
    expand(TableDetail({ table: table('1S', 4), cancelled: [], date: '2026-10-19', now: Date.now, timezone: 'America/Bogota', todayClose: '23:59' })),
  )
  t.after(view.unmount)
  const press = (match: (e: Element) => boolean) => find(view.current, match)!.props.onClick()
  press((e) => e.type === 'button' && text(e) === 'floor.block')
  press((e) => e.props['data-testid'] === 'block-schedule')
  const toClose = find(view.current, (e) => e.props['data-testid'] === 'block-to-close')!
  t.mock.timers.setTime(Date.parse('2026-10-20T00:00:05-05:00'))
  toClose.props.onClick()
  assert.equal(find(view.current, (e) => e.props['data-testid'] === 'block-end-date')!.props.value, '2026-10-20')
})
