// Permissions per role: pure logic shared by the server, the navigation and the routes.

export type Role = 'host' | 'admin'

// floor: bookings, walk-ins, tables and notifications · customers: customer and booking databases · metrics · settings
// extras: Eventos, Encuestas and Novedades.
// self: what every signed-in person can do on their own account (their interface language).
export type Capability = 'self' | 'floor' | 'customers' | 'metrics' | 'settings' | 'extras'

// The administrator can do everything; the host only operates the floor.
const GRANTED: Record<Role, readonly Capability[]> = {
  admin: ['self', 'floor', 'customers', 'metrics', 'settings', 'extras'],
  host: ['self', 'floor'],
}

export const can = (role: Role, capability: Capability): boolean => GRANTED[role].includes(capability)

// The Encuestas permission on screen: its route guard, and who a change of criteria waits for the list of.
export const SURVEYS_CAPABILITY: Capability = 'extras'

// Which permission each navigation module requires.
export const MODULES = [
  { to: '/reservations', capability: 'floor' },
  { to: '/customers', capability: 'customers' },
  { to: '/events', capability: 'extras' },
  { to: '/metrics', capability: 'metrics' },
  { to: '/surveys', capability: SURVEYS_CAPABILITY },
  { to: '/settings', capability: 'settings' },
  { to: '/updates', capability: 'extras' },
] as const satisfies readonly { to: string; capability: Capability }[]

export type ModulePath = (typeof MODULES)[number]['to']

// Permission of a module's route (with or without subroute); a route that is not a module is not restricted.
export function capabilityOf(pathname: string): Capability | null {
  const path = pathname.split(/[?#]/)[0]
  return MODULES.find((m) => path === m.to || path.startsWith(`${m.to}/`))?.capability ?? null
}

export const visibleModules = (role: Role): ModulePath[] => MODULES.filter((m) => can(role, m.capability)).map((m) => m.to)
