import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequest, getRequestHeader, getRequestIP, setCookie, deleteCookie, setResponseHeader, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { platformDb } from './platform-db'
import { loginTenant } from './auth'
import { clientIp, guardedLogin, LOGIN_EMAIL_MAX, LOGIN_PASSWORD_MAX, publicThrottle, recoveryThrottle, rejection, surveyThrottle, tenantThrottle } from './login-throttle'
import { MAX_TAGS } from '../lib/tags'
import { ACCOUNT_HEADER } from '../lib/screen-account'
import { defaultMailer } from './mailer'
import { changeOwnPassword } from './own-password'
import { inspectResetToken, passwordResetAnswer, resetPasswordWithToken as applyReset } from './password-reset'
import { authorizedContext } from './access'
import { ERR_UNAUTHENTICATED, ERR_UNAVAILABLE, TenantUnavailableError, accountKey, accountRefusal, isOtherAccountCookie, endTenantSessions, lookContext, meOrUnavailable, signOutAnswer, tryPlatformContext } from './context'
import { publicPage } from './public-page'
import * as publicProfile from './public-profile'
import { countScan, qrTarget, scanRows, scanYears } from './qr-scans'
import { publicAddress } from './public-address'
import * as surveys from './surveys'
import * as surveyList from './survey-list'
import * as surveyMetrics from './survey-metrics'
import { KEPT_MAX, SURVEY_STATUSES, surveyPath } from '../lib/surveys'
import { getTenant } from './tenants'
import type { OperationName } from './access'
import { PLATFORM_COOKIE, SESSION_COOKIE, sessionCookieOptions } from './session'
import * as sessions from './sessions'
import * as notifications from './notifications'
import { getPlan as loadPlan } from './floor-plan'
import { releaseTable as release, seatWalkIn as seat } from './walk-ins'
import * as customers from './customers'
import * as tags from './tags'
import { searchCustomers as findCustomers } from './customers'
import * as reservations from './reservations'
import * as blocks from './blocks'
import * as availability from './availability'
import * as calendarEvents from './calendar-events'
import { eventsSearchSchema, surveysSearchSchema } from '../lib/route-search'
import { exceptionsVersion, ifUnchanged, limitsVersion } from './config-version'
import { rowVersion, stampVersion } from '../lib/config-version'
import { ScheduleKind } from '../lib/stored-values'
import { timeIn, todayIn } from '../lib/dates'
import { resolvePeriod } from '../lib/metrics'
import { getMetricRows, metricYears } from './metrics'
import { normalizeRecordFilters } from '../lib/reservation-database'
import * as reservationDatabase from './reservation-database'
import * as capacityLimits from './capacity-limits'
import * as zoneHours from './zone-hours'
import * as rotationRules from './rotation-rules'
import * as undo from './undo'
import type { CustomerFilters } from '../lib/customers'
import { listBlockTracking, listConfigLog } from './tracking'
import type { Notification } from './events'
import { setUserLocale } from './locale'
import { setUserAppearance } from './appearance'
import { MODES, THEMES } from '../themes/themes'
import { MODE_COOKIE, THEME_COOKIE } from '../themes/cookies'
import { resolveAppearance, resolveLocale } from './look'
import { LOCALES } from '../i18n/core'

export type { Notification }

export const getMe = createServerFn({ method: 'GET' }).handler(async () => meOrUnavailable(platformDb(), getCookie(SESSION_COOKIE)))

// Language of whoever is looking: the signed-in user's own, else English (sign-in pages).
export const getLocale = createServerFn({ method: 'GET' })
  .validator(z.object({ scope: z.enum(['tenant', 'platform']).optional() }).optional())
  .handler(async ({ data }) =>
    resolveLocale({
      tenant: lookContext(platformDb(), getCookie(SESSION_COOKIE)),
      platform: tryPlatformContext(platformDb(), getCookie(PLATFORM_COOKIE)),
      scope: data?.scope,
    }),
  )

// Look of whoever is looking: the signed-in user's own, else the cookies (sign-in pages), else the default.
export const getAppearance = createServerFn({ method: 'GET' })
  .validator(z.object({ scope: z.enum(['tenant', 'platform']).optional() }).optional())
  .handler(async ({ data }) =>
    resolveAppearance({
      tenant: lookContext(platformDb(), getCookie(SESSION_COOKIE)),
      platform: tryPlatformContext(platformDb(), getCookie(PLATFORM_COOKIE)),
      scope: data?.scope,
      cookie: getRequestHeader('cookie'),
    }),
  )

