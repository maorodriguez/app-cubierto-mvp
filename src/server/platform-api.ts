import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, getRequestHeader, getRequestIP, setCookie } from '@tanstack/react-start/server'
import { z } from 'zod'
import { accountRefusal, adminAccountKey, endPlatformSessions, isOtherAdminCookie, platformContext, signOutAnswer, tryPlatformContext } from './context'
import { platformDb } from './platform-db'
import { clientIp, guardedLogin, platformThrottle, rejection } from './login-throttle'
import * as ops from './platform-ops'
import { PLATFORM_COOKIE, sessionCookieOptions } from './session'
import { TenantStatus } from '../lib/stored-values.ts'
import { ACCOUNT_HEADER } from '../lib/screen-account.ts'
import { LOCALES } from '../i18n/core.ts'
import { setAdminLocale } from './locale.ts'
import { setAdminAppearance } from './appearance.ts'
import { MODES, THEMES } from '../themes/themes.ts'
import { MODE_COOKIE, THEME_COOKIE } from '../themes/cookies.ts'

// Platform facade: each function reads the `platform_session` cookie and delegates to platform-ops, which requires the session.
// Every function that acts on the session reads its token here: refused, before anything is read or written, when the screen shows another
// administrator than the cookie's by now.
function token() {
  const value = getCookie(PLATFORM_COOKIE)
  if (isOtherAdminCookie(value, getRequestHeader(ACCOUNT_HEADER))) throw accountRefusal()
  return value
}

// Never refused: it is how the screen learns whose it is.
export const getPlatformMe = createServerFn({ method: 'GET' }).handler(async () => {
  const c = tryPlatformContext(platformDb(), getCookie(PLATFORM_COOKIE))
  return c ? { id: c.adminId, account: adminAccountKey(c.adminId), email: c.email, locale: c.locale, theme: c.theme, mode: c.mode } : null
})

export const platformLogin = createServerFn({ method: 'POST' })
  .validator(z.object({ email: z.string().min(1), password: z.string().min(1) }))
  .handler(async ({ data }) => {
    const g = guardedLogin(platformThrottle, data, clientIp(getRequestHeader('x-forwarded-for'), getRequestIP()), () => ops.platformLoginOp(platformDb(), data))
    if (g.blocked) throw rejection(g) // 400 over-long input / 429 + Retry-After, before any hashing
    const res = g.result
    if (!res.ok) return { ok: false as const, error: res.error }
    setCookie(PLATFORM_COOKIE, res.token, sessionCookieOptions())
    const me = tryPlatformContext(platformDb(), res.token)
    if (me) {
      setCookie(THEME_COOKIE, me.theme, { sameSite: 'lax', path: '/', maxAge: 31536000 })
      setCookie(MODE_COOKIE, me.mode, { sameSite: 'lax', path: '/', maxAge: 31536000 })
    }
    return { ok: true as const, locale: me?.locale }
  })

// Own language only: the signed-in platform administrator.
export const setPlatformLocale = createServerFn({ method: 'POST' })
  .validator(z.object({ locale: z.enum(LOCALES) }))
  .handler(async ({ data }) => {
    const c = platformContext(platformDb(), token())
    return { ok: setAdminLocale(platformDb(), c.adminId, data.locale) }
  })

// Own appearance only: the signed-in platform administrator.
export const setPlatformAppearance = createServerFn({ method: 'POST' })
  .validator(z.object({ theme: z.enum(THEMES).optional(), mode: z.enum(MODES).optional() }))
  .handler(async ({ data }) => {
    const c = platformContext(platformDb(), token())
    return { ok: setAdminAppearance(platformDb(), c.adminId, data) }
  })

export const platformLogout = createServerFn({ method: 'POST' }).handler(async () => {
  const recorded = endPlatformSessions(platformDb(), token())
  return signOutAnswer(recorded, () => deleteCookie(PLATFORM_COOKIE, { path: '/' }))
})

export const getTenants = createServerFn({ method: 'GET' }).handler(async () => ops.tenantsListOp(platformDb(), token()))

// Validation (with one message per field) is done by the business functions: they return the result instead of throwing.
export const createTenantFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => ops.tenantCreateOp(platformDb(), token(), data))

export const createDemoDataFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => ops.demoDataCreateOp(platformDb(), token(), data))

export const updateTenantFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), form: z.unknown() }))
  .handler(async ({ data }) => ops.tenantUpdateOp(platformDb(), token(), data.id, data.form))

export const setTenantStatusFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), status: z.enum([TenantStatus.active, TenantStatus.suspended]) }))
  .handler(async ({ data }) => ops.tenantStatusOp(platformDb(), token(), data.id, data.status))

export const deleteTenantFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int(), form: z.unknown().optional() }))
  .handler(async ({ data }) => ops.tenantDeleteOp(platformDb(), token(), data.id, data.form))

export const restoreTenantFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => ops.tenantRestoreOp(platformDb(), token(), data.id))

export const getTenantDetail = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.number().int() }))
  .handler(async ({ data }) => ops.tenantDetailOp(platformDb(), token(), data.id))

export const createTenantUser = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), form: z.unknown() }))
  .handler(async ({ data }) => ops.userCreateOp(platformDb(), token(), data.tenantId, data.form))

export const setTenantUserRole = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), userId: z.number().int(), role: z.unknown() }))
  .handler(async ({ data }) => ops.userRoleOp(platformDb(), token(), data.tenantId, data.userId, data.role))

export const setTenantUserActive = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), userId: z.number().int(), active: z.boolean() }))
  .handler(async ({ data }) => ops.userActiveOp(platformDb(), token(), data.tenantId, data.userId, data.active))

export const resetTenantUserPassword = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), userId: z.number().int(), password: z.unknown() }))
  .handler(async ({ data }) => ops.userPasswordOp(platformDb(), token(), data.tenantId, data.userId, data.password))

export const deleteTenantUser = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), userId: z.number().int() }))
  .handler(async ({ data }) => ops.userDeleteOp(platformDb(), token(), data.tenantId, data.userId))

export const restoreTenantUser = createServerFn({ method: 'POST' })
  .validator(z.object({ tenantId: z.number().int(), userId: z.number().int() }))
  .handler(async ({ data }) => ops.userRestoreOp(platformDb(), token(), data.tenantId, data.userId))
