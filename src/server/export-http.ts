import type { DatabaseSync } from 'node:sqlite'
import { ERR_FORBIDDEN, authorizedRouteContext, type RouteOperationName } from './access.ts'
import { accountRefusal, isOtherAccountCookie, plainText, unavailableResponse, ERR_UNAUTHENTICATED, type TenantContext } from './context.ts'
import { exportCustomersCsv, exportMetricsCsv, exportReservationsCsv, exportSurveysCsv, searchFromQuery, type ExportFile } from './export.ts'
import { DEFAULT_LOCALE, t, type Locale } from '../i18n/core.ts'
import { SESSION_COOKIE, parseCookie } from './session.ts'
import { logFailure } from './server-failure.ts'
import { ACCOUNT_PARAM } from '../lib/screen-account.ts'

// 401 without a valid session, 503 if the restaurant's database cannot be opened, 403 without the permission, 500 if the check itself fails;
// nothing is read before either.
export function exportContext(platform: DatabaseSync, request: Request, operation: RouteOperationName): { ctx: TenantContext } | { response: Response } {
  try {
    return { ctx: authorizedRouteContext(platform, parseCookie(request.headers.get('cookie'), SESSION_COOKIE), operation) }
  } catch (err) {
    const unavailable = unavailableResponse(err)
    if (unavailable) return { response: unavailable }
    const { message } = err as Error
    if (message === ERR_FORBIDDEN) return { response: plainText(ERR_FORBIDDEN, 403) }
    if (message === ERR_UNAUTHENTICATED) return { response: plainText(ERR_UNAUTHENTICATED, 401) }
    // The user's language is in the database that may have just failed, hence the default one.
    return { response: failed(operation, DEFAULT_LOCALE, message) }
  }
}

// The cause stays in the log: nothing of the database reaches the browser.
function failed(operation: RouteOperationName, locale: Locale, message: string): Response {
  logFailure(`[export] ${operation}: ${message}`)
  return plainText(t(locale, 'error.export.failed'), 500)
}

export const csvResponse = (file: ExportFile): Response =>
  new Response(file.csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'no-store',
      ...(file.truncated ? { 'X-Export-Truncated': '1' } : {}),
    },
  })

const BUILDERS = { exportCustomers: exportCustomersCsv, exportReservations: exportReservationsCsv, exportMetrics: exportMetricsCsv, exportSurveys: exportSurveysCsv } satisfies Record<RouteOperationName, unknown>

// A link is a navigation, with no script there to read a refusal: the browser goes back to the screen it came from, which loads as the
// cookie's account, without the query the last one typed (lib/screen-account.ts). Only ever a path of this app.
function backToScreen(request: Request): Response {
  const from = URL.parse(request.headers.get('referer') ?? '')
  return accountRefusal({ Location: from ? `/${from.pathname.replace(/^\/+/, '')}` : '/' }, 303)
}

// The whole handler of an export route: refuse a link of another account's screen, authenticate, authorize, build the file from the criteria in the query string.
export function exportResponse(platform: DatabaseSync, request: Request, operation: RouteOperationName): Response {
  const stated = new URL(request.url).searchParams.get(ACCOUNT_PARAM)
  if (isOtherAccountCookie(parseCookie(request.headers.get('cookie'), SESSION_COOKIE), stated)) return backToScreen(request)
  const auth = exportContext(platform, request, operation)
  if ('response' in auth) return auth.response
  const { db, tz, locale } = auth.ctx
  try {
    return csvResponse(BUILDERS[operation](db, searchFromQuery(new URL(request.url).searchParams), tz, locale))
  } catch (err) {
    return failed(operation, locale, (err as Error).message)
  }
}