// The restaurant is resolved by email; error messages do not reveal whether the email exists.
export const login = createServerFn({ method: 'POST' })
  .validator(z.object({ email: z.string().min(1), password: z.string().min(1) }))
  .handler(async ({ data }) => {
    const g = guardedLogin(tenantThrottle, data, clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()), () => loginTenant(platformDb(), data))
    if (g.blocked) throw rejection(g) // 400 over-long input / 429 + Retry-After, before any hashing
    const res = g.result
    if (!res.ok) return { ok: false as const, error: res.error }
    const token = sessions.startSession(platformDb(), res, { userAgent: getRequestHeader('user-agent'), ip: clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()) }, getCookie(SESSION_COOKIE))
    if (!token) return { ok: false as const, error: ERR_UNAVAILABLE }
    setCookie(SESSION_COOKIE, token, sessionCookieOptions())
    // The look saved on the account is restored in the cookies; the language needs no cookie (signed-in pages read the account).
    const me = lookContext(platformDb(), token) // the sign-in already succeeded: a restaurant database that fails right now must not turn it into a 500
    if (me) {
      setCookie(THEME_COOKIE, me.theme, { sameSite: 'lax', path: '/', maxAge: 31536000 })
      setCookie(MODE_COOKIE, me.mode, { sameSite: 'lax', path: '/', maxAge: 31536000 })
    }
    return { ok: true as const, locale: me?.locale }
  })

// Password recovery (public). The answer never depends on whether the email exists; the email goes out after answering.
export const requestPasswordReset = createServerFn({ method: 'POST' })
  .validator(z.object({ email: z.string().min(1).max(LOGIN_EMAIL_MAX) }))
  .handler(async ({ data }) => {
    const retryAfter = recoveryThrottle(clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()))
    if (retryAfter) throw rejection({ blocked: true, status: 429, retryAfter }) // before the hash; independent of the email
    const { config, mailer } = defaultMailer()
    return passwordResetAnswer(platformDb(), data.email, Date.now(), { mailer, appUrl: config.appUrl })
  })

export const getResetLinkStatus = createServerFn({ method: 'GET' })
  .validator(z.object({ token: z.string().max(200) }))
  .handler(async ({ data }) => ({ valid: inspectResetToken(platformDb(), data.token, Date.now()) }))

export const resetPasswordWithToken = createServerFn({ method: 'POST' })
  .validator(z.object({ token: z.string().max(200), password: z.string().max(LOGIN_PASSWORD_MAX) }))
  .handler(async ({ data }) => applyReset(platformDb(), data, Date.now()))

// Counts a public call and, over the limit, sets the 429 answer's status and header.
function overLimit(throttle: (ip: string) => number): boolean {
  const retryAfter = throttle(clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()))
  if (!retryAfter) return false
  setResponseStatus(429)
  setResponseHeader('Retry-After', String(retryAfter))
  return true
}

// A restaurant whose database does not open is a value too, with its 503.
function orUnavailable<T>(run: () => T): T | { state: 'unavailable' } {
  try {
    return run()
  } catch (err) {
    if (!(err instanceof TenantUnavailableError)) throw err
    setResponseStatus(503)
    return { state: 'unavailable' }
  }
}

// The validator of the public calls: any input gets in. The framework awaits what a validator returns, so a rejected promise
// sent by hand would fail before the call is counted: it is dropped, with its rejection handled.
function anyInput(input: unknown): unknown {
  if (!(input instanceof Promise)) return input
  input.catch(() => {})
  return undefined
}

// Public page of a restaurant (docs/public-page.md). Any input gets in, so that every call is counted before the slug is
// looked at (a refusing validator would run first and log an error). Refusals are values: a throw would log each one.
export const getPublicPage = createServerFn({ method: 'GET' })
  .validator(anyInput)
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store') // a direct call is outside /r, whose route rule says the same
    if (overLimit(publicThrottle)) return { state: 'throttled' as const }
    return orUnavailable(() => {
      const slug = (data as { slug?: unknown } | null | undefined)?.slug
      // Only a restaurant that was found gets here, so its slug is the string that was sent.
      const page = publicPage(platformDb(), slug, (restaurant) => countScan(getRequest(), slug as string, restaurant))
      return page ? { state: 'ok' as const, page } : { state: 'not-found' as const }
    })
  })

