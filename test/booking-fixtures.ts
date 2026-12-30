import type { PlanTable } from '../src/lib/floor-plan.ts'
import type { Reservation } from '../src/lib/reservations.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

let n = 0
export const booking = (over: Partial<Reservation> = {}): Reservation => ({
  id: ++n,
  type: BookingType.reservation,
  status: BookingStatus.upcoming,
  tableId: '5S',
  zoneName: 'Salón Principal',
  pax: 2,
  date: '2026-10-19',
  time: '20:00',
  customer: { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip: false, blocked: false },
  origin: 'telefono',
  notes: null,
  seatedAt: null,
  finishedAt: null,
  cancelledAt: null,
  ...over,
})

export const walkin = (over: Partial<Reservation> = {}) =>
  booking({ type: BookingType.walkIn, status: BookingStatus.seated, customer: null, origin: null, seatedAt: 1, ...over })

export const table = (id: string, maxPax: number, occupation: PlanTable['occupation'] = null): PlanTable => ({
  id,
  zoneId: 1,
  shape: 'square',
  x: 10,
  y: 10,
  w: 9,
  h: 9,
  rotation: 0,
  minPax: 1,
  maxPax,
  occupation,
  block: null,
  blocks: [],
})

export const occ = (type: 'walkin' | 'reserva', pax: number) => ({
  bookingId: 1,
  type,
  pax,
  seatedAt: 0,
  customerName: type === BookingType.reservation ? 'Ana Pétest' : null,
  scheduledTime: type === BookingType.reservation ? '20:00' : null,
})
