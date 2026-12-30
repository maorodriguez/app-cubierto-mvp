import { useEffect, useRef, useState } from 'react'
import { calendarEventSchema, type CalendarEvent } from '../../lib/calendar-events'
import { fieldErrors } from '../../lib/reservations'
import { createCalendarEvent, updateCalendarEvent } from '../../server/api'
import { useT } from '../../i18n/react'
import { FormField } from '../form-field'
import { useModalFocus } from '../customers/use-modal-focus'
import { IconClose } from '../icons'
import { saveAnswerAnyReason } from '../../lib/save-answer'

type Props = {
  editing?: CalendarEvent
  date: string // proposed date of a new event
  today: string
  onClose: (saving?: Promise<unknown>) => void // `saving`: closed while the save is still running
  onSend: () => void // the save is about to leave for the server
  onSaved: (event: CalendarEvent) => void
  onStale: () => void // closed after a save that may have left the screen behind
}

const input = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

export function EventForm({ editing, date: proposed, today, onClose, onSend, onSaved, onStale }: Props) {
  const { t, tr, trFields } = useT()
  const [initial] = useState(() => ({
    name: editing?.name ?? '',
    date: editing?.date ?? proposed,
    start: editing?.start ?? '',
    end: editing?.end ?? '',
    capacity: String(editing?.capacity ?? ''),
    price: editing?.price ?? '',
    description: editing?.description ?? '',
    active: editing?.active ?? true,
  }))
  const [values, setValues] = useState(initial)
  // Identifies this form to the server: saving again after a lost answer corrects the same event instead of adding another.
  const [requestKey] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join(''))
  const [submitted, setSubmitted] = useState(false)
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const [refused, setRefused] = useState<Record<string, string>>()
  const saving = useRef<Promise<unknown> | undefined>(undefined)
  const failed = useRef(false)
  const closed = useRef(false)

  const dialog = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const stayed = useRef(true) // nothing typed and no other field entered since the last submit
  useEffect(() => first.current?.focus(), [])
  // The save button loses the focus while disabled: it goes back to the dialog, not to a field (the dialog would scroll).
  useEffect(() => void ((document.activeElement as HTMLButtonElement | null)?.disabled && dialog.current?.focus()), [busy])
  useModalFocus(dialog, dialog)
  // A refused save moves the focus to its first wrong field, after the render that links the field to its error. Not once the user
  // went on while the server answered: the text being typed would land in another field.
  useEffect(() => {
    // By the mark, not by `refused`: a field an earlier refusal marked is still wrong, and may come first.
    if (refused && stayed.current) dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [refused])

  const parsed = calendarEventSchema(today, editing?.date).safeParse(values)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const show = (k: string) => serverFields[k] ?? (submitted || touched.has(k) ? clientErrors[k] : undefined)
  const touch = (k: string) => setTouched((s) => new Set(s).add(k))
  const set = (k: keyof typeof values, v: string | boolean) => {
    stayed.current = false
    setValues((s) => ({ ...s, [k]: v }))
    // The repeated-event error sits on the name but also goes away by changing the date or the start time.
    const gone = k === 'date' || k === 'start' ? [k, 'name'] : [k]
    setServerFields((s) => Object.fromEntries(Object.entries(s).filter(([key]) => !gone.includes(key))))
  }
  type Text = 'name' | 'date' | 'start' | 'end' | 'capacity' | 'price' | 'description'
  const type = (k: Text) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.target.value)

  const close = () => {
    closed.current = true
    onClose(saving.current)
    if (saving.current) void saving.current.then(onStale)
    else if (failed.current) onStale()
  }
  // Gone with the save still running (the browser's Back): as closed, so the screen that comes back waits for it.
  useEffect(() => () => void (saving.current && !closed.current && close()), [])
  // On the document, not on the dialog: the focused button is disabled while saving, so a key may come from outside it.
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') return close()
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input, textarea, button:not([disabled])')]
    const [a, z] = [items[0], items[items.length - 1]]
    // From outside the dialog, `useModalFocus` has already brought the focus back.
    if (e.shiftKey && (document.activeElement === a || document.activeElement === dialog.current)) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus())
  }
  const latest = useRef(onKey)
  latest.current = onKey
  useEffect(() => {
    const listen = (e: KeyboardEvent) => latest.current(e)
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])

  // A date or time half typed changes no value, so keys count too. "Cancelar" and "X" are going on as well (the next Enter must reach
  // them); the save button is not.
  const goOn = (e: React.SyntheticEvent) => {
    const { tagName, type } = e.target as HTMLButtonElement
    if (tagName !== 'BUTTON' || type === 'button') stayed.current = false
  }

  function onScrim(e: React.MouseEvent) {
    if (e.target !== e.currentTarget) return
    e.preventDefault() // focus stays in the dialog
    if (JSON.stringify(values) === JSON.stringify(initial)) close()
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (saving.current) return
    stayed.current = true
    setSubmitted(true)
    setServerError(null)
    if (!parsed.success) return setRefused({ ...clientErrors })
    setBusy(true)
    onSend()
    try {
      const sent = editing
        ? updateCalendarEvent({ data: { id: editing.id, version: editing.version, form: values } })
        : createCalendarEvent({ data: { ...values, requestKey } })
      saving.current = sent.catch(() => {})
      const res = saveAnswerAnyReason(await sent, 'event')
      if (res.ok) {
        if (closed.current) return // closing already asked for the reload
        onClose()
        onSaved(res.event)
      } else {
        failed.current = true
        const fields = trFields(res.fields)
        setServerFields(fields)
        setRefused(fields)
        setServerError(res.fields ? null : tr(res.error) || t('events.form.failed')) // an unreadable reason translates to nothing
      }
    } catch {
      failed.current = true
      setServerError(t('events.form.failed'))
    } finally {
      saving.current = undefined
      setBusy(false)
    }
  }

  const title = editing ? t('events.edit') : t('events.create')
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={onScrim}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid="event-form"
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={close} onFocus={goOn} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>
        <form onSubmit={submit} onFocus={goOn} onKeyDown={(e) => e.key !== 'Enter' && goOn(e)} noValidate className="space-y-3">
          <FormField name="name" text={t('events.form.name')} error={show('name')}>
            <input ref={first} className={input} name="name" value={values.name} autoComplete="off" onChange={type('name')} onBlur={() => touch('name')} />
          </FormField>
          <FormField name="date" text={t('events.form.date')} error={show('date')}>
            <input type="date" className={input} name="date" value={values.date} autoComplete="off" onChange={type('date')} onBlur={() => touch('date')} />
          </FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField name="start" text={t('events.form.start')} error={show('start')}>
              <input type="time" className={input} name="start" value={values.start} autoComplete="off" onChange={type('start')} onBlur={() => touch('start')} />
            </FormField>
            <FormField name="end" text={t('events.form.end')} error={show('end')}>
              <input type="time" className={input} name="end" value={values.end} autoComplete="off" onChange={type('end')} onBlur={() => touch('end')} />
            </FormField>
          </div>
          <FormField name="capacity" text={t('events.form.capacity')} error={show('capacity')}>
            <input inputMode="numeric" className={input} name="capacity" value={values.capacity} autoComplete="off" onChange={type('capacity')} onBlur={() => touch('capacity')} />
          </FormField>
          <FormField name="price" text={t('events.form.price')} error={show('price')}>
            <input placeholder={t('events.form.priceHint')} className={input} name="price" value={values.price} autoComplete="off" onChange={type('price')} onBlur={() => touch('price')} />
          </FormField>
          <FormField name="description" text={t('events.form.description')} error={show('description')}>
            <textarea className={`${input} h-24 py-2`} name="description" value={values.description} autoComplete="off" onChange={type('description')} onBlur={() => touch('description')} />
          </FormField>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input name="active" type="checkbox" role="switch" checked={values.active} onChange={(e) => set('active', e.target.checked)} className="size-5" />
            {t('events.form.active')}
          </label>
          {serverError && (
            <p role="alert" data-testid="event-form-error" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada">
              {serverError}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={close} className="touch-target flex-1 rounded-control bg-ink/5 text-sm">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy} data-testid="event-save" className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60">
              {editing ? t('events.form.save') : t('events.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
