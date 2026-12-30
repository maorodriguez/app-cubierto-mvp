import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { busFor, publish, type AppEvent } from '../src/server/events.ts'
import { notify } from '../src/server/notifications.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { NotificationType } from '../src/lib/stored-values.ts'

const listen = (db: ReturnType<typeof freshDb>) => {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, types: () => events.map((e) => e.type), stop: () => busFor(db).off('event', on) }
}

test('an event from database A does not reach whoever listens to database B', () => {
  const a = freshDb()
  const b = freshDb()
  const la = listen(a)
  const lb = listen(b)
  try {
    publish(a, { type: 'notification.cleared' })
    assert.deepEqual(la.types(), ['notification.cleared'])
    assert.deepEqual(lb.types(), [])
    notify(b, { type: NotificationType.created, title: 't', body: 'b', actor: 'x' }) // and the other way around, with a real operation
    assert.deepEqual(la.types(), ['notification.cleared'])
    assert.deepEqual(lb.types(), ['notification.created'])
  } finally {
    la.stop()
    lb.stop()
  }
})

test('seating a walk-in in A only notifies A', () => {
  const a = freshDb()
  const b = freshDb()
  const la = listen(a)
  const lb = listen(b)
  try {
    assert.ok(seatWalkIn(a, { tableId: '1S', pax: 2, userId: 1 }, Date.now()).ok)
    assert.deepEqual(la.types(), ['table.changed', 'booking.changed'])
    assert.deepEqual(lb.types(), [])
  } finally {
    la.stop()
    lb.stop()
  }
})

test('two listeners of the same database receive it and removing one leaves the other', () => {
  const a = freshDb()
  const l1 = listen(a)
  const l2 = listen(a)
  publish(a, { type: 'notification.cleared' })
  assert.deepEqual([l1.events.length, l2.events.length], [1, 1])
  l1.stop()
  publish(a, { type: 'notification.cleared' })
  assert.deepEqual([l1.events.length, l2.events.length], [1, 2])
  l2.stop()
})

test('the channel of a database is always the same and there is no listener limit', () => {
  const a = freshDb()
  assert.equal(busFor(a), busFor(a))
  assert.notEqual(busFor(a), busFor(freshDb()))
  assert.equal(busFor(a).getMaxListeners(), 0)
})
