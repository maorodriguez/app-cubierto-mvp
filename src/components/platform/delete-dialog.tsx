import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../../i18n/react'
import type { Msg } from '../../i18n/core'
import { Field } from '../field'
import { platformAnswers, reloadUnlessSilent } from '../server-answers'

export type DeleteResult = { ok: true } | { ok: false; error: Msg; fields?: Record<string, Msg> }

type Props = {
  title: string
  body: string
  confirmLabel: string
  // Present for the restaurant: the admin must type the name; it is sent to `onConfirm` and checked by the server.
  nameLabel?: string
  onConfirm: (typed: string) => Promise<DeleteResult>
  onClose: () => void
  // Called in `finally`, so the lists refresh, unless the server does not answer at all.
  onDone: () => void
}

// Confirmation before a soft delete. A failed call keeps the dialog open with the error; focus returns to the opener on close.
export function DeleteDialog({ title, body, confirmLabel, nameLabel, onConfirm, onClose, onDone }: Props) {
  const { t, tr, trFields } = useT()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | undefined>()
  const dialog = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ;(first.current ?? cancel.current)?.focus()
    return () => opener?.focus?.()
  }, [])
  useEffect(() => {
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
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input, button:not([disabled])')]
    const [a, z] = [items[0], items[items.length - 1]]
    if (e.shiftKey && document.activeElement === a) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus())
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return // aria-disabled, not disabled: a disabled focused button would drop the focus out of the dialog
    setError(null)
    setFieldError(undefined)
    setBusy(true)
    let deleted = false
    let answered = true
    try {
      const res = await onConfirm(typed)
      if (res.ok) deleted = true
      else {
        const fields = trFields(res.fields)
        setFieldError(fields.confirmName)
        setError(fields.confirmName ? null : tr(res.error))
        first.current?.focus()
      }
    } catch {
      answered = false
      setError(t('settings.failed'))
    } finally {
      setBusy(false)
      // Not with the server silent: the reload would replace the screen, and the typed name with it.
      await reloadUnlessSilent(answered, onDone, platformAnswers)
    }
    if (deleted) onClose()
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} data-testid="delete-dialog" onKeyDown={onKeyDown} className="w-full max-w-md rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card">
        <form onSubmit={submit} className="space-y-3" noValidate>
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <p id={bodyId} className="text-sm text-muted">
            {body}
          </p>
          {nameLabel && (
            <Field className="block space-y-1 text-sm font-medium" field="confirmName" label={nameLabel} error={fieldError} errorTestId="error-confirmName">
              <input name="confirmName" ref={first} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-testid="delete-confirm-name" className="h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary" />
            </Field>
          )}
          {error && (
            <p role="alert" data-testid="delete-error" className="text-sm text-cancelada">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" ref={cancel} onClick={onClose} className="touch-target rounded-control px-4 text-sm font-medium hover:bg-ink/5">
              {t('platform.del.cancel')}
            </button>
            <button type="submit" aria-disabled={busy} data-testid="delete-confirm" className="touch-target rounded-control bg-cancelada px-4 text-sm font-medium text-on-status aria-disabled:opacity-60">
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
