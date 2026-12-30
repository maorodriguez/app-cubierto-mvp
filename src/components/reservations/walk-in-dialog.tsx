import { useEffect, useRef, useState } from 'react'
import { canTake, tablesByZone, type Occupation, type Plan } from '../../lib/floor-plan'
import { seatWalkIn } from '../../server/api'
import { useModalFocus } from '../customers/use-modal-focus'
import { IconClose } from '../icons'
import { useT } from '../../i18n/react'
import { saveAnswer } from '../../lib/save-answer'

type Props = {
  plan: Plan
  refreshPlan: () => Promise<void>
  onSeated: (tableId: string, occupation: Occupation) => void
  onClose: () => void
}

// 'choose' belongs to the table field; after 'refused' the server's text already says why the table left.
type Notice = { text: string; kind?: 'choose' | 'refused' }

// Seats a walk-in without going through the plan: how many people, then one of the tables that can take them now.
export function WalkInDialog({ plan, refreshPlan, onSeated, onClose }: Props) {
  const { t, tr } = useT()
  const max = Math.max(1, ...plan.tables.map((tb) => tb.maxPax))
  const [wanted, setWanted] = useState(2)
  const pax = Math.min(wanted, max)
  const [tableId, setTableId] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  // Tables of calls that got no answer: the party may already be sitting there.
  const unanswered = useRef(new Set<string>())
  const dialog = useRef<HTMLFormElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => opener?.focus?.()
  }, [])
  useModalFocus(dialog, dialog)
  useEffect(() => {
    // On document, as BlockDialog does: a stepper button that disables itself drops focus to <body>, outside the dialog.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (!busy) onClose()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [busy, onClose])

  const chosen = plan.tables.find((tb) => tb.id === tableId)
  const maybeSeated = (id: string): Notice => ({ text: t('reservations.walkInDialog.maybeSeated', { table: id }) })
  // While the call runs the field keeps the table, whatever the live plan says. Otherwise a table no longer offered is reset
  // during the render, so it does not come back selected if it is released.
  if (tableId !== '' && !busy && !(chosen && canTake(chosen, pax))) {
    setTableId('')
    if (unanswered.current.has(tableId) && chosen?.occupation) setNotice(maybeSeated(tableId))
    else if (notice?.kind !== 'refused') setNotice({ text: t('reservations.walkInDialog.gone') })
  }

  const groups = tablesByZone(plan, (tb) => canTake(tb, pax) || (busy && tb.id === tableId))
  const dismiss = () => {
    if (!busy) onClose()
  }

  function step(next: number) {
    setNotice(null)
    if (chosen && chosen.maxPax < next) setTableId('')
    setWanted(next)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!tableId) return setNotice({ kind: 'choose', text: t('reservations.chooseTable') })
    const id = tableId
    setNotice(null)
    setBusy(true)
    let res: Awaited<ReturnType<typeof seatWalkIn>>
    try {
      res = saveAnswer(await seatWalkIn({ data: { tableId: id, pax } }), 'occupation')
    } catch {
      // No answer: the server may have seated the party before the connection dropped.
      unanswered.current.add(id)
      setNotice({ text: t('settings.failed') })
      setBusy(false)
      void refreshPlan().catch(() => {})
      return
    }
    if (res.ok) {
      onSeated(id, res.occupation)
      return onClose()
    }
    if (unanswered.current.has(id) && res.error.key === 'error.table.occupied') {
      setNotice(maybeSeated(id))
      setTableId('')
    } else setNotice({ kind: 'refused', text: tr(res.error) })
    setBusy(false)
    void refreshPlan().catch(() => {})
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled])')]
    const [first, last] = [items[0], items[items.length - 1]]
    if (!first) e.preventDefault()
    else if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
  }

  // With no table to offer there is nothing to choose: the text in place of the list is enough.
  const fieldError = notice?.kind === 'choose' && groups.length > 0 ? notice.text : null
  const stepper = 'touch-target rounded-control bg-ink/5 text-lg disabled:opacity-40'

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center"
      // preventDefault: the press would otherwise take focus to <body> after it was returned to the opener.
      onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), dismiss())}
      onKeyDown={onKeyDown}
    >
      <form
        ref={dialog}
        onSubmit={submit}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('reservations.walkInDialog.title')}
        data-testid="walk-in-dialog"
        className="max-h-[92dvh] w-full max-w-sm space-y-4 overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('reservations.walkInDialog.title')}</h2>
          <button ref={close} type="button" onClick={dismiss} disabled={busy} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5 disabled:opacity-40">
            <IconClose />
          </button>
        </header>
        <div role="group" aria-label={t('reservations.people')} className="space-y-1">
          <p className="text-sm font-medium">{t('reservations.people')}</p>
          <div className="flex items-center gap-2">
            <button type="button" aria-label={t('reservations.fewerPeople')} disabled={busy || pax <= 1} onClick={() => step(pax - 1)} className={stepper}>−</button>
            <output name="walk-in-pax" className="w-8 text-center font-semibold tabular-nums" data-testid="walk-in-pax">{pax}</output>
            <button type="button" aria-label={t('reservations.morePeople')} disabled={busy || pax >= max} onClick={() => step(pax + 1)} className={stepper}>+</button>
          </div>
        </div>
        {groups.length === 0 ? (
          <p className="text-sm text-muted" data-testid="walk-in-none">{t('reservations.move.none')}</p>
        ) : (
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('reservations.table')}</span>
            <select
              name="walk-in-table"
              value={tableId}
              disabled={busy}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? 'walk-in-table-error' : undefined}
              onChange={(e) => {
                setNotice(null)
                setTableId(e.target.value)
              }}
              data-testid="walk-in-table"
              className="h-11 w-full rounded-control bg-background px-3 text-sm font-normal outline-none focus:outline-2 focus:outline-primary disabled:opacity-60"
            >
              <option value="">{t('reservations.chooseTable')}</option>
              {groups.map((g) => (
                <optgroup key={g.zone.id} label={g.zone.name}>
                  {g.tables.map((tb) => (
                    <option key={tb.id} value={tb.id}>
                      {t('reservations.tableOption', { id: tb.id, max: tb.maxPax })}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        {fieldError && (
          <p id="walk-in-table-error" role="alert" className="text-sm text-cancelada" data-testid="walk-in-field-error">
            {fieldError}
          </p>
        )}
        {notice && notice.kind !== 'choose' && (
          <p role="alert" data-testid="walk-in-error" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada">
            {notice.text}
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={dismiss} disabled={busy} className="touch-target flex-1 rounded-control bg-ink/5 text-sm disabled:opacity-60">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy || groups.length === 0} className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60">
            {t('reservations.action.seat')}
          </button>
        </div>
      </form>
    </div>
  )
}
