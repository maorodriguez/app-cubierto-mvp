import type { PlanTable } from './floor-plan.ts'
import type { Reservation } from './reservations.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

export type Kpis = {
  // Now (from the live floor plan, even if another date is shown)
  seated: number
  capacity: number
  activeWalkins: number
  // Of the chosen day (bookings only, no walk-ins)
  upcoming: number
  seatedReservations: number
  cancelled: number
}

// Always over unfiltered data: the indicators describe the whole service.
export function computeKpis(tables: PlanTable[], items: Reservation[]): Kpis {
  let seated = 0
  let capacity = 0
  let activeWalkins = 0
  for (const t of tables) {
    capacity += t.maxPax
    if (t.occupation) {
      seated += t.occupation.pax
      if (t.occupation.type === BookingType.walkIn) activeWalkins++
    }
  }
  const bookings = items.filter((b) => b.type === BookingType.reservation)
  const count = (status: Reservation['status']) => bookings.filter((b) => b.status === status).length
  return {
    seated,
    capacity,
    activeWalkins,
    upcoming: count(BookingStatus.upcoming),
    seatedReservations: count(BookingStatus.seated),
    cancelled: count(BookingStatus.cancelled),
  }
}
