import { useState } from 'react'
import { useT } from '../../i18n/react'
import type { Msg } from '../../i18n/core'
import type { Occupation, PlanTable } from '../../lib/floor-plan'
import { offeredUndo } from '../../lib/undo.ts'
import { BookingStatus } from '../../lib/stored-values.ts'
import { releaseTable, seatWalkIn, undoBooking } from '../../server/api'
import { saveAnswer } from '../../lib/save-answer.ts'

type Res<T> = ({ ok: true } & T) | { ok: false; error: Msg }

// Seat walk-in, undo and release of the table detail, with their shared busy and error state.
export function useTableActions({ table, onOccupation, onStale }: { table: PlanTable; onOccupation: (tableId: string, o: Occupation | null) => void; onStale: () => void }) {
  const { t, tr } = useT()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmUndo, setConfirmUndo] = useState(false)

  async function run<T>(call: () => Promise<Res<T>>, onOk: (r: { ok: true } & T) => void) {
    setBusy(true)
    setError(null)
    try {
      const r = await call()
      if (r.ok) onOk(r)
      else {
        setError(tr(r.error))
        onStale() // e.g. another device already changed something: the plan is requested again
      }
    } catch {
      setError(t('floor.blockFailed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  const free = () => onOccupation(table.id, null)
  return {
    error,
    setError,
    busy,
    setBusy,
    confirmUndo,
    setConfirmUndo,
    seat: (pax: number) => run(async () => saveAnswer(await seatWalkIn({ data: { tableId: table.id, pax } }), 'occupation'), (r) => onOccupation(table.id, r.occupation)),
    // Undoes seating (reservation) or deletes the walk-in; the table is left free.
    undo: () =>
      table.occupation
        ? run(async () => {
            const r = saveAnswer(await undoBooking({ data: { id: table.occupation!.bookingId, seatedAt: table.occupation!.seatedAt, action: offeredUndo({ type: table.occupation!.type, status: BookingStatus.seated }) } }), 'action')
            setConfirmUndo(false)
            return r
          }, free)
        : Promise.resolve(),
    release: () => run(async () => saveAnswer(await releaseTable({ data: { tableId: table.id, bookingId: table.occupation!.bookingId, seatedAt: table.occupation!.seatedAt } }), 'released'), free),
  }
}