// Survey answer page (docs/surveys.md). POST also to read: a GET would put the token in a /_serverFn address.
export const getPublicSurvey = createServerFn({ method: 'POST' })
  .validator(anyInput)
  .handler(async ({ data }) => {
    if (overLimit(publicThrottle)) return { state: 'throttled' as const }
    return orUnavailable(() => surveys.publicSurvey(platformDb(), data))
  })

export const submitPublicSurvey = createServerFn({ method: 'POST' })
  .validator(anyInput)
  .handler(async ({ data }) => {
    if (overLimit(surveyThrottle)) return { state: 'throttled' as const }
    return orUnavailable(() => {
      const res = surveys.answerSurvey(platformDb(), data)
      if (res.state === 'not-found') setResponseStatus(404)
      return res
    })
  })

export const getSurveyLink = createServerFn({ method: 'GET' })
  .validator(z.object({ bookingId: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('getSurveyLink')
    return { ...surveys.getSurveyLink(c.db, data.bookingId), timezone: c.tz, publicAddress: publicAddress() }
  })

// The token leaves the server once, inside the path of the answer to the call that creates it.
export const createSurveyLink = createServerFn({ method: 'POST' })
  .validator(z.object({ bookingId: z.number().int(), seen: z.number().int().nullable() }))
  .handler(async ({ data }) => {
    const c = ctx('createSurveyLink')
    const res = surveys.createSurveyLink(c.db, { ...data, userId: c.userId }, c.tz)
    if (!res.ok) return res
    return { ok: true as const, path: surveyPath(getTenant(platformDb(), c.tenantId)!.slug, res.token), expiresAt: res.expiresAt, publicAddress: publicAddress() }
  })

// The restaurant's QR: whose it is comes from the session, and its address only from APP_URL.
export const getQrTarget = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getQrTarget')
  return qrTarget(platformDb(), c.tenantId)
})

// Own language only: any role, no module permission.
export const setLocale = createServerFn({ method: 'POST' })
  .validator(z.object({ locale: z.enum(LOCALES) }))
  .handler(async ({ data }) => {
    const c = ctx('setLocale')
    return { ok: setUserLocale(c.db, c.userId, data.locale) }
  })

// Own appearance only: any role, no module permission.
export const setAppearance = createServerFn({ method: 'POST' })
  .validator(z.object({ theme: z.enum(THEMES).optional(), mode: z.enum(MODES).optional() }))
  .handler(async ({ data }) => {
    const c = ctx('setAppearance')
    return { ok: setUserAppearance(c.db, c.userId, data) }
  })

// Own password only: any role, no module permission. The user comes from the session; lengths are checked in own-password.ts, so each gets its field error.
export const changePassword = createServerFn({ method: 'POST' })
  .validator(z.object({ currentPassword: z.string(), newPassword: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('changePassword')
    const device = { userAgent: getRequestHeader('user-agent'), ip: clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()) }
    const res = changeOwnPassword(platformDb(), c, data, device, getCookie(SESSION_COOKIE))
    if (!res.ok) return res
    setCookie(SESSION_COOKIE, res.token, sessionCookieOptions())
    return { ok: true as const }
  })

export const logout = createServerFn({ method: 'POST' }).handler(async () => {
  sameAccountOnly()
  const recorded = endTenantSessions(platformDb(), getCookie(SESSION_COOKIE))
  return signOutAnswer(recorded, () => deleteCookie(SESSION_COOKIE, { path: '/' }))
})

// Context of each request: the database, the user and the time zone of the session's restaurant, after checking that their role allows the operation.
const ctx = (operation: OperationName) => {
  sameAccountOnly()
  return authorizedContext(platformDb(), getCookie(SESSION_COOKIE), operation)
}

// Before anything is read or written for the session: the account the screen shows must still be the cookie's.
function sameAccountOnly(): void {
  if (isOtherAccountCookie(getCookie(SESSION_COOKIE), getRequestHeader(ACCOUNT_HEADER))) throw accountRefusal()
}

export const listNotifications = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('listNotifications')
  return notifications.list(c.db)
})

