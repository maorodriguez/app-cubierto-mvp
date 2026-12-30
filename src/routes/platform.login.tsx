import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { getPlatformMe, platformLogin } from '../server/platform-api'
import { useT } from '../i18n/react'
import { authButton, authCard, authField, loginRejection } from '../components/auth-form'
import { msg } from '../i18n/core'
import { saveAnswer } from '../lib/save-answer'

export const Route = createFileRoute('/platform/login')({
  // With a platform session, straight to the panel.
  beforeLoad: async () => {
    if (await getPlatformMe()) throw redirect({ to: '/platform' })
  },
  component: PlatformLogin,
})

function PlatformLogin() {
  const navigate = useNavigate()
  const { t, tr } = useT()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError(null)
    try {
      const res = saveAnswer(await platformLogin({ data: { email: String(form.get('email')), password: String(form.get('password')) } }))
      if (res.ok) await navigate({ to: '/platform' })
      else setError(tr(res.error))
    } catch (err) {
      setError(tr(loginRejection(err) ?? msg('settings.failed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <form method="post" onSubmit={onSubmit} className={authCard} data-testid="platform-login">
        <h1 className="text-xl font-semibold">{t('login.platformTitle')}</h1>
        <input name="email" type="email" required autoComplete="username" placeholder={t('login.email')} aria-label={t('login.email')} className={authField} data-testid="platform-email" />
        <input name="password" type="password" required autoComplete="current-password" placeholder={t('login.password')} aria-label={t('login.password')} className={authField} data-testid="platform-password" />
        {error && (
          <p role="alert" className="text-sm text-cancelada" data-testid="platform-login-error">
            {error}
          </p>
        )}
        <button disabled={busy} className={authButton} data-testid="platform-submit">
          {t('login.submit')}
        </button>
      </form>
    </main>
  )
}
