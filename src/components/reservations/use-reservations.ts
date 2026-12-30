import { useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { todayIn } from '../../lib/dates'
import type { Reservation } from '../../lib/reservations'
import { reloadIfOther } from '../../lib/screen-account'
import { getMe, listReservations } from '../../server/api'
import type { DayListing } from '../../server/reservations'
import { useLive, useLiveEvents } from '../live'

export type Day = DayListing

const byTime = (a: Reservation, b: Reservation) => (a.time ?? '').localeCompare(b.time ?? '') || a.id - b.id

// Live list for the chosen day: starts from what the route loaded and keeps it updated with channel events.
export function useReservations(initial: Day, now: () => number, hold = false, corrections = 0) {
  const { connected } = useLive()
  const [items, setItems] = useState(initial.items)
  const { date, today, timezone } = initial
  const router = useRouter()

  // The restaurant's today on the server's clock, read when asked: the loaded one is yesterday from midnight to the reload.
  const todayNow = useCallback(() => todayIn(timezone, now()), [timezone, now])

  // `today` comes from the route load: when the restaurant's day passes it, on the server's clock, the route is loaded again.
  // Only with the server answering (a failed load replaces the app with an error page); `connected` checks again on reconnect.
  // Not while `hold` (a form open, a survey link on screen): the new day remounts the screen and what it shows would be lost.
  useEffect(() => {
    if (hold) return
    const check = async () => {
      if (todayNow() <= today) return
      const user = await getMe().catch(() => undefined)
      if (user === undefined || (user && 'unavailable' in user) || reloadIfOther(user)) return
      void router.invalidate()
    }
    void check()
    const timer = setInterval(check, 30_000)
    return () => clearInterval(timer)
    // `corrections`: an answer that corrects the clock has the day checked at once, not at the next tick.
  }, [today, todayNow, corrections, connected, router, hold])

  const refresh = useCallback(async () => {
    const fresh = await listReservations({ data: { date } })
    setItems(fresh.items)
  }, [date])

  // On (re)connect the full list is requested: so nothing that happened while the channel was down is lost.
  useEffect(() => {
    if (connected) void refresh()
  }, [connected, refresh])

  const upsert = useCallback(
    (booking: Reservation) => {
      // Another date: the booking does not belong here, and if it was moved away from this day its old row must go.
      const rest = (prev: Reservation[]) => prev.filter((b) => b.id !== booking.id)
      setItems((prev) => (booking.date !== date ? rest(prev) : [...rest(prev), booking].sort(byTime)))
    },
    [date],
  )

  // An undone walk-in is deleted: it disappears from the other devices' list.
  const remove = useCallback((id: number) => setItems((prev) => prev.filter((b) => b.id !== id)), [])

  useLiveEvents((e) => {
    if (e.type === 'booking.changed') upsert(e.booking)
    else if (e.type === 'booking.removed') remove(e.id)
  })

  return { items, upsert, remove, refresh, todayNow }
}