export const getUnseenCount = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getUnseenCount')
  return notifications.unseenCount(c.db, c.userId)
})

export const markNotificationsSeen = createServerFn({ method: 'POST' }).handler(async () => {
  const c = ctx('markNotificationsSeen')
  notifications.markSeen(c.db, c.userId)
  return { ok: true }
})

export const deleteNotification = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteNotification')
    notifications.remove(c.db, data.id)
    return { ok: true }
  })

export const clearNotifications = createServerFn({ method: 'POST' }).handler(async () => {
  const c = ctx('clearNotifications')
  notifications.clear(c.db)
  return { ok: true }
})

export const getPlan = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getPlan')
  return loadPlan(c.db, Date.now(), c.tz)
})

export const seatWalkIn = createServerFn({ method: 'POST' })
  .validator(z.object({ tableId: z.string().min(1), pax: z.number() }))
  .handler(async ({ data }) => {
    const c = ctx('seatWalkIn')
    return seat(c.db, { tableId: data.tableId, pax: data.pax, userId: c.userId }, Date.now(), c.tz)
  })

export const releaseTable = createServerFn({ method: 'POST' })
  .validator(z.object({ tableId: z.string().min(1), bookingId: z.number().int(), seatedAt: z.number().int().nullable() }))
  .handler(async ({ data }) => {
    const c = ctx('releaseTable')
    return release(c.db, { tableId: data.tableId, bookingId: data.bookingId, seatedAt: data.seatedAt, userId: c.userId })
  })

export const searchCustomers = createServerFn({ method: 'GET' })
  .validator(z.object({ q: z.string().max(100) }))
  .handler(async ({ data }) => {
    const c = ctx('searchCustomers')
    return findCustomers(c.db, data.q)
  })

export const listReservations = createServerFn({ method: 'GET' })
  .validator(z.object({ date: z.string().optional() }))
  .handler(async ({ data }) => {
    const c = ctx('listReservations')
    return reservations.listReservations(c.db, data.date, Date.now(), c.tz)
  })

// Validation (with one message per field) is done by createReservation, which returns the result instead of throwing.
export const createReservation = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const c = ctx('createReservation')
    return reservations.createReservation(c.db, data, c.userId, Date.now(), c.tz)
  })

export const seatReservation = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('seatReservation')
    return reservations.seatReservation(c.db, { id: data.id, userId: c.userId }, Date.now(), c.tz)
  })

export const cancelReservation = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('cancelReservation')
    return reservations.cancelReservation(c.db, { id: data.id, userId: c.userId })
  })

// Field validation (with one message per field) is done by updateReservation: it returns the result instead of throwing.
export const updateReservation = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), edit: z.unknown() }))
  .handler(async ({ data }) => {
    const c = ctx('updateReservation')
    return reservations.updateReservation(c.db, data.id, data.edit, c.userId, Date.now(), c.tz)
  })

export const moveBooking = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), seatedAt: z.number().int().nullable(), tableId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const c = ctx('moveBooking')
    return reservations.moveBooking(c.db, { id: data.id, seatedAt: data.seatedAt, tableId: data.tableId, userId: c.userId })
  })

export const blockTable = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      tableId: z.string().min(1),
      reason: z.string().optional(),
      // Optional range, wall-clock in the restaurant's time zone.
      startDate: z.string().optional(),
      startTime: z.string().optional(),
      endDate: z.string().optional(),
      endTime: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const c = ctx('blockTable')
    return blocks.blockTable(c.db, { ...data, userId: c.userId }, Date.now(), c.tz)
  })

export const unblockTable = createServerFn({ method: 'POST' })
  .validator(z.object({ tableId: z.string().min(1), blockId: z.number().int().optional() }))
  .handler(async ({ data }) => {
    const c = ctx('unblockTable')
    return blocks.unblockTable(c.db, { tableId: data.tableId, blockId: data.blockId, userId: c.userId })
  })

export const getConfig = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getConfig')
  return { ...availability.getRules(c.db), stamps: availability.readStamps(c.db), timezone: c.tz }
})

// A settings write names the version of the section it read (`seen`): see config-version.ts.
const settingsSave = z.object({ seen: z.string(), form: z.unknown() })

