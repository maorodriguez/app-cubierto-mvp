import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { getResetLinkStatus, resetPasswordWithToken } from '../server/api'
import { useT } from '../i18n/react'
import { authButton, authCard, authField } from '../components/auth-form'
import { saveAnswer } from '../lib/save-answer'

export const Route = createFileRoute('/reset-password')({
  validateSearch: z.object({ token: z.string().catch('') }),
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: ({ deps }) => getResetLinkStatus({ data: { token: deps.token } }),
  component: ResetPassword,
})

function ResetPassword() {
  const { token } = Route.useSearch()
  const { valid } = Route.useLoaderData()
  const { t, tr } = useT()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const password = String(form.get('password'))
    if (password !== String(form.get('confirm'))) return setError(t('recovery.reset.mismatch'))
    setBusy(true)
    try {
      const res = saveAnswer(await resetPasswordWithToken({ data: { token, password } }))
      if (res.ok) setDone(true)
      else setError(tr(res.fields?.password ?? res.error))
    } catch {
      setError(t('settings.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen grid place-items-center p-4">
      <form method="post" onSubmit={onSubmit} className={authCard}>
        <h1 className="text-xl font-semibold">{t('recovery.reset.title')}</h1>
        <p role="status" className="text-sm empty:m-0">
          {done ? t('recovery.reset.done') : ''}
        </p>
        {done ? (
          <Link to="/login" className={`${authButton} grid place-items-center`}>
            {t('recovery.back')}
          </Link>
        ) : !valid ? (
          <>
            <p role="alert" className="text-sm text-cancelada">
              {t('recovery.reset.invalid')}
            </p>
            <Link to="/forgot-password" className="block text-center text-sm text-primary underline">
              {t('recovery.reset.again')}
            </Link>
          </>
        ) : (
          <>
            <input name="password" type="password" required minLength={8} autoComplete="new-password" aria-label={t('recovery.reset.password')} aria-invalid={error ? true : undefined} aria-describedby={error ? 'reset-error' : undefined} placeholder={t('recovery.reset.password')} className={authField} />
            <input name="confirm" type="password" required minLength={8} autoComplete="new-password" aria-label={t('recovery.reset.confirm')} aria-invalid={error ? true : undefined} aria-describedby={error ? 'reset-error' : undefined} placeholder={t('recovery.reset.confirm')} className={authField} />
            {error && (
              <p id="reset-error" role="alert" className="text-sm text-cancelada">
                {error}
              </p>
            )}
            <button disabled={busy} className={authButton}>{t('recovery.reset.submit')}</button>
          </>
        )}
      </form>
    </main>
  )
}
