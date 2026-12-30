import { useRouter } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { createDemoDataFn, getPlatformMe, getTenants } from '../../server/platform-api'
import { useT } from '../../i18n/react'
import { msg, type Msg } from '../../i18n/core'
import { authField } from '../auth-form'
import { useModalFocus } from '../customers/use-modal-focus'
import { FormField } from '../form-field'
import { saveAnswer } from '../../lib/save-answer'

type Name = 'adminEmail' | 'adminPassword'
export type TenantList = Awaited<ReturnType<typeof getTenants>>

// Outside the component: a dialog closed and opened again is another instance, and the list must not be read under it either.
let openings = 0
let owed = false // a request left a dialog open, or loaded the data: the list behind is read again

// Confirmation before loading the demonstration data; no password is shipped, the platform admin chooses both fields.
// `onList` receives the list read again once the dialog is closed.
export function DemoDialog({ onClose, onLoaded, onList }: { onClose: () => void; onLoaded: (name: string) => void; onList: (list: TenantList) => void }) {
  const { t, tr } = useT()
  const router = useRouter()
  const [values, setValues] = useState<Record<Name, string>>({ adminEmail: '', adminPassword: '' })
  const [errors, setErrors] = useState<Record<string, Msg>>({})
  const [error, setError] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const email = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const bodyId = useId()
  useModalFocus(dialog, email)
  const signedOut = () => getPlatformMe().then((me) => me === null, () => false)
  // Asked for here, not by the router: a load of its own that is still out cannot be stopped, and failing would put the error page in
  // the place of a dialog opened again meanwhile. That one keeps the list owed until it closes.
  const close = async () => {
    onClose()
    if (!owed) return
    const at = openings
    const list = await getTenants().catch(() => null)
    // A page in the server's place comes through as the Response itself: no answer either. An ended session goes to sign-in.
    const answered = !!list && !(list instanceof Response)
    const over = !answered && (await signedOut())
    if (openings !== at) return
    if (over) return router.invalidate()
    if (!answered) return
    owed = false
    onList(list)
  }
  useEffect(() => {
    openings++
    const opener = document.activeElement as HTMLElement | null
    email.current?.focus()
    return () => opener?.focus?.()
  }, [])
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (!busy) close()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [busy, onClose])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input, button')]
    const [a, z] = [items[0], items[items.length - 1]]
    const at = document.activeElement
    if (e.shiftKey && (at === a || at === dialog.current)) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && at === z) (e.preventDefault(), a.focus())
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return // aria-disabled, not disabled: a disabled focused button would drop the focus out of the dialog
    setError(null)
    setErrors({})
    setBusy(true)
    let loaded: string | undefined
    try {
      const res = saveAnswer(await createDemoDataFn({ data: { confirm: true, ...values } }), 'tenant')
      if (res.ok) {
        loaded = res.tenant.name
        return
      }
      const fields = res.fields ?? {}
      setErrors(fields)
      if (fields.adminEmail) email.current?.focus()
      else if (fields.adminPassword) password.current?.focus()
      else setError(res.error)
    } catch {
      setError(msg('settings.failed'))
    } finally {
      if (loaded) {
        // Reported and closed first: the list is never read under an open dialog.
        onLoaded(loaded)
        owed = true
        await close()
      } else {
        // An ended session goes to sign-in now. Otherwise the list is owed: a lost answer may have created the restaurant, or someone else did.
        if (await signedOut()) await router.invalidate()
        else owed = true
      }
      setBusy(false)
    }
  }

  const edit = (name: Name, value: string) => setValues((v) => ({ ...v, [name]: value }))

  const field = (name: Name, type: 'email' | 'password', label: string, ref: React.RefObject<HTMLInputElement | null>) => (
    <FormField name={name} text={label} error={errors[name] && tr(errors[name])}>
      <input ref={ref} name={name} type={type} autoComplete={type === 'password' ? 'new-password' : 'off'} value={values[name]} onChange={(e) => edit(name, e.target.value)} className={authField} />
    </FormField>
  )

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && !busy && !values.adminEmail && !values.adminPassword && close()}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} data-testid="demo-dialog" onKeyDown={onKeyDown} className="max-h-dvh w-full max-w-md space-y-3 overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card">
        <h2 id={titleId} className="text-lg font-semibold">
          {t('platform.demo.load')}
        </h2>
        <p id={bodyId} className="text-sm text-muted">
          {t('platform.demo.body')}
        </p>
        <form method="post" onSubmit={submit} className="space-y-3" noValidate>
          {field('adminEmail', 'email', t('platform.tenants.adminEmail'), email)}
          {field('adminPassword', 'password', t('platform.tenants.password'), password)}
          {error && (
            <p role="alert" data-testid="demo-error" className="text-sm text-cancelada">
              {tr(error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => !busy && close()} aria-disabled={busy} data-testid="demo-cancel" className="touch-target rounded-control px-4 text-sm font-medium hover:bg-ink/5 aria-disabled:opacity-60">
              {t('common.cancel')}
            </button>
            <button type="submit" aria-disabled={busy} data-testid="demo-confirm" className="touch-target rounded-control bg-primary px-4 text-sm font-medium text-on-primary aria-disabled:opacity-60">
              {busy ? t('common.loading') : t('platform.demo.confirm')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
