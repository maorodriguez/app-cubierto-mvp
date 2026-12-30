import { test } from 'node:test'
import assert from 'node:assert/strict'
import { text } from './load-component.ts'
import { all, detail, type Answer } from './table-detail-harness.ts'
import { occ, table } from './booking-fixtures.ts'
import { msg } from '../src/i18n/core.ts'
import { en } from '../src/i18n/en/index.ts'

// Block-save errors and the undo confirmation of the table detail, on the real component and its real useTableActions hook.

const failed = en['floor.blockFailed']
const blockRefusal = en['error.table.blockOccupied']
const seatRefusal = en['error.table.occupied']
const endPast = en['error.block.endPast']

const byThrow = { kind: 'network failure', answer: 'throw' as Answer, shows: failed }
const byRefusal = { kind: 'server refusal', answer: { ok: false, error: msg('error.table.blockOccupied') } as Answer, shows: blockRefusal }
const byField = { kind: 'field refusal', answer: { ok: false, error: msg('error.block.range'), fields: { end: msg('error.block.endPast') } } as Answer, shows: endPast }

// (a) An old block failure must not come back.

const scheduled = { id: 3, reason: null, since: 4_000_000_000_000, endsAt: null }

for (const { kind, answer, shows } of [byRefusal, byThrow]) {
  test(`(a) ${kind} with the walk-in form open: the old error does not stay under "Block table" after another action`, async (t) => {
    const d = await detail(t, { ...table('1S', 4), blocks: [scheduled] })
    d.startBlock()
    d.press(en['reservations.walkIn'])
    await d.settle('blockTable', answer)
    assert.deepEqual(d.alerts(), [shows], 'the failure shows once when it arrives')
    d.byId('scheduled-cancel-3').props.onClick()
    await d.settle('unblockTable', { ok: true, blocks: [] })
    assert.deepEqual(d.alerts(), [], 'a new attempt cleared it')
    d.view.unmount()
  })
}

for (const { kind, answer } of [byRefusal, byThrow, byField]) {
  test(`(a) ${kind} with the walk-in form open: a later refused seat shows only its own error`, async (t) => {
    const d = await detail(t)
    d.startBlock()
    d.press(en['reservations.walkIn'])
    await d.settle('blockTable', answer)
    d.press(en['reservations.action.seat'])
    await d.settle('seatWalkIn', { ok: false, error: msg('error.table.occupied') })
    assert.deepEqual(d.alerts(), [seatRefusal])
    d.view.unmount()
  })
}

// (b) A block save that fails after the walk-in was seated.

for (const { kind, answer, shows } of [byThrow, byField]) {
  test(`(b) ${kind} after the walk-in was seated: the error is not lost`, async (t) => {
    const d = await detail(t)
    d.startBlock()
    d.press(en['reservations.walkIn'])
    d.press(en['reservations.action.seat'])
    await d.settle('seatWalkIn', { ok: true, occupation: occ('walkin', 2) })
    assert.ok(d.button(en['reservations.action.releaseTable']), 'the table is occupied')
    await d.settle('blockTable', answer)
    assert.deepEqual(d.alerts(), [shows])
    d.view.unmount()
  })
}

// (c) and (d): the block form open.

test('(c) server refusal with the block form open: it shows once', async (t) => {
  const d = await detail(t)
  d.startBlock()
  await d.settle('blockTable', byRefusal.answer)
  assert.deepEqual(d.alerts(), [blockRefusal])
  d.view.unmount()
})

test('(d) cancelling the block form dismisses a server refusal', async (t) => {
  const d = await detail(t)
  d.startBlock()
  await d.settle('blockTable', byRefusal.answer)
  d.press(en['common.cancel'])
  assert.deepEqual(d.alerts(), [])
  d.view.unmount()
})

test('(e) a late block refusal does not erase the error of the seat attempted meanwhile', async (t) => {
  const d = await detail(t)
  d.startBlock()
  d.press(en['reservations.walkIn'])
  d.press(en['reservations.action.seat'])
  await d.settle('seatWalkIn', { ok: false, error: msg('error.table.occupied') })
  await d.settle('blockTable', byRefusal.answer)
  assert.deepEqual(d.alerts().sort(), [blockRefusal, seatRefusal].sort())
  d.view.unmount()
})

test('a late refusal from an older block attempt does not overwrite the newer attempt error', async (t) => {
  const d = await detail(t)
  d.startBlock()
  const older = d.calls.blockTable!
  d.press(en['reservations.walkIn'])
  d.press(en['reservations.action.seat'])
  await d.settle('seatWalkIn', { ok: true, occupation: occ('walkin', 2) })
  d.press(en['reservations.action.releaseTable'])
  await d.settle('releaseTable', { ok: true, released: true })
  d.startBlock()
  await d.settle('blockTable', 'throw')
  older.resolve(byRefusal.answer as object)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(d.alerts(), [failed])
  d.view.unmount()
})

// Point 2: the undo confirmation is the only filled action.

test('undo confirmation on a walk-in table: only "Yes, undo" is filled; "Free table" is filled again after "No"', async (t) => {
  const d = await detail(t, table('1S', 4, occ('walkin', 2)))
  const filled = () => all(d.view.tree, (e) => e.type === 'button' && String(e.props.className).split(/\s+/).some((c) => ['bg-primary', 'bg-secondary', 'bg-tertiary', 'bg-cancelada'].includes(c))).map(text)
  assert.deepEqual(filled(), [en['reservations.action.releaseTable']])
  d.press(en['reservations.action.undo'])
  assert.deepEqual(filled(), [en['reservations.confirm.undoYes']])
  assert.ok(d.button(en['reservations.action.releaseTable']), '"Free table" is still offered')
  d.press(en['reservations.no'])
  assert.deepEqual(filled(), [en['reservations.action.releaseTable']])
  d.view.unmount()
})
