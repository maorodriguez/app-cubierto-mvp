import { test } from 'node:test'
import assert from 'node:assert/strict'
import { text } from './load-component.ts'
import { detail } from './table-detail-harness.ts'
import { occ, table } from './booking-fixtures.ts'
import { en } from '../src/i18n/en/index.ts'

// What the table detail has open or pending for one booking or table state must not reach the next one.

// The walk-in the screen starts with, and the one seated after it.
const first = occ('walkin', 2)
const second = { ...occ('walkin', 3), bookingId: 2, seatedAt: 5000 }

const occupied = () => table('1S', 4, first)

// (i) Same screen.

test('undo confirmation: "Free table" and a new walk-in on this screen do not leave it open', async (t) => {
  const d = await detail(t, occupied())
  d.press(en['reservations.action.undo'])
  d.press(en['reservations.action.releaseTable'])
  await d.settle('releaseTable', { ok: true, released: true })
  d.press(en['reservations.walkIn'])
  d.press(en['reservations.action.seat'])
  await d.settle('seatWalkIn', { ok: true, occupation: second })
  assert.equal(d.byId('detail-undo-yes'), undefined, '"Yes, undo" would delete the walk-in seated afterwards')
  d.view.unmount()
})

// (ii) Live events: the table prop changes under the open confirmation.

for (const { kind, states } of [
  { kind: 'another device frees the table and seats a new walk-in', states: [null, second] },
  { kind: 'a plan refresh brings a different walk-in directly', states: [second] },
  // An undone walk-in's id is handed to the next one (see releaseTable): only the seating time tells them apart.
  { kind: 'the new walk-in reuses the id of the undone one', states: [{ ...second, bookingId: first.bookingId }] },
  { kind: 'another device seats a reservation', states: [null, { ...occ('reserva', 2), bookingId: 2, seatedAt: 5000 }] },
]) {
  test(`undo confirmation: ${kind} and it does not stay open`, async (t) => {
    const d = await detail(t, occupied())
    d.press(en['reservations.action.undo'])
    for (const occupation of states) d.change({ occupation })
    assert.equal(d.byId('detail-undo-yes'), undefined, '"Yes, undo" would act on a booking it was not opened for')
    d.view.unmount()
  })
}

test('undo confirmation: it stays open while the same walk-in is only updated', async (t) => {
  const d = await detail(t, occupied())
  d.press(en['reservations.action.undo'])
  d.change({ occupation: { ...first, pax: 4 } })
  assert.ok(d.byId('detail-undo-yes'))
  d.view.unmount()
})

// Late results: the answer of an action arrives after the live state moved on.

const seated = (d: Awaited<ReturnType<typeof detail>>) => text(d.byId('detail-pax'))

test('late "Free table" answer: it does not show the walk-in seated meanwhile as gone', async (t) => {
  const d = await detail(t, occupied())
  d.press(en['reservations.action.releaseTable'])
  d.change({ occupation: null })
  d.change({ occupation: second })
  await d.settle('releaseTable', { ok: true, released: true })
  assert.match(seated(d), /\b3\b/, 'the table is still taken by the 3 people seated meanwhile')
  d.view.unmount()
})

test('late "Yes, undo" answer: it does not show the walk-in seated meanwhile as gone', async (t) => {
  const d = await detail(t, occupied())
  d.press(en['reservations.action.undo'])
  d.byId('detail-undo-yes').props.onClick()
  d.change({ occupation: null })
  d.change({ occupation: second })
  await d.settle('undoBooking', { ok: true, action: 'walkin' })
  assert.match(seated(d), /\b3\b/, 'the table is still taken by the 3 people seated meanwhile')
  d.view.unmount()
})

test('late "Seat" answer: it does not bring back a walk-in already released elsewhere', async (t) => {
  const d = await detail(t)
  d.press(en['reservations.walkIn'])
  d.press(en['reservations.action.seat'])
  d.change({ occupation: first })
  d.change({ occupation: null })
  await d.settle('seatWalkIn', { ok: true, occupation: first })
  assert.equal(d.button(en['reservations.action.releaseTable']), undefined, 'the table is free')
  d.view.unmount()
})

const forever = { reason: null, since: 0, endsAt: null }
const later = { reason: null, since: 4_000_000_000_000, endsAt: null }

test('late "Unblock" answer: it does not erase a block made meanwhile', async (t) => {
  const old = { ...forever, id: 1 }
  const d = await detail(t, { ...table('1S', 4), block: old, blocks: [old] })
  d.byId('unblock').props.onClick()
  d.change({ blocks: [] })
  d.change({ blocks: [{ ...forever, id: 2 }] })
  await d.settle('unblockTable', { ok: true, blocks: [] })
  assert.ok(d.byId('detail-blocked'), 'the table is still blocked')
  d.view.unmount()
})

test('late "Cancel block" answer: it does not erase a block scheduled meanwhile', async (t) => {
  const d = await detail(t, { ...table('1S', 4), blocks: [{ ...later, id: 3 }] })
  d.byId('scheduled-cancel-3').props.onClick()
  d.change({ blocks: [] })
  d.change({ blocks: [{ ...later, id: 4 }] })
  await d.settle('unblockTable', { ok: true, blocks: [] })
  assert.ok(d.byId('scheduled-4'), 'the block scheduled meanwhile is still listed')
  d.view.unmount()
})

test('late block save answer: it does not bring back a block already cancelled elsewhere', async (t) => {
  const mine = { ...later, id: 5 }
  const d = await detail(t)
  d.startBlock()
  d.change({ blocks: [mine] })
  d.change({ blocks: [] })
  await d.settle('blockTable', { ok: true, block: mine, blocks: [mine] })
  assert.equal(d.byId('scheduled-5'), undefined, 'the block was cancelled')
  d.view.unmount()
})

test('a late answer that is left out asks for the plan again', async (t) => {
  const d = await detail(t, occupied())
  d.press(en['reservations.action.releaseTable'])
  d.change({ occupation: second })
  assert.equal(d.stale(), 0)
  await d.settle('releaseTable', { ok: true, released: true })
  assert.equal(d.stale(), 1)
  d.view.unmount()
})
