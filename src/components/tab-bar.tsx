import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { IconExitFullscreen, IconFullscreen, IconMore, IconPower } from './icons'
import type { Role } from '../lib/permissions'
import { layoutFor } from './nav'
import { useDismiss, useFullscreen, useHeightVar } from './use-dismiss'
import { LocaleSwitch } from './locale-switch'
import { AppearanceSwitch } from './appearance-switch'
import type { Appearance } from '../themes/cookies'
import { useT } from '../i18n/react'
import type { Locale } from '../i18n/core'

const tabClass = 'touch-target flex flex-auto flex-col items-center justify-center gap-0.5 px-0.5 text-center text-xs text-muted'
const rowClass = 'touch-target flex w-full items-center gap-3 rounded-control px-3 text-left text-sm hover:bg-ink/5'

export function TabBar({ role, onLogout, onChooseLocale, onChooseAppearance, underNotice }: { underNotice?: boolean; role: Role; onLogout: () => void; onChooseLocale: (locale: Locale) => Promise<unknown>; onChooseAppearance: (look: Appearance) => Promise<unknown> }) {
  const { t } = useT()
  const { tabs, more: rest } = layoutFor(role)
  const [more, setMore] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { full, toggle } = useFullscreen()
  useDismiss(more, ref, () => setMore(false))
  // One row or two; the "Más" sheet and the profile menu end above the height published here.
  useHeightVar(ref, '--tabbar-height')

  return (
    <div ref={ref} className="sticky bottom-0 z-30 md:hidden">
      {/* Shorter while the sign-out notice hangs at the top, so that nothing of the sheet is under it. */}
      {more && (
        <div role="dialog" aria-label={t('shell.more')} className={`${underNotice ? 'max-h-[calc(100dvh-var(--tabbar-height,0px)-4.5rem)]' : 'max-h-[calc(100dvh-var(--tabbar-height,0px)-1rem)]'} absolute inset-x-3 bottom-full z-30 mb-2 scroll-py-2 overflow-y-auto overscroll-contain rounded-card bg-surface p-2 shadow-overlay`}>
          {rest.map(({ key, labelKey, to, icon: Icon }) => (
            <Link key={key} to={to} onClick={() => setMore(false)} className={rowClass}>
              <Icon />
              {t(labelKey)}
            </Link>
          ))}
          <div className="px-1 pb-1">
            <LocaleSwitch persist={onChooseLocale} />
          </div>
          <div className="px-1 pb-1">
            <AppearanceSwitch persist={onChooseAppearance} />
          </div>
          <button type="button" onClick={() => { toggle(); setMore(false) }} className={rowClass}>
            {full ? <IconExitFullscreen /> : <IconFullscreen />}
            {t('shell.fullscreen')}
          </button>
          <button type="button" onClick={onLogout} className={rowClass}>
            <IconPower />
            {t('shell.logout')}
          </button>
        </div>
      )}
      <nav aria-label={t('shell.mainNav')} className="flex flex-wrap bg-surface pb-[env(safe-area-inset-bottom)]">
        {tabs.map(({ key, labelKey, to, icon: Icon }) => (
          <Link key={key} to={to} aria-label={t(labelKey)} className={tabClass} activeProps={{ className: '!text-ink font-medium', 'aria-current': 'page' }}>
            <Icon width={22} height={22} />
            <span className="max-w-full">{t(labelKey)}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-haspopup="dialog" aria-label={t('shell.more')} className={tabClass}>
          <IconMore />
          <span className="max-w-full">{t('shell.more')}</span>
        </button>
      </nav>
    </div>
  )
}
