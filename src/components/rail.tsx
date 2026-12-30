import { Link } from '@tanstack/react-router'
import { IconExitFullscreen, IconFullscreen, IconPower } from './icons'
import type { Role } from '../lib/permissions'
import { navFor } from './nav'
import { useFullscreen } from './use-dismiss'
import { useT } from '../i18n/react'

const itemClass =
  'touch-target group relative grid place-items-center rounded-control text-muted transition-colors hover:bg-ink/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary'

// In a window too short for every button (a phone on its side, large text) the rail scrolls, and its tips, which the scroll box would
// cut, go. The limit is the height of nine buttons (44px, or the icon when the text is larger still), eight gaps and the padding.
function Tip({ children }: { children: string }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full z-30 ml-2 whitespace-nowrap rounded-control bg-primary px-2.5 py-1.5 text-xs text-on-primary opacity-0 shadow-overlay transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(max-height:calc(9*max(44px,1.25rem)+3.5rem+8px))]:hidden"
    >
      {children}
    </span>
  )
}

export function Rail({ role, onLogout }: { role: Role; onLogout: () => void }) {
  const { t } = useT()
  const { full, toggle } = useFullscreen()
  return (
    <nav
      aria-label={t('shell.mainNav')}
      className="fixed inset-y-0 left-0 z-20 hidden w-14 flex-col items-center gap-1 bg-surface py-3 md:flex [@media(max-height:calc(9*max(44px,1.25rem)+3.5rem+8px))]:overflow-y-auto [@media(max-height:calc(9*max(44px,1.25rem)+3.5rem+8px))]:[scrollbar-width:thin]"
    >
      {navFor(role).map(({ key, labelKey, to, icon: Icon }) => (
        <Link
          key={key}
          to={to}
          aria-label={t(labelKey)}
          className={itemClass}
          activeProps={{ className: 'bg-ink/5 !text-ink', 'aria-current': 'page' }}
        >
          <Icon />
          <Tip>{t(labelKey)}</Tip>
        </Link>
      ))}
      <div className="mt-auto flex flex-col gap-1">
        <button type="button" onClick={toggle} aria-label={t('shell.fullscreen')} aria-pressed={full} className={itemClass}>
          {full ? <IconExitFullscreen /> : <IconFullscreen />}
          <Tip>{t('shell.fullscreen')}</Tip>
        </button>
        <button type="button" onClick={onLogout} aria-label={t('shell.logout')} className={itemClass}>
          <IconPower />
          <Tip>{t('shell.logout')}</Tip>
        </button>
      </div>
    </nav>
  )
}
