import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { requestPasswordReset } from '../server/api'
import { useT } from '../i18n/react'
import { authButton, authCard, authField, loginRejection } from '../components/auth-form'
import { msg } from '../i18n/core'
import { saveAnswer } from '../lib/save-answer'

export const Route = createFileRoute('/forgot-password')({ component: ForgotPassword })

function ForgotPassword() {
  const { t, tr } = useT()
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = saveAnswer(await requestPasswordReset({ data: { email: String(new FormData(e.currentTarget).get('email')) } }))
      if (!res.ok) throw new Error('refused')
    } catch (err) {
      const refused = loginRejection(err)
      // The IP limit (429) does not depend on the email, so saying it reveals nothing; nothing was sent. Anything else is no answer of
      // the server's, the same for every email, so it reveals nothing either.
      setError(refused?.key === 'error.auth.throttled' ? tr(msg('error.recovery.throttled', refused.params)) : t('settings.failed'))
      setBusy(false)
      return
    }
    setSent(true)
  }

  return (
    <main className="min-h-screen grid place-items-center p-4">
      <form method="post" onSubmit={onSubmit} className={authCard}>
        <h1 className="text-xl font-semibold">{t('recovery.forgot.title')}</h1>
        <p role="status" className="text-sm empty:m-0">
          {sent ? t('recovery.forgot.sent') : ''}
        </p>
        {sent ? null : (
          <>
            <p className="text-sm text-muted">{t('recovery.forgot.intro')}</p>
            <input name="email" type="email" required autoComplete="email" aria-label={t('login.email')} placeholder={t('login.email')} className={authField} />
            <p role="alert" className="text-sm text-cancelada empty:m-0">
              {error}
            </p>
            <button disabled={busy} className={authButton}>
              {t('recovery.forgot.submit')}
            </button>
          </>
        )}
        <Link to="/login" className="block text-center text-sm text-primary underline">
          {t('recovery.back')}
        </Link>
      </form>
    </main>
  )
}
