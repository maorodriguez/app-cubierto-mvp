import { useState } from 'react'
import { useT } from '../../i18n/react'
import type { Msg } from '../../i18n/core'
import type { Reservation } from '../../lib/reservations'
import { offeredUndo } from '../../lib/undo.ts'
import { cancelReservation, releaseTable, seatReservation, undoBooking } from '../../server/api'
import { saveAnswer } from '../../lib/save-answer.ts'

type Outcome = { ok: true; reservation?: Reservation } | { ok: false; error: Msg }

// Actions on a reservation (seat, cancel, free, undo) with their busy and error state per row.
// Used by the Map panel and the List, so the rules and messages are the same.
export function useBookingActions({ upsert, refresh }: { upsert: (b: Reservation) => void; refresh: () => Promise<void> }) {
  const { t, tr } = useT()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<number, string>>({})

  async function run(id: number, action: () => Promise<Outcome>) {
    setBusyId(id)
    setErrors((e) => ({ ...e, [id]: '' }))
    try {
      const r = await action()
      if (!r.ok) {
        setErrors((e) => ({ ...e, [id]: tr(r.error) }))
        void refresh() // e.g. another device already changed the status: the list is requested again
      } else if (r.reservation) upsert(r.reservation)
      else void refresh()
    } catch {
      setErrors((e) => ({ ...e, [id]: t('settings.failed') })) // expired session or network failure
    } finally {
      setBusyId(null)
    }
  }

  return {
    busyId,
    errors,
    clearErrors: () => setErrors({}),
    // Messages whose booking is no longer on screen: a refused action can move it to another tab or out of a filter.
    orphanedErrors: (shown: Reservation[]) => Object.entries(errors).filter(([id, error]) => error && !shown.some((b) => b.id === Number(id))),
    seat: (b: Reservation) => run(b.id, async () => saveAnswer(await seatReservation({ data: { id: b.id } }), 'reservation')),
    cancel: (b: Reservation) => run(b.id, async () => saveAnswer(await cancelReservation({ data: { id: b.id } }), 'reservation')),
    release: (b: Reservation) => run(b.id, async () => saveAnswer(await releaseTable({ data: { tableId: b.tableId, bookingId: b.id, seatedAt: b.seatedAt } }), 'released')),
    // Undo seating, a walk-in or a recent release; the server decides based on the status.
    undo: (b: Reservation) => run(b.id, async () => saveAnswer(await undoBooking({ data: { id: b.id, seatedAt: b.seatedAt, action: offeredUndo(b) } }), 'action')),
  }
}
