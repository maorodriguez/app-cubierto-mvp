import { normalize } from './text.ts'
import { looksLikePhone, normalizePhone, type Reservation } from './reservations.ts'
import { BookingStatus, BookingType } from './stored-values.ts'

export type TypeFilter = 'all' | 'reservations' | 'walkIns'
export type StatusFilter = 'all' | 'upcoming' | 'seated' | 'finished' | 'cancelled'

// `zona` is the zone name (bookings carry the name, not the id); null = all.
export type Filters = { q: string; type: TypeFilter; zone: string | null; status: StatusFilter }

export const DEFAULT_FILTERS: Filters = { q: '', type: 'all', zone: null, status: 'all' }

export const isFiltering = (f: Filters): boolean =>
  f.q.trim() !== '' || f.type !== 'all' || f.zone !== null || f.status !== 'all'

const STATUS: Record<Exclude<StatusFilter, 'all'>, Reservation['status']> = {
  upcoming: BookingStatus.upcoming,
  seated: BookingStatus.seated,
  finished: BookingStatus.finished,
  cancelled: BookingStatus.cancelled,
}

function matchesText(b: Reservation, query: string): boolean {
  const haystack = normalize(
    [
      b.type === BookingType.walkIn ? 'walk-in' : '',
      b.customer?.vip ? 'vip' : '', // just before the name, so "vip ana" matches
      b.customer?.name,
      b.customer ? `${b.customer.countryCode} ${b.customer.phone}` : '',
      b.notes,
      b.tableId,
      b.zoneName,
    ]
      .filter(Boolean)
      .join(' '),
  )
  if (haystack.includes(normalize(query))) return true
  if (!b.customer || !looksLikePhone(query)) return false
  // "300 123-4" also finds the phone stored without spaces or dashes; "+57 300" the code and phone, from the start.
  const typed = normalizePhone(query)
  return b.customer.phone.includes(typed) || `${b.customer.countryCode}${b.customer.phone}`.startsWith(typed)
}

// Criteria are combined with AND; without criteria it returns everything.
export function filterBookings(items: Reservation[], f: Filters): Reservation[] {
  const q = f.q.trim()
  return items.filter((b) => {
    if (f.type === 'reservations' && b.type !== BookingType.reservation) return false
    if (f.type === 'walkIns' && b.type !== BookingType.walkIn) return false
    if (f.zone !== null && b.zoneName !== f.zone) return false
    if (f.status !== 'all' && b.status !== STATUS[f.status]) return false
    return q === '' || matchesText(b, q)
  })
}
