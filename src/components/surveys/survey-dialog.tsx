import { useCallback, useEffect, useRef, useState } from 'react'
import type { Reservation } from '../../lib/reservations'
import { qrAddress } from '../../lib/qr'
import { createSurveyLink, getSurveyLink } from '../../server/api'
import { useT } from '../../i18n/react'
import { useModalFocus } from '../customers/use-modal-focus'
import { IconClose } from '../icons'
import { SurveyQr } from './survey-qr'
import { saveAnswer } from '../../lib/save-answer'

type Loaded = Awaited<ReturnType<typeof getSurveyLink>>

const button = 'touch-target rounded-control px-4 text-sm font-medium disabled:opacity-60'

// The survey link of a booking: its state, then creating and copying it. The link can only be seen right after it is created.
// `onHold`: told while closing or remounting the dialog would lose the link.
export function SurveyDialog({ booking, onClose, onHold }: { booking: Reservation; onClose: () => void; onHold?: (held: boolean) => void }) {
  const { t, tr, fmt } = useT()
  const [loaded, setLoaded] = useState<Loaded | 'loading' | 'failed'>('loading')
  const [created, setCreated] = useState<{ url: string; qr: string | null; expiresAt: number } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copy, setCopy] = useState<'copied' | 'copyFailed' | null>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  // The link is being created or is on screen: it cannot be read again.
  const held = busy || created !== null
  useEffect(() => {
    onHold?.(held)
  }, [held, onHold])

  const load = useCallback(async () => {
    setLoaded('loading')
    try {
      // The read is shaped as a save answer: anything else in the server's place is a failed load.
      setLoaded(saveAnswer(await getSurveyLink({ data: { bookingId: booking.id } }), 'link'))
    } catch {
      setLoaded('failed')
    }
  }, [booking.id])

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    close.current?.focus()
    void load()
    return () => opener?.focus?.()
  }, [load])
  useModalFocus(dialog, dialog)
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (!held) onClose()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [held, onClose])

  async function create(seen: number | null) {
    setConfirming(false)
    setError(null)
    setBusy(true)
    try {
      const res = saveAnswer(await createSurveyLink({ data: { bookingId: booking.id, seen } }), 'path', 'publicAddress')
      if (res.ok) {
        // With a public address the copied link and the QR are the same; without one there is a link to copy and never a code.
        const address = res.publicAddress.available ? res.publicAddress.address : null
        setCreated({ url: (address ?? window.location.origin) + res.path, qr: address && qrAddress(address + res.path), expiresAt: res.expiresAt })
      } else {
        setError(tr(res.error))
        await load()
      }
    } catch {
      setError(t('settings.failed'))
      await load() // the server may have created it: the next press must name the link that is there
    }
    setBusy(false)
  }

  async function copyLink(url: string) {
    setCopy(null)
    try {
      await navigator.clipboard.writeText(url)
      setCopy('copied')
    } catch {
      setCopy('copyFailed')
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input')]
    const [first, last] = [items[0], items[items.length - 1]]
    if (!first) e.preventDefault()
    else if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
  }

  const when = (ms: number) => fmt.dateTime(ms, typeof loaded === 'object' ? loaded.timezone : 'UTC')

  function body() {
    if (created)
      return (
        <>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('survey.dialog.link')}</span>
            <input name="survey-link" readOnly value={created.url} onFocus={(e) => e.target.select()} data-testid="survey-link" className="h-11 w-full rounded-control bg-background px-3 text-sm font-normal" />
          </label>
          <p className="text-sm text-muted">{t('survey.dialog.once', { when: when(created.expiresAt) })}</p>
          <button type="button" onClick={() => void copyLink(created.url)} data-testid="survey-copy" className={`${button} w-full bg-primary text-on-primary`}>
            {t('survey.dialog.copy')}
          </button>
          <p role="status" data-testid="survey-copy-status" className={`text-sm empty:!m-0 ${copy === 'copyFailed' ? 'text-cancelada' : 'text-ink'}`}>
            {copy && t(`survey.dialog.${copy}`)}
          </p>
          {created.qr ? <SurveyQr text={created.qr} /> : <p data-testid="survey-qr-blocked" className="text-sm text-muted">{t('common.qrUnavailable')}</p>}
        </>
      )
    if (loaded === 'loading') return <p role="status" className="text-sm text-muted">{t('common.loading')}</p>
    if (loaded === 'failed')
      return (
        <div role="alert" className="space-y-3">
          <p className="text-sm">{t('common.loadFailed')}</p>
          <button type="button" onClick={() => void load()} data-testid="survey-retry" className={`${button} w-full bg-primary text-on-primary`}>
            {t('common.retry')}
          </button>
        </div>
      )
    // A refused create is often refused again by the reading that follows: it is said once, above.
    if (!loaded.ok) return tr(loaded.error) === error ? null : <p role="alert" className="text-sm text-cancelada">{tr(loaded.error)}</p>
    const { link } = loaded
    // A replacement refused because the diner answered meanwhile has said it already, above.
    if (link.state === 'answered') return t('survey.error.answered') === error ? null : <p className="text-sm">{t('survey.error.answered')}</p>
    if (link.state === 'none')
      return (
        <>
          <p className="text-sm">{t('survey.dialog.none')}</p>
          <button type="button" disabled={busy} onClick={() => void create(null)} data-testid="survey-create" className={`${button} w-full bg-primary text-on-primary`}>
            {t('survey.dialog.create')}
          </button>
        </>
      )
    return (
      <>
        <p className="text-sm">{t(`survey.dialog.${link.state}`, { when: when(link.expiresAt) })}</p>
        {confirming ? (
          <div role="group" aria-label={t('survey.dialog.replace')} className="space-y-2">
            <p className="text-sm">{t('survey.dialog.replaceQuestion')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setConfirming(false)} className={`${button} flex-auto bg-ink/5`}>
                {t('common.cancel')}
              </button>
              <button type="button" disabled={busy} onClick={() => void create(link.createdAt)} data-testid="survey-replace-confirm" className={`${button} flex-auto bg-primary text-on-primary`}>
                {t('survey.dialog.replaceYes')}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} data-testid="survey-replace" className={`${button} w-full bg-primary text-on-primary`}>
            {t('survey.dialog.replace')}
          </button>
        )}
      </>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center"
      // A created link cannot be shown again: a stray press outside (or Escape) must not close it.
      onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), !held && onClose())}
      onKeyDown={onKeyDown}
    >
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('survey.dialog.title')} data-testid="survey-dialog" className="max-h-[92dvh] w-full max-w-sm space-y-3 overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card">
        <header className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t('survey.dialog.title')}</h2>
          <button ref={close} type="button" onClick={onClose} disabled={busy} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5 disabled:opacity-40">
            <IconClose />
          </button>
        </header>
        <p className="break-words text-sm text-muted">{booking.customer?.name}</p>
        {error && (
          <p role="alert" data-testid="survey-error" className="text-sm text-cancelada">
            {error}
          </p>
        )}
        {body()}
      </div>
    </div>
  )
}