// Validation (with one message per field) is done by saveSchedule and saveRules: they return the result instead of throwing.
export const saveSchedule = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveSchedule')
    const set = (data.form as { kind?: unknown } | null)?.kind === ScheduleKind.bookings ? 'bookings' : 'service'
    return ifUnchanged(data.seen, stampVersion(availability.readStamps(c.db)[set]), () => availability.saveSchedule(c.db, data.form, c.userId))
  })

export const saveRules = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveRules')
    return ifUnchanged(data.seen, stampVersion(availability.readStamps(c.db).rules), () => availability.saveRules(c.db, data.form, c.userId))
  })

// Date exceptions of the booking schedule; "today" is the one in the restaurant's time zone.
export const getExceptions = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getExceptions')
  const today = todayIn(c.tz)
  return { today, items: availability.listExceptions(c.db, today), version: exceptionsVersion(c.db, today) }
})

export const saveException = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveException')
    return ifUnchanged(data.seen, exceptionsVersion(c.db, data.seen), () => availability.saveException(c.db, data.form, c.userId, todayIn(c.tz)))
  })

export const deleteException = createServerFn({ method: 'POST' })
  .validator(z.object({ date: z.string(), seen: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteException')
    return ifUnchanged(data.seen, exceptionsVersion(c.db, data.seen), () => availability.deleteException(c.db, data.date, c.userId))
  })

// Rotation rules by party size and zone (and the zones for the selector).
export const getRotationRules = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getRotationRules')
  return { items: rotationRules.listRotationRules(c.db), zones: capacityLimits.listZones(c.db) }
})

export const saveRotationRule = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveRotationRule')
    return ifUnchanged(data.seen, rowVersion(rotationRules.listRotationRules(c.db)), () => rotationRules.saveRotationRule(c.db, data.form, c.userId))
  })

export const deleteRotationRule = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number(), seen: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteRotationRule')
    return ifUnchanged(data.seen, rowVersion(rotationRules.listRotationRules(c.db)), () => rotationRules.deleteRotationRule(c.db, data.id, c.userId))
  })

// Booking hours per zone (and the zones for the selector).
export const getZoneHours = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getZoneHours')
  return { items: zoneHours.listZoneHours(c.db), zones: capacityLimits.listZones(c.db) }
})

export const saveZoneHours = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveZoneHours')
    return ifUnchanged(data.seen, rowVersion(zoneHours.listZoneHours(c.db)), () => zoneHours.saveZoneHours(c.db, data.form, c.userId))
  })

export const deleteZoneHours = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number(), seen: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteZoneHours')
    return ifUnchanged(data.seen, rowVersion(zoneHours.listZoneHours(c.db)), () => zoneHours.deleteZoneHours(c.db, data.id, c.userId))
  })

// Public page section (docs/public-page.md). The restaurant is always the session's: no id or slug of the request is read.
export const getPublicProfile = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getPublicProfile')
  return publicProfile.getPublicProfile(platformDb(), c)
})

export const setPublicPage = createServerFn({ method: 'POST' })
  .validator(z.object({ on: z.boolean(), seen: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('setPublicPage')
    return publicProfile.setPublicPage(platformDb(), c, data)
  })

export const savePublicProfile = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('savePublicProfile')
    return ifUnchanged(data.seen, publicProfile.contactVersion(c.db), () => publicProfile.savePublicContact(c.db, data.form, c.userId))
  })

// Restaurant time zone so that tracking dates are shown in its time and not the browser's.
export const getTracking = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getTracking')
  return { timezone: c.tz, changes: listConfigLog(c.db), blocks: listBlockTracking(c.db) }
})

// --- Clientes ---
const filtersSchema = z.object({
  q: z.string().max(100),
  vip: z.enum(['all', 'vip', 'no']),
  email: z.enum(['all', 'with', 'without']),
  birthday: z.boolean(),
  blocked: z.enum(['all', 'blocked', 'no']),
  tag: z.number().int().nullable(),
  sort: z.enum(['name', 'bookings', 'last']),
  page: z.number(),
})

export const listCustomers = createServerFn({ method: 'GET' })
  .validator(filtersSchema)
  .handler(async ({ data }) => {
    const c = ctx('listCustomers')
    return customers.listCustomers(c.db, data as CustomerFilters, todayIn(c.tz))
  })

export const getCustomerSummary = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getCustomerSummary')
  return customers.customerSummary(c.db)
})

