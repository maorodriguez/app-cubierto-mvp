import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { login } from '../server/api'
import { useT } from '../i18n/react'
import { authButton, authCard, authField, loginRejection } from '../components/auth-form'
import { msg } from '../i18n/core'
import { saveAnswer } from '../lib/save-answer'

export const Route = createFileRoute('/login')({ component: Login })

function Login() {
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
      const res = saveAnswer(await login({ data: { email: String(form.get('email')), password: String(form.get('password')) } }))
      if (res.ok) await navigate({ to: '/reservations' })
      else setError(tr(res.error))
    } catch (err) {
      setError(tr(loginRejection(err) ?? msg('settings.failed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen grid place-items-center p-4">
      <form method="post" onSubmit={onSubmit} className={authCard}>
        <h1 className="text-xl font-semibold">{t('login.title')}</h1>
        <input name="email" type="email" required autoComplete="username" aria-label={t('login.email')} placeholder={t('login.email')} className={authField} />
        <input name="password" type="password" required autoComplete="current-password" aria-label={t('login.password')} aria-invalid={error ? true : undefined} aria-describedby={error ? 'login-error' : undefined} placeholder={t('login.password')} className={authField} />
        <p id="login-error" role="alert" className="text-sm text-cancelada empty:m-0">
          {error}
        </p>
        <button disabled={busy} className={authButton}>{t('login.submit')}</button>
        <Link to="/forgot-password" className="block text-center text-sm text-primary underline">
          {t('recovery.link')}
        </Link>
      </form>
    </main>
  )
}
