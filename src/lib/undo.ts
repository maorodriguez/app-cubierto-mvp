import type { Reservation } from './reservations.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

// What can be undone for a booking or a walk-in: pure logic, used by the server and the buttons.

export const UNDO_RELEASE_MINUTES = 10
export const UNDO_RELEASE_MS = UNDO_RELEASE_MINUTES * 60_000

// The undo a screen showing this booking offers. It is sent with the request: the server refuses if the booking has moved on since.
export const offeredUndo = (b: Pick<Reservation, 'type' | 'status'>): UndoAction =>
  b.status !== BookingStatus.seated ? 'release' : b.type === BookingType.walkIn ? 'walkin' : 'seat'

// 'seat': a seated booking goes back to upcoming; 'walkin': a seated walk-in is deleted;
// 'release': a recently finished one goes back to seated (the window limit is inclusive).
export type UndoAction = 'seat' | 'walkin' | 'release'

export function canUndo(b: Pick<Reservation, 'type' | 'status' | 'finishedAt'>, nowMs: number): UndoAction | null {
  if (b.status === BookingStatus.seated) return offeredUndo(b)
  if (b.status === BookingStatus.finished && b.finishedAt !== null && nowMs - b.finishedAt <= UNDO_RELEASE_MS) return offeredUndo(b)
  return null
}