export const getCustomerDetail = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('getCustomerDetail')
    return customers.getCustomerDetail(c.db, data.id, todayIn(c.tz))
  })

// Validation (with one message per field) is done by createCustomer and updateCustomer: they return the result instead of throwing.
export const createCustomer = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const c = ctx('createCustomer')
    return customers.createCustomer(c.db, data, c.userId)
  })

export const updateCustomer = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), form: z.unknown() }))
  .handler(async ({ data }) => {
    const c = ctx('updateCustomer')
    return customers.updateCustomer(c.db, data.id, data.form, c.userId)
  })

export const setCustomerVip = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), vip: z.boolean() }))
  .handler(async ({ data }) => {
    const c = ctx('setCustomerVip')
    return customers.setCustomerVip(c.db, data.id, data.vip, c.userId)
  })

// Blacklist mark; the reason is validated by setCustomerBlocked, which returns the result instead of throwing.
export const setCustomerBlocked = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), blocked: z.boolean(), reason: z.string().optional() }))
  .handler(async ({ data }) => {
    const c = ctx('setCustomerBlocked')
    return customers.setCustomerBlocked(c.db, data.id, { blocked: data.blocked, reason: data.reason }, c.userId)
  })

// Customer tags: each operation returns the result (validation messages included) instead of throwing.
export const getTags = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getTags')
  return tags.listTags(c.db)
})

export const createTag = createServerFn({ method: 'POST' })
  .validator(z.object({ name: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('createTag')
    return tags.createTag(c.db, data)
  })

export const renameTag = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), name: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('renameTag')
    return tags.renameTag(c.db, data.id, { name: data.name })
  })

export const deleteTag = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteTag')
    return tags.deleteTag(c.db, data.id)
  })

export const setCustomerTags = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), tagIds: z.array(z.number().int()).max(MAX_TAGS) }))
  .handler(async ({ data }) => {
    const c = ctx('setCustomerTags')
    return customers.setCustomerTags(c.db, data.id, data.tagIds)
  })

// What the filter bar of /metrics needs, whatever the period.
export const getMetricYears = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getMetricYears')
  return { years: metricYears(c.db), today: todayIn(c.tz) }
})

export const getMetrics = createServerFn({ method: 'GET' })
  .validator(z.object({ year: z.number().optional(), from: z.string().optional(), to: z.string().optional() }))
  .handler(async ({ data }) => {
    const c = ctx('getMetrics')
    const period = resolvePeriod(data, todayIn(c.tz))
    return { period, ...getMetricRows(c.db, period, c.tz) }
  })

// The "Métricas QR" tab: its years, and the scans of a period (same rules as the bookings metrics).
export const getScanYears = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getScanYears')
  return { years: scanYears(c.db), today: todayIn(c.tz) }
})

export const getScanFigures = createServerFn({ method: 'GET' })
  .validator(z.object({ year: z.number().optional(), from: z.string().optional(), to: z.string().optional() }))
  .handler(async ({ data }) => {
    const c = ctx('getScanFigures')
    const today = todayIn(c.tz)
    const period = resolvePeriod(data, today)
    return { period, today, ...scanRows(c.db, period) }
  })

// The criteria arrive as they come from the URL: normalizeRecordFilters ignores each invalid value.
export const listReservationRecords = createServerFn({ method: 'GET' })
  .validator(z.record(z.string(), z.unknown()))
  .handler(async ({ data }) => {
    const c = ctx('listReservationRecords')
    return { ...reservationDatabase.listReservationRecords(c.db, normalizeRecordFilters(data), todayIn(c.tz)), timezone: c.tz }
  })

export const getRecordOptions = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getRecordOptions')
  return reservationDatabase.getRecordOptions(c.db)
})

// Capacity limits per time slot; "today" is the one in the restaurant's time zone.
export const getLimits = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('getLimits')
  const today = todayIn(c.tz)
  return { today, items: capacityLimits.listLimits(c.db, today), zones: capacityLimits.listZones(c.db), version: limitsVersion(c.db, today) }
})

export const saveLimit = createServerFn({ method: 'POST' })
  .validator(settingsSave)
  .handler(async ({ data }) => {
    const c = ctx('saveLimit')
    return ifUnchanged(data.seen, limitsVersion(c.db, data.seen), () => capacityLimits.saveLimit(c.db, data.form, c.userId, todayIn(c.tz)))
  })

