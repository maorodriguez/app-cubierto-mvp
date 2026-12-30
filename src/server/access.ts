import type { DatabaseSync } from 'node:sqlite'
import { can, type Capability } from '../lib/permissions.ts'
import { tenantContext, type TenantContext } from './context.ts'
import { logFailure } from './server-failure.ts'

// Which permission each authenticated server function in api.ts requires. If one is missing, the tests fail (test/access.test.ts).
export const OPERATIONS = {
  // self: every signed-in user, whatever their role, on their own account
  setLocale: 'self',
  setAppearance: 'self',
  changePassword: 'self',
  // floor: bookings, walk-ins, tables and notifications (plus the customer search of the booking form)
  getPlan: 'floor',
  seatWalkIn: 'floor',
  releaseTable: 'floor',
  searchCustomers: 'floor',
  listReservations: 'floor',
  createReservation: 'floor',
  seatReservation: 'floor',
  cancelReservation: 'floor',
  updateReservation: 'floor',
  moveBooking: 'floor',
  blockTable: 'floor',
  unblockTable: 'floor',
  undoBooking: 'floor',
  listNotifications: 'floor',
  getUnseenCount: 'floor',
  markNotificationsSeen: 'floor',
  deleteNotification: 'floor',
  clearNotifications: 'floor',
  getSurveyLink: 'floor',
  createSurveyLink: 'floor',
  // customers: customer database and booking database
  listCustomers: 'customers',
  getCustomerSummary: 'customers',
  getCustomerDetail: 'customers',
  createCustomer: 'customers',
  updateCustomer: 'customers',
  setCustomerVip: 'customers',
  setCustomerBlocked: 'customers',
  getTags: 'customers',
  createTag: 'customers',
  renameTag: 'customers',
  deleteTag: 'customers',
  setCustomerTags: 'customers',
  listReservationRecords: 'customers',
  getRecordOptions: 'customers',
  // metrics
  getMetrics: 'metrics',
  getMetricYears: 'metrics',
  getQrTarget: 'metrics',
  getScanYears: 'metrics',
  getScanFigures: 'metrics',
  // settings: schedules, rules, exceptions, limits, zone hours and tracking
  getConfig: 'settings',
  saveSchedule: 'settings',
  saveRules: 'settings',
  getExceptions: 'settings',
  saveException: 'settings',
  deleteException: 'settings',
  getLimits: 'settings',
  saveLimit: 'settings',
  deleteLimit: 'settings',
  getRotationRules: 'settings',
  saveRotationRule: 'settings',
  deleteRotationRule: 'settings',
  getZoneHours: 'settings',
  saveZoneHours: 'settings',
  deleteZoneHours: 'settings',
  getTracking: 'settings',
  // settings: the public page's switch and contact details
  getPublicProfile: 'settings',
  setPublicPage: 'settings',
  savePublicProfile: 'settings',
  // settings: open sessions
  listSessions: 'settings',
  closeSession: 'settings',
  // extras: the events calendar
  getCalendarEvents: 'extras',
  createCalendarEvent: 'extras',
  updateCalendarEvent: 'extras',
  // extras: the surveys' list, follow-up and internal comments
  listSurveys: 'extras',
  getSurveyMetrics: 'extras',
  setSurveyStatus: 'extras',
  addSurveyComment: 'extras',
  deleteSurveyComment: 'extras',
} as const satisfies Record<string, Capability>

export type OperationName = keyof typeof OPERATIONS

// Calls the notification bell makes by itself, with nobody touching the device: they are not "last use" of a session. Any new request the
// client sends on its own must be weighed for this list; nothing detects it.
export const BACKGROUND_OPERATIONS: readonly OperationName[] = ['listNotifications', 'getUnseenCount', 'markNotificationsSeen']

export const LAST_USED_STEP_MS = 5 * 60_000 // the stored time is only rewritten when this old: SQLite writes block the single process

function markUsed(ctx: TenantContext, now: number): void {
  if (ctx.sessionId === null) return
  try {
    ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE id = ? AND last_used_at <= ?').run(now, ctx.sessionId, now - LAST_USED_STEP_MS)
  } catch (err) {
    logFailure(`[sessions] could not record the last use: ${(err as Error).message}`)
  }
}

// Downloads served by plain server routes (not server functions): they check their permission the same way, under their own name.
export const ROUTE_OPERATIONS = {
  exportCustomers: 'customers',
  exportReservations: 'customers',
  exportMetrics: 'metrics',
  exportSurveys: 'extras',
} as const satisfies Record<string, Capability>

export type RouteOperationName = keyof typeof ROUTE_OPERATIONS

// Without restaurant permission: they query or create the session on their own.
export const PUBLIC_OPERATIONS = ['getMe', 'getLocale', 'getAppearance', 'login', 'logout', 'requestPasswordReset', 'getResetLinkStatus', 'resetPasswordWithToken', 'getPublicPage', 'getPublicSurvey', 'submitPublicSurvey'] as const

export const ERR_FORBIDDEN = 'No autorizado'

export function authorizedRouteContext(platform: DatabaseSync, token: string | undefined, operation: RouteOperationName, now = Date.now()): TenantContext {
  const ctx = tenantContext(platform, token, now)
  if (!can(ctx.role, ROUTE_OPERATIONS[operation])) throw new Error(ERR_FORBIDDEN)
  markUsed(ctx, now)
  return ctx
}

// Valid session ("No autenticado" if not) and then the operation's permission ("No autorizado"): rejected before touching data.
export function authorizedContext(platform: DatabaseSync, token: string | undefined, operation: OperationName, now = Date.now()): TenantContext {
  const ctx = tenantContext(platform, token, now)
  if (!can(ctx.role, OPERATIONS[operation])) throw new Error(ERR_FORBIDDEN)
  if (!BACKGROUND_OPERATIONS.includes(operation)) markUsed(ctx, now)
  return ctx
}
