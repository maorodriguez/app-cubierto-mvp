import { Outlet, useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { Role } from '../lib/permissions'
import { logout, setAppearance, setLocale } from '../server/api'
import type { Appearance } from '../themes/cookies'
import type { Locale } from '../i18n/core'
import { ChangePasswordDialog } from './change-password-dialog'
import { LiveProvider } from './live'
import { NotificationPanel, useNotifications } from './notifications'
import { Rail } from './rail'
import { TabBar } from './tab-bar'
import { Topbar } from './topbar'
import { useSignOut } from './use-sign-out'
import { yesNoAnswer } from '../lib/save-answer'

function ShellFrame({ email, restaurant, role }: { email: string; restaurant: string; role: Role }) {
  const navigate = useNavigate()
  const router = useRouter()
  const notifications = useNotifications()
  const [changingPassword, setChangingPassword] = useState(false)

  const onChooseLocale = (locale: Locale) => setLocale({ data: { locale } })
  // The whole look is saved, then the page data is refreshed so the next navigation shows what was saved.
  const onChooseAppearance = async (look: Appearance) => {
    const res = yesNoAnswer(await setAppearance({ data: look }))
    await router.invalidate()
    return res
  }

  const { press: onLogout, notice } = useSignOut(logout, async () => {
    await router.invalidate()
    navigate({ to: '/login' })
  })

  return (
    <div className="flex min-h-screen flex-col md:pl-14">
      <Rail role={role} onLogout={onLogout} />
      <Topbar email={email} restaurant={restaurant} unseen={notifications.unseen} onOpenNotifications={notifications.openPanel} onLogout={onLogout} onChangePassword={() => setChangingPassword(true)} onChooseLocale={onChooseLocale} onChooseAppearance={onChooseAppearance} />
      <main className="flex-1 pb-6">
        <Outlet />
      </main>
      <TabBar underNotice={!!notice} role={role} onLogout={onLogout} onChooseLocale={onChooseLocale} onChooseAppearance={onChooseAppearance} />
      {notice}
      <NotificationPanel items={notifications.items} open={notifications.open} onClose={notifications.closePanel} />
      {changingPassword && <ChangePasswordDialog email={email} onClose={() => setChangingPassword(false)} />}
    </div>
  )
}

export function Shell({ email, restaurant, role }: { email: string; restaurant: string; role: Role }) {
  return (
    <LiveProvider>
      <ShellFrame email={email} restaurant={restaurant} role={role} />
    </LiveProvider>
  )
}
