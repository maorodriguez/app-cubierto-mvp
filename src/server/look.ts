import { SIGNED_OUT_LOCALE, type Locale } from '../i18n/core.ts'
import { detectAppearance, type Appearance } from '../themes/cookies.ts'

// Which session decides the language and the look of a page. The pages of the platform use the platform administrator's,
// the pages of a restaurant use the restaurant user's; without a scope (sign-in pages, old callers) the restaurant comes first.
export type Scope = 'tenant' | 'platform'

type Inputs<T> = { tenant: T | null; platform: T | null; scope?: Scope }

function pick<T>(i: Inputs<T>): T | null {
  if (i.scope === 'platform') return i.platform
  if (i.scope === 'tenant') return i.tenant
  return i.tenant ?? i.platform
}

// The signed-in person's own language, else English (signed-out pages ignore the cookie and the browser language).
export function resolveLocale(i: Inputs<{ locale: Locale }>): Locale {
  return pick(i)?.locale ?? SIGNED_OUT_LOCALE
}

// The signed-in person's own look, else the cookies, else the defaults.
export function resolveAppearance(i: Inputs<Appearance> & { cookie?: string | null }): Appearance {
  const own = pick(i)
  return own ? { theme: own.theme, mode: own.mode } : detectAppearance(i.cookie)
}
