import { useEffect, useId, useRef, useState } from 'react'
import { changePassword } from '../server/api'
import { useT } from '../i18n/react'
import { msg, type Msg } from '../i18n/core'
import { authField, loginRejection } from './auth-form'
import { useModalFocus } from './customers/use-modal-focus'
import { FormField } from './form-field'
import { saveAnswer } from '../lib/save-answer'

type Name = 'currentPassword' | 'newPassword' | 'repeatPassword'
const EMPTY: Record<Name, string> = { currentPassword: '', newPassword: '', repeatPassword: '' }

// The signed-in user's own password change, opened from the profile menu. It is rendered by the shell, outside the top bar.
export function ChangePasswordDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const { t, tr } = useT()
  const [values, setValues] = useState(EMPTY)
  const [errors, setErrors] = useState<Record<string, Msg>>({})
  const [error, setError] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLInputElement>(null)
  const next = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const inputs = { currentPassword: current, newPassword: next, repeatPassword: repeat }
  useModalFocus(dialog, current)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    current.current?.focus()
    return () => opener?.focus?.()
  }, [])
  useEffect(() => {
    if (done) close.current?.focus()
  }, [done])
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (!busy) onClose()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [busy, onClose])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    // The hidden username is not a stop.
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input:not([tabindex="-1"]), button')]
    const [a, z] = [items[0], items[items.length - 1]]
    const at = document.activeElement
    if (e.shiftKey && (at === a || at === dialog.current)) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && at === z) (e.preventDefault(), a.focus())
  }

  // Pressing outside closes only an untouched dialog. The default is prevented so the focus never leaves it.
  function onOutside(e: React.MouseEvent) {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    if (!busy && Object.values(values).every((v) => v === '')) onClose()
  }

  function showFields(fields: Record<string, Msg>) {
    setErrors(fields)
    const first = (Object.keys(EMPTY) as Name[]).find((name) => fields[name])
    if (first) inputs[first].current?.focus()
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return // aria-disabled, not disabled: a disabled focused button would drop the focus out of the dialog
    setError(null)
    setErrors({})
    const { currentPassword, newPassword, repeatPassword } = values
    if (newPassword && newPassword !== repeatPassword) return showFields({ repeatPassword: msg('recovery.reset.mismatch') })
    setBusy(true)
    try {
      const res = saveAnswer(await changePassword({ data: { currentPassword, newPassword } }))
      if (res.ok) {
        setValues(EMPTY)
        setDone(true)
      } else if (res.fields) showFields(res.fields)
      else setError(res.error)
    } catch (err) {
      setError(loginRejection(err) ?? msg('shell.password.unconfirmed'))
    } finally {
      setBusy(false)
    }
  }

  function edit(name: Name, value: string) {
    setValues({ ...values, [name]: value })
    const { [name]: _, ...rest } = errors
    setErrors(rest)
  }

  const field = (name: Name, label: string, autoComplete: string) => (
    <FormField name={name} text={label} error={errors[name] && tr(errors[name])}>
      <input
        ref={inputs[name]}
        name={name}
        type="password"
        autoComplete={autoComplete}
        value={values[name]}
        onChange={(e) => edit(name, e.target.value)}
        className={authField}
      />
    </FormField>
  )

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={onOutside}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={done ? undefined : bodyId} data-testid="password-dialog" onKeyDown={onKeyDown} className="max-h-dvh w-full max-w-md space-y-3 overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card">
        <h2 id={titleId} className="text-lg font-semibold">
          {t('recovery.reset.submit')}
        </h2>
        <p role="status" className="text-sm empty:m-0">
          {done ? t('platform.users.passwordUpdated') : ''}
        </p>
        {done ? (
          <div className="flex justify-end">
            <button type="button" ref={close} onClick={onClose} data-testid="password-close" className="touch-target rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
              {t('common.close')}
            </button>
          </div>
        ) : (
          <form method="post" onSubmit={submit} className="space-y-3" noValidate>
            <p id={bodyId} className="text-sm text-muted">
              {t('shell.password.signsOut')}
            </p>
            <input type="text" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
            {field('currentPassword', t('shell.password.current'), 'current-password')}
            {field('newPassword', t('platform.users.newPassword'), 'new-password')}
            {field('repeatPassword', t('recovery.reset.confirm'), 'new-password')}
            {error && (
              <p role="alert" data-testid="password-error" className="text-sm text-cancelada">
                {tr(error)}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => !busy && onClose()} aria-disabled={busy} data-testid="password-cancel" className="touch-target rounded-control px-4 text-sm font-medium hover:bg-ink/5 aria-disabled:opacity-60">
                {t('common.cancel')}
              </button>
              <button type="submit" aria-disabled={busy} data-testid="password-save" className="touch-target rounded-control bg-primary px-4 text-sm font-medium text-on-primary aria-disabled:opacity-60">
                {busy ? t('common.loading') : t('platform.users.savePassword')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
