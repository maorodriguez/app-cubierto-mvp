import type { blacklist as es } from '../es/blacklist.ts'

export const blacklist: Record<keyof typeof es, string> = {
  'error.customer.blocked': 'The customer is on the blacklist',
  'error.customer.blockedWithReason': 'The customer is on the blacklist: {reason}',
  'customers.blacklist.badge': 'Blacklisted',
  'customers.blacklist.add': 'Add to blacklist',
  'customers.blacklist.remove': 'Remove from blacklist',
  'customers.blacklist.addFor': 'Add {name} to the blacklist',
  'customers.blacklist.removeFor': 'Remove {name} from the blacklist',
  'customers.blacklist.rowAction': 'Blacklist',
  'customers.blacklist.title': 'Add to the blacklist',
  'customers.blacklist.help': '{name} will not be able to get new reservations. Their existing reservations do not change.',
  'customers.blacklist.reason': 'Reason (optional)',
  'customers.blacklist.reasonShown': 'Blacklist reason',
  'customers.blacklist.confirm': 'Add to the blacklist',
  'customers.blacklist.failed': 'The operation could not be completed. Try again.',
  'customers.filters.blocked': 'Blacklist',
  'customers.filters.blockedOnly': 'Blacklisted only',
  'customers.filters.blockedNo': 'Not blacklisted',
  'export.customers.blocked': 'Blacklist',
  'export.customers.blockedReason': 'Blacklist reason',
  'export.reservations.blocked': 'Customer blacklisted',
}