export const deleteLimit = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number(), seen: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteLimit')
    return ifUnchanged(data.seen, limitsVersion(c.db, data.seen), () => capacityLimits.deleteLimit(c.db, data.id, c.userId))
  })

// Undoes seating, a walk-in or a recent release depending on the booking's state (see src/lib/undo.ts).
export const undoBooking = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number(), seatedAt: z.number().int().nullable(), action: z.enum(['seat', 'walkin', 'release']) }))
  .handler(async ({ data }) => {
    const c = ctx('undoBooking')
    return undo.undoBooking(c.db, { id: data.id, seatedAt: data.seatedAt, action: data.action, userId: c.userId })
  })

export const listSessions = createServerFn({ method: 'GET' }).handler(async () => {
  const c = ctx('listSessions')
  return sessions.listSessions(platformDb(), c)
})

export const closeSession = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(64) }))
  .handler(async ({ data }) => {
    const c = ctx('closeSession')
    return sessions.closeSession(platformDb(), c, data.id)
  })

// --- Events (the calendar; `./events` is the live channel) ---
export const getCalendarEvents = createServerFn({ method: 'GET' })
  .validator(z.record(z.string(), z.unknown()))
  .handler(async ({ data }) => {
    const c = ctx('getCalendarEvents')
    const now = Date.now()
    return calendarEvents.getCalendarEvents(c.db, eventsSearchSchema.parse(data), todayIn(c.tz, now), timeIn(c.tz, now))
  })

// Validation (with one message per field) is done by createCalendarEvent and updateCalendarEvent: they return the result instead of throwing.
export const createCalendarEvent = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const c = ctx('createCalendarEvent')
    return calendarEvents.createCalendarEvent(c.db, data, c.userId, todayIn(c.tz))
  })

export const updateCalendarEvent = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), version: z.number().int(), form: z.unknown() }))
  .handler(async ({ data }) => {
    const c = ctx('updateCalendarEvent')
    return calendarEvents.updateCalendarEvent(c.db, data.id, data.version, data.form, c.userId, todayIn(c.tz))
  })

// --- Surveys (administrators) ---
export const listSurveys = createServerFn({ method: 'GET' })
  // `keep` and `ahead` are the screen's own: never part of the address, and refused rather than dropped when wrong.
  .validator(surveysSearchSchema.extend({ keep: z.array(z.number().int().positive()).max(KEPT_MAX).optional(), ahead: z.boolean().optional() }))
  .handler(async ({ data }) => {
    let c
    try {
      c = ctx('listSurveys')
    } catch (err) {
      // Asked along with the check, which says by itself that the session is over: an ordinary answer, not a failure to log.
      if (data.ahead && err instanceof Error && err.message === ERR_UNAUTHENTICATED) return null
      throw err
    }
    // Whose list this is: the screen keeps nothing of one account for another.
    return { ...surveyList.listSurveys(c.db, data, c.tz), account: accountKey(c.tenantId, c.userId) }
  })

export const getSurveyMetrics = createServerFn({ method: 'GET' })
  .validator(surveysSearchSchema)
  .handler(async ({ data }) => {
    try {
      const c = ctx('getSurveyMetrics') // inside: a session that ended since the route's guard is a failed load too
      return surveyMetrics.getSurveyMetrics(c.db, data, c.tz)
    } catch (err) {
      setResponseStatus(500) // the screen catches this to keep its tabs, so the page would answer 200
      throw err
    }
  })

export const setSurveyStatus = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), status: z.enum(SURVEY_STATUSES), seen: z.enum(SURVEY_STATUSES) }))
  .handler(async ({ data }) => {
    const c = ctx('setSurveyStatus')
    return surveyList.setSurveyStatus(c.db, { ...data, userId: c.userId })
  })

// The text is checked by addSurveyComment, which returns the field's message instead of throwing.
export const addSurveyComment = createServerFn({ method: 'POST' })
  .validator(z.object({ surveyId: z.number().int(), text: z.string() }))
  .handler(async ({ data }) => {
    const c = ctx('addSurveyComment')
    return surveyList.addSurveyComment(c.db, { ...data, userId: c.userId })
  })

export const deleteSurveyComment = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => {
    const c = ctx('deleteSurveyComment')
    return surveyList.deleteSurveyComment(c.db, { id: data.id, userId: c.userId })
  })
