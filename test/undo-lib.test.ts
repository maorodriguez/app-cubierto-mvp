import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UNDO_RELEASE_MINUTES, UNDO_RELEASE_MS, canUndo } from '../src/lib/undo.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const NOW = 1_700_000_000_000
const b = (type: 'reserva' | 'walkin', status: 'proxima' | 'sentada' | 'finalizada' | 'cancelada', finishedAt: number | null = null) => ({ type, status, finishedAt })

test('the window is 10 minutes', () => {
  assert.equal(UNDO_RELEASE_MINUTES, 10)
  assert.equal(UNDO_RELEASE_MS, 600_000)
})

test('seated: the booking is undone as seating and the walk-in as deletion', () => {
  assert.equal(canUndo(b('reserva', BookingStatus.seated), NOW), 'seat')
  assert.equal(canUndo(b('walkin', BookingStatus.seated), NOW), 'walkin')
})

test('finished: inside the window, at the exact limit and outside', () => {
  assert.equal(canUndo(b('reserva', BookingStatus.finished, NOW - 3 * 60_000), NOW), 'release')
  assert.equal(canUndo(b('walkin', BookingStatus.finished, NOW - 3 * 60_000), NOW), 'release')
  assert.equal(canUndo(b('reserva', BookingStatus.finished, NOW - UNDO_RELEASE_MS), NOW), 'release') // exactly 10 min
  assert.equal(canUndo(b('reserva', BookingStatus.finished, NOW - UNDO_RELEASE_MS - 1), NOW), null) // 10 min and 1 ms
  assert.equal(canUndo(b('walkin', BookingStatus.finished, NOW - 3 * 3_600_000), NOW), null)
  assert.equal(canUndo(b('reserva', BookingStatus.finished, NOW), NOW), 'release') // just released
})

test('finished without an end time cannot be undone', () => {
  assert.equal(canUndo(b('reserva', BookingStatus.finished, null), NOW), null)
})

test('upcoming and cancelled cannot be undone', () => {
  assert.equal(canUndo(b('reserva', BookingStatus.upcoming), NOW), null)
  assert.equal(canUndo(b('reserva', BookingStatus.cancelled), NOW), null)
  assert.equal(canUndo(b('walkin', BookingStatus.cancelled), NOW), null)
})
