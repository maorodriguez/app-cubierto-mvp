import { useEffect, useRef, useState } from 'react'
import { BLACKLIST_REASON_MAX } from '../../lib/customers'
import { setCustomerBlocked } from '../../server/api'
import type { CustomerRow } from '../../server/customers'
import { useT } from '../../i18n/react'
import { Field } from '../field'
import { reloadUnlessSilent } from '../server-answers'
import { saveAnswer } from '../../lib/save-answer'

type Props = { customer: CustomerRow; onClose: () => void; onDone: () => void }

// Asks for the optional reason before adding a customer to the blacklist; a failed call keeps the dialog open with the error.
export function BlockDialog({ customer, onClose, onDone }: Props) {
  const { t, tr, trFields } = useT()
  const [reason, setReason] = useState(customer.blockedReason ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | undefined>()
  const dialog = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    // Focus goes back to the control that opened the dialog when it closes.
    const opener = document.activeElement as HTMLElement | null
    first.current?.focus()
    return () => opener?.focus?.()
  }, [])
  useEffect(() => {
    // Capture phase: only this dialog closes, not the detail panel under it.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [onClose])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('textarea, button:not([disabled])')]
    const [a, z] = [items[0], items[items.length - 1]]
    if (e.shiftKey && document.activeElement === a) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus())
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setFieldError(undefined)
    setBusy(true)
    let saved = false
    let answered = true
    try {
      const res = saveAnswer(await setCustomerBlocked({ data: { id: customer.id, blocked: true, reason } }), 'customer')
      if (res.ok) saved = true
      else {
        setError(tr(res.error))
        setFieldError(trFields(res.fields).reason)
      }
    } catch {
      answered = false
      setError(t('customers.blacklist.failed'))
    } finally {
      setBusy(false)
      // Not with the server silent: the reload would replace the screen, and the typed reason with it.
      await reloadUnlessSilent(answered, onDone)
    }
    if (saved) onClose()
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && !reason.trim() && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t('customers.blacklist.title')} data-testid="block-dialog" onKeyDown={onKeyDown} className="w-full max-w-md rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card">
        <form onSubmit={submit} className="space-y-3" noValidate>
          <h2 className="text-lg font-semibold">{t('customers.blacklist.title')}</h2>
          <p className="text-sm text-muted">{t('customers.blacklist.help', { name: customer.name })}</p>
          <Field
            className="block space-y-1 text-sm font-medium"
            label={t('customers.blacklist.reason')}
            hint={<span data-testid="block-reason-count">{reason.length}/{BLACKLIST_REASON_MAX}</span>}
            hintClassName="text-right text-xs font-normal tabular-nums text-muted"
            error={fieldError}
            errorTestId="error-reason"
          >
            <textarea name="block-reason"
              ref={first}
              value={reason}
              rows={3}
              maxLength={BLACKLIST_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              data-testid="block-reason"
              className="w-full rounded-control bg-background p-3 text-sm outline-none focus:outline-2 focus:outline-primary"
            />
          </Field>
          {error && (
            <p role="alert" data-testid="block-error" className="text-sm text-cancelada">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="touch-target rounded-control px-4 text-sm font-medium hover:bg-ink/5">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy} data-testid="block-confirm" className="touch-target rounded-control bg-primary px-4 text-sm font-medium text-on-primary disabled:opacity-60">
              {t('customers.blacklist.confirm')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
