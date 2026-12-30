import type { DatabaseSync } from 'node:sqlite'
import { UNDO_RELEASE_MINUTES, canUndo, type UndoAction } from '../lib/undo.ts'
import type { Reservation } from '../lib/reservations.ts'
import { getBooking } from './bookings.ts'
import { ERR_BLOCKED, isBlocked } from './blocks.ts'
import { publish } from './events.ts'
import { getOccupation } from './floor-plan.ts'
import { ERR_BOOKING_STALE, ERR_NO_RESERVATION } from './reservations.ts'
import { ERR_OCCUPIED } from './walk-ins.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export const ERR_NOT_UNDOABLE = msg('error.undo.notUndoable')
export const ERR_UNDO_EXPIRED = msg('error.undo.expired', { minutes: UNDO_RELEASE_MINUTES })

export type Undone =
  | { ok: true; action: 'seat' | 'release'; reservation: Reservation }
  | { ok: true; action: 'walkin'; reservation?: undefined }
  | { ok: false; error: Msg }

// Undoes the last step of a booking or a walk-in according to its status (see canUndo):
// seated → back to upcoming; seated walk-in → deleted; recently finished → back to seated with its arrival time.
export function undoBooking(db: DatabaseSync, input: { id: number; seatedAt: number | null; action: UndoAction; userId: number }, now = Date.now()): Undone {
  const b = Number.isInteger(input.id) ? getBooking(db, input.id) : null
  if (!b) return { ok: false, error: ERR_NO_RESERVATION }
  // An undone walk-in's id is handed to the next booking: the id alone would act on whoever holds it now.
  if (b.seatedAt !== input.seatedAt) return { ok: false, error: ERR_BOOKING_STALE }
  const action = canUndo(b, now)
  if (!action) return { ok: false, error: b.status === BookingStatus.finished ? ERR_UNDO_EXPIRED : ERR_NOT_UNDOABLE }
  // Only the step the screen offered: a stale "Undo release" must not delete a walk-in that is already back.
  if (action !== input.action) return { ok: false, error: ERR_BOOKING_STALE }

  if (action === 'walkin') {
    db.prepare(`DELETE FROM bookings WHERE id = ? AND type = '${BookingType.walkIn}' AND status = '${BookingStatus.seated}'`).run(b.id)
    publish(db, { type: 'table.changed', tableId: b.tableId, occupation: null })
    publish(db, { type: 'booking.removed', id: b.id, date: b.date })
    return { ok: true, action }
  }

  if (action === 'seat') {
    db.prepare(`UPDATE bookings SET status = '${BookingStatus.upcoming}', seated_at = NULL WHERE id = ? AND type = '${BookingType.reservation}' AND status = '${BookingStatus.seated}'`).run(b.id)
    const reservation = getBooking(db, b.id)!
    publish(db, { type: 'table.changed', tableId: b.tableId, occupation: null })
    publish(db, { type: 'booking.changed', booking: reservation })
    return { ok: true, action, reservation }
  }

  // release: the table must still be free and unblocked; bookings' unique index rejects a double occupancy.
  if (isBlocked(db, b.tableId, now)) return { ok: false, error: ERR_BLOCKED }
  try {
    db.prepare(`UPDATE bookings SET status = '${BookingStatus.seated}', finished_at = NULL, finished_by = NULL WHERE id = ? AND status = '${BookingStatus.finished}'`).run(b.id)
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) return { ok: false, error: ERR_OCCUPIED }
    throw err
  }
  const reservation = getBooking(db, b.id)!
  publish(db, { type: 'table.changed', tableId: b.tableId, occupation: getOccupation(db, b.tableId) })
  publish(db, { type: 'booking.changed', booking: reservation })
  return { ok: true, action, reservation }
}
