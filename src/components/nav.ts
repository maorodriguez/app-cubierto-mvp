import type { ComponentType, SVGProps } from 'react'
import type { TextKey } from '../i18n/core'
import {
  IconSettings,
  IconSurveys,
  IconEvents,
  IconMetrics,
  IconUpdates,
  IconReservations,
  IconCustomers,
} from './icons'
import { TAB_COUNT, splitNav } from '../lib/nav-layout'
import { visibleModules, type Role } from '../lib/permissions'

export type NavItem = {
  key: string
  labelKey: TextKey
  to: '/reservations' | '/customers' | '/events' | '/metrics' | '/surveys' | '/settings' | '/updates'
  icon: ComponentType<SVGProps<SVGSVGElement>>
}

export const NAV: NavItem[] = [
  { key: 'reservations', labelKey: 'nav.reservations', to: '/reservations', icon: IconReservations },
  { key: 'customers', labelKey: 'nav.customers', to: '/customers', icon: IconCustomers },
  { key: 'events', labelKey: 'nav.events', to: '/events', icon: IconEvents },
  { key: 'metrics', labelKey: 'nav.metrics', to: '/metrics', icon: IconMetrics },
  { key: 'surveys', labelKey: 'nav.surveys', to: '/surveys', icon: IconSurveys },
  { key: 'settings', labelKey: 'nav.settings', to: '/settings', icon: IconSettings },
  { key: 'updates', labelKey: 'nav.updates', to: '/updates', icon: IconUpdates },
]

export { TAB_COUNT }

// Only the modules the role can use; the first 5 fit in the bottom bar and the rest go under "Más".
export const navFor = (role: Role): NavItem[] => {
  const visible = new Set<string>(visibleModules(role))
  return NAV.filter((n) => visible.has(n.to))
}

export const layoutFor = (role: Role) => splitNav(navFor(role))

// Key of the title of the module that owns this path ('' text if it is not a module).
export const titleKeyFor = (pathname: string): TextKey | undefined => NAV.find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`))?.labelKey
