import { useState } from 'react'
import { useT } from '../../i18n/react'
import type { Reservation } from '../../lib/reservations'
import { moveBooking } from '../../server/api'
import { saveAnswer } from '../../lib/save-answer.ts'

// Moves a seated group to another table, with the busy and error state of the move dialog.
export function useMoveBooking({ id, seatedAt, onMoved, onClose }: { id: number; seatedAt: number | null; onMoved: (reservation: Reservation) => void; onClose: () => void }) {
  const { t, tr } = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function move(tableId: string) {
    if (!tableId) return setError(t('reservations.move.chooseDestination'))
    setBusy(true)
    setError(null)
    try {
      const res = saveAnswer(await moveBooking({ data: { id, seatedAt, tableId } }), 'reservation')
      if (res.ok) {
        onMoved(res.reservation)
        onClose()
      } else setError(tr(res.error))
    } catch {
      setError(t('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, move }
}
