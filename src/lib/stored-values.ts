// The only place that names the Spanish vocabulary already stored in the databases (CHECK constraints of applied
// migrations). Code refers to these constants; the literal values are never written anywhere else in src/ or server/.

export const BookingStatus = { upcoming: 'proxima', seated: 'sentada', finished: 'finalizada', cancelled: 'cancelada' } as const
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus]

export const BookingType = { reservation: 'reserva', walkIn: 'walkin' } as const
export type BookingType = (typeof BookingType)[keyof typeof BookingType]

export const Origin = {
  phone: 'telefono',
  instagram: 'instagram',
  web: 'web',
  google: 'google',
  metaAds: 'metaads',
  restaurant: 'restaurante',
} as const
export type Origin = (typeof Origin)[keyof typeof Origin]

export const NotificationType = { created: 'reserva.creada', updated: 'reserva.actualizada', cancelled: 'reserva.cancelada' } as const
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType]

// Opening hours of the restaurant vs. hours in which bookings are accepted (table `schedules`).
export const ScheduleKind = { service: 'atencion', bookings: 'reservas' } as const
export type ScheduleKind = (typeof ScheduleKind)[keyof typeof ScheduleKind]

// What a capacity limit counts (table `capacity_limits`).
export const LimitKind = { people: 'personas', bookings: 'reservas' } as const
export type LimitKind = (typeof LimitKind)[keyof typeof LimitKind]

// Kind of entry in the configuration change log (table `config_log`).
export const ChangeLogKind = { schedule: 'horario', rule: 'regla' } as const
export type ChangeLogKind = (typeof ChangeLogKind)[keyof typeof ChangeLogKind]

export const TenantStatus = { active: 'activo', suspended: 'suspendido' } as const
export type TenantStatus = (typeof TenantStatus)[keyof typeof TenantStatus]

export type BookingStatusKey = keyof typeof BookingStatus
export type OriginKey = keyof typeof Origin

// Name (in English) of a stored value: 'sentada' -> 'seated'. URLs and filters use these names, never the stored values.
export const nameOf = <T extends Record<string, string>>(o: T, value: string): keyof T | undefined =>
  (Object.keys(o) as (keyof T)[]).find((k) => o[k] === value)

export const values = <T extends Record<string, string>>(o: T): T[keyof T][] => Object.values(o) as T[keyof T][]

// What the demonstration data writes to say what it is (server/demo-data.ts).
export const DemoText = {
  restaurant: 'Restaurante de demostración',
  customerNote: 'Cliente ficticio de demostración',
  bookingNote: 'Reserva ficticia de demostración',
} as const
