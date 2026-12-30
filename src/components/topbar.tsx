import { useRouterState } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { initials } from '../lib/text'
import { useLive } from './live'
import { titleKeyFor } from './nav'
import { NotificationBell } from './notifications'
import { useDismiss, useHeightVar } from './use-dismiss'
import { LocaleSwitch } from './locale-switch'
import { AppearanceSwitch } from './appearance-switch'
import type { Appearance } from '../themes/cookies'
import { useT } from '../i18n/react'
import type { Locale } from '../i18n/core'

type Props = { email: string; restaurant: string; unseen: number; onOpenNotifications: () => void; onLogout: () => void; onChangePassword: () => void; onChooseLocale: (locale: Locale) => Promise<unknown>; onChooseAppearance: (look: Appearance) => Promise<unknown> }

export function Topbar({ email, restaurant, unseen, onOpenNotifications, onLogout, onChangePassword, onChooseLocale, onChooseAppearance }: Props) {
  const { t } = useT()
  const { connected } = useLive()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const titleKey = titleKeyFor(pathname)
  const [menu, setMenu] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(menu, ref, () => setMenu(false))
  const avatar = useRef<HTMLButtonElement>(null)
  // The bar grows when its content wraps; the profile menu and the rows that stick below it (settings) read its height from here.
  const header = useRef<HTMLElement>(null)
  useHeightVar(header, '--topbar-height')

  return (
    <header ref={header} className="sticky top-0 z-10 flex min-h-16 flex-wrap items-center gap-3 bg-background/90 px-4 py-1 backdrop-blur">
      {/* When the title and the state do not fit on one line, the state drops under the title instead of cutting it. */}
      <div className="flex flex-1 flex-wrap items-center gap-x-3">
        <h1 className="grow text-xl font-semibold" data-testid="page-title">
          {titleKey ? t(titleKey) : ''}
        </h1>
        <span className="hidden max-w-48 truncate text-sm text-muted md:block" data-testid="restaurant-name">
          {restaurant}
        </span>
        <span
          data-testid="connection"
          role="status"
          className={`flex items-center gap-1.5 text-sm ${connected ? 'text-sentada' : 'text-muted'}`}
        >
          <span aria-hidden="true" className={`size-2 rounded-full ${connected ? 'bg-sentada' : 'bg-libre'}`} />
          {connected ? t('shell.live') : t('shell.offline')}
        </span>
      </div>
      <div className="ml-auto flex items-center gap-3">
        <NotificationBell unseen={unseen} onOpen={onOpenNotifications} />
        <div ref={ref} className="relative">
          <button
            ref={avatar}
            type="button"
            onClick={() => setMenu((v) => !v)}
            aria-label={t('shell.profile')}
            aria-expanded={menu}
            aria-haspopup="dialog"
            className="touch-target grid place-items-center rounded-full bg-primary text-xs font-semibold text-on-primary"
          >
            {initials(email)}
          </button>
          {/* Ends above the bottom edge and above the phone tab bar (z-30), which paints over this z-10 header. */}
          {menu && (
            <div role="dialog" aria-label={t('shell.profile')} className="absolute right-0 top-full z-30 mt-2 max-h-[calc(100dvh-var(--topbar-height,4rem)-var(--tabbar-height,0px)-0.5rem)] w-72 max-w-[calc(100vw-2rem)] scroll-py-2 overflow-y-auto overscroll-contain rounded-card bg-surface p-2 shadow-overlay">
              <p className="truncate px-3 pt-2 text-sm font-semibold" data-testid="profile-restaurant">{restaurant}</p>
              <p className="truncate px-3 pb-2 text-sm text-muted" data-testid="profile-email">{email}</p>
              <div className="px-1 pb-2">
                <LocaleSwitch persist={onChooseLocale} />
              </div>
              <div className="px-1 pb-2">
                <AppearanceSwitch persist={onChooseAppearance} />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMenu(false)
                  avatar.current?.focus() // the dialog returns the focus here: this line is gone by then
                  onChangePassword()
                }}
                className="touch-target w-full rounded-control px-3 text-left text-sm hover:bg-ink/5"
              >
                {t('recovery.reset.submit')}
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="touch-target w-full rounded-control px-3 text-left text-sm hover:bg-ink/5"
              >
                {t('shell.logout')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
