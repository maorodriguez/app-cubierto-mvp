import { Outlet, createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { getPlatformMe, platformLogout, setPlatformAppearance, setPlatformLocale } from '../server/platform-api'
import { AppearanceSwitch } from '../components/appearance-switch'
import type { Appearance } from '../themes/cookies'
import { useRef, useState } from 'react'
import { LocaleSwitch } from '../components/locale-switch'
import { useDismiss } from '../components/use-dismiss'
import { useSignOut } from '../components/use-sign-out'
import { useDrawnAccount } from '../components/use-drawn-account'
import { useT } from '../i18n/react'
import type { Locale } from '../i18n/core'
import { yesNoAnswer } from '../lib/save-answer'

// Pathless layout: every /platform screen requires a super-administrator session (own cookie, distinct from the restaurants').
export const Route = createFileRoute('/_platform')({
  beforeLoad: async () => {
    const admin = await getPlatformMe()
    if (!admin) throw redirect({ to: '/platform/login' })
    return { admin }
  },
  component: PlatformLayout,
})

function PlatformLayout() {
  const { admin } = Route.useRouteContext()
  const navigate = useNavigate()
  const router = useRouter()
  const [panel, setPanel] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useDismiss(panel, panelRef, () => setPanel(false))
  const { t } = useT()
  const { press, notice } = useSignOut(platformLogout, () => navigate({ to: '/platform/login' }), 'absolute inset-x-3 top-full mt-2')
  if (useDrawnAccount(admin.account)) return null
  return (
    <div className="min-h-screen bg-background">
      <header className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line bg-surface px-4 py-2">
        <p className="min-w-0 flex-1 basis-32 truncate text-sm font-medium" data-testid="platform-admin-email">
          {admin.email}
        </p>
        <LocaleSwitch persist={(locale: Locale) => setPlatformLocale({ data: { locale } })} className="ml-auto" />
        <div ref={panelRef} className="ml-auto" data-testid="platform-appearance">
          <button
            type="button"
            aria-expanded={panel}
            aria-haspopup="dialog"
            onClick={() => setPanel((v) => !v)}
            className="touch-target flex items-center rounded-control px-3 text-sm hover:bg-ink/5"
          >
            {t('appearance.label')}
          </button>
          {panel && (
            <div role="dialog" aria-label={t('appearance.label')} className="absolute right-4 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-card bg-surface p-2 shadow-overlay">
              <AppearanceSwitch
                persist={async (look: Appearance) => {
                  const res = yesNoAnswer(await setPlatformAppearance({ data: look }))
                  await router.invalidate()
                  return res
                }}
              />
            </div>
          )}
        </div>
        <button
          type="button"
          data-testid="platform-logout"
          onClick={press}
          className="touch-target rounded-control px-4 text-sm font-medium hover:bg-ink/5"
        >
          {t('platform.logout')}
        </button>
        {notice}
      </header>
      <Outlet />
    </div>
  )
}
