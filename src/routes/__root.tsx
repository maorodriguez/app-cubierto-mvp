/// <reference types="vite/client" />
import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { LocaleProvider } from '../i18n/react'
import { DEFAULT_LOCALE, type Locale } from '../i18n/core'
import { AppearanceProvider, useAppearanceState } from '../themes/react'
import { DEFAULT_APPEARANCE, type Appearance } from '../themes/cookies'
import { getAppearance, getLocale, type getMe } from '../server/api'
import { newRootLoad, rootLoads, takeChecked } from '../lib/checked-user'
import { isPlatformPath, isPublicPath } from '../lib/not-found'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  // The language and the look of whoever is looking (their account, else English for the language and cookies for the look, else the defaults) decide the
  // first paint, so there is no flash of another language or theme.
  beforeLoad: async ({ location }) => {
    // The loads the browser asks for are numbered, to tell whether an answer is older than a language chosen on screen. The server
    // render counts as 0. The check's answer is taken first: this load is newer than it.
    const { user: checked, ahead } = takeChecked<Extract<Awaited<ReturnType<typeof getMe>>, { account: string }>>() ?? {}
    const load = typeof window === 'undefined' ? 0 : newRootLoad()
    // The pages for diners are the same for everyone: no session, cookie or browser language is read.
    if (isPublicPath(location.pathname)) return { locale: DEFAULT_LOCALE, appearance: DEFAULT_APPEARANCE, load }
    // The pages of the platform use the platform administrator's language and look, even with a restaurant session open too.
    const scope = isPlatformPath(location.pathname) ? ('platform' as const) : ('tenant' as const)
    if (checked && scope === 'tenant') return { locale: checked.locale as Locale, appearance: { theme: checked.theme, mode: checked.mode } as Appearance, load, checked, ahead }
    const [locale, appearance] = await Promise.all([getLocale({ data: { scope } }), getAppearance({ data: { scope } })])
    return { locale: locale as Locale, appearance: appearance as Appearance, load }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Cubierto' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  // The document is a shell so that the root's own failure (the server cannot be reached) still has styles and a language.
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: ReactNode }) {
  const context = Route.useRouteContext()
  // When the root itself fails there is no server value: keep the last one seen.
  const last = useRef({ locale: DEFAULT_LOCALE, appearance: DEFAULT_APPEARANCE, load: 0 })
  if (context.locale) last.current = context
  const { locale: fromServer, appearance: appearanceFromServer, load } = last.current
  // A language chosen on screen applies at once and holds against every answer asked before it was saved (before it was chosen, with
  // nothing to save): a page that was still loading, or the last one seen while the root fails. The first answer asked afterwards wins
  // (the account's language, or English when signed out).
  const [chosen, setChosen] = useState<{ locale: Locale; loads: number } | null>(null)
  const choose = useCallback((locale: Locale, saving?: Promise<unknown>) => {
    const choice = { locale, loads: saving ? Infinity : rootLoads() }
    setChosen(choice)
    const landed = () => {
      const asked = rootLoads() // as of now: React may run the update later
      setChosen((current) => (current === choice ? { ...choice, loads: asked } : current))
    }
    saving?.then(landed, landed) // a failed save too: the next load shows what the account kept
  }, [])
  const locale = chosen && load <= chosen.loads ? chosen.locale : fromServer
  const { look, value: appearanceValue } = useAppearanceState(appearanceFromServer)
  return (
    <html lang={locale} data-theme={look.theme} data-mode={look.mode === 'system' ? undefined : look.mode}>
      <head>
        <HeadContent />
      </head>
      <body className="bg-background text-ink antialiased">
        <LocaleProvider locale={locale} setLocale={choose}>
          <AppearanceProvider value={appearanceValue}>
            {children}
          </AppearanceProvider>
        </LocaleProvider>
        <Scripts />
      </body>
    </html>
  )
}
