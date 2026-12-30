import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { EXCEPTION_REASON_MAX, exceptionInputSchema, weekdayOf } from '../../lib/availability'
import { fieldErrors } from '../../lib/reservations'
import { deleteException, saveException } from '../../server/api'
import type { ExceptionEntry } from '../../server/availability'
import { useT } from '../../i18n/react'
import { msg } from '../../i18n/core'
import { refusalScroll, reveal, useSeen } from '../config-conflict'
import { Field } from '../field'
import { saveAnswer } from '../../lib/save-answer'

type Mode = 'closed' | 'open'
type Form = { date: string; mode: Mode; start: string; end: string; reason: string }

const input = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary disabled:opacity-40'
const EMPTY: Form = { date: '', mode: 'closed', start: '12:00', end: '22:00', reason: '' }

type Props = { today: string; items: ExceptionEntry[]; version: string }

// The part of a row the form is filled from.
const shown = (e: ExceptionEntry | undefined) => JSON.stringify(e && { ...e, upcoming: 0 })

// Per-date exceptions to the reservation schedule: they replace the weekly schedule for that date.
export function ExceptionsEditor({ today, items, version }: Props) {
  const { t, tr, trFields, weekday, fmt } = useT()
  const router = useRouter()
  const dateRef = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  const [editing, setEditing] = useState<string | null>(null)
  const [opened, setOpened] = useState('') // the row being edited, as it was when the form took its values
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const [seen, discard] = useSeen(version, form, EMPTY)

  const payload = { date: form.date, mode: form.mode, ...(form.mode === 'open' ? { start: form.start, end: form.end } : {}), reason: form.reason }
  const parsed = exceptionInputSchema(today).safeParse(payload)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (f: string) => serverFields[f] ?? (submitted ? clientErrors[f] : undefined)

  const change = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }))
    setStatus(null)
    setServerFields({})
  }
  const reset = () => {
    setForm(EMPTY)
    setEditing(null)
    setSubmitted(false)
    setServerFields({})
    setServerError(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setStatus(null)
    setServerError(null)
    setServerFields({})
    if (!parsed.success) return
    // A refused delete of another row takes up the new version but leaves this form open: it may hold older values than its row now does.
    if (editing && opened !== shown(items.find((i) => i.date === editing))) {
      reset()
      setServerError(tr(msg('error.config.changed')))
      return
    }
    setBusy(true)
    try {
      const res = saveAnswer(await saveException({ data: { seen, form: payload } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) {
        reset()
        setStatus(res.changes === 0 ? t('settings.noChanges') : t('settings.saved'))
        await router.invalidate({ sync: true })
      } else {
        if (res.stale) {
          if (editing) reset()
          await router.invalidate({ sync: true })
        }
        setServerError(tr(res.error))
        setServerFields(trFields(res.fields))
      }
    } catch {
      setServerError(t('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  async function remove(date: string) {
    setStatus(null)
    setServerError(null)
    setServerFields({})
    setBusy(true)
    try {
      const res = saveAnswer(await deleteException({ data: { date, seen } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) {
        if (editing === date) reset()
        setStatus(t('settings.deletedF'))
      }
      await router.invalidate({ sync: true })
      if (!res.ok) setServerError(tr(res.error)) // after the reload: the router puts the old scroll position back then
    } catch {
      setServerError(t('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  function edit(e: ExceptionEntry) {
    setForm({ date: e.date, mode: e.open ? 'open' : 'closed', start: e.open ? e.start : '12:00', end: e.open ? e.end : '22:00', reason: e.reason ?? '' })
    setEditing(e.date)
    if (seen !== version) discard() // the form now holds the row as listed
    setOpened(shown(e))
    setSubmitted(false)
    setStatus(null)
    setServerFields({})
    setServerError(null)
    dateRef.current?.focus()
  }

  return (
    <section aria-labelledby="h-excepciones" data-testid="exceptions" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-excepciones" className="text-base font-semibold">
          {t('settings.exceptions.title')}
        </h2>
        <p className="text-sm text-muted">{t('settings.exceptions.description')}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-3" data-testid="exception-form">
        {editing && (
          <p className="text-sm text-muted" data-testid="exception-editing">
            {t('settings.exceptions.editing', { date: editing })}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-[11rem_9rem_1fr_1fr]">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.field.date')} error={errorOf('date')} errorTestId="error-exception-date">
            <input name="exception-date" ref={dateRef} type="date" min={today} value={form.date} onChange={(e) => change({ date: e.target.value })} data-testid="exception-date" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.exceptions.state')}>
            <select name="exception-mode" value={form.mode} onChange={(e) => change({ mode: e.target.value as Mode })} data-testid="exception-mode" className={input}>
              <option value="closed">{t('settings.mode.closed')}</option>
              <option value="open">{t('settings.mode.open')}</option>
            </select>
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.exceptions.start')} error={form.mode === 'open' ? errorOf('start') : undefined} errorTestId="error-exception-start">
            <input name="exception-start" type="time" disabled={form.mode !== 'open'} value={form.start} onChange={(e) => change({ start: e.target.value })} data-testid="exception-start" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.exceptions.end')} error={form.mode === 'open' ? errorOf('end') : undefined} errorTestId="error-exception-end">
            <input name="exception-end" type="time" disabled={form.mode !== 'open'} value={form.end} onChange={(e) => change({ end: e.target.value })} data-testid="exception-end" className={input} />
          </Field>
        </div>
        <Field className="grid gap-1 text-xs text-muted" label={t('settings.exceptions.reason')} error={errorOf('reason')} errorTestId="error-exception-reason">
          <input name="exception-reason"
            type="text"
            value={form.reason}
            onChange={(e) => change({ reason: e.target.value })}
            placeholder={t('settings.exceptions.reasonPlaceholder')}
            data-testid="exception-reason"
            className={input}
            maxLength={EXCEPTION_REASON_MAX + 20}
          />
        </Field>
        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid="exception-form-error">
            {serverError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} data-testid="exception-save" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
            {editing ? t('settings.exceptions.saveChanges') : t('settings.exceptions.add')}
          </button>
          {editing && (
            <button type="button" onClick={reset} data-testid="exception-cancel" className="touch-target rounded-control px-4 text-sm text-muted hover:bg-ink/5 hover:text-ink">
              {t('common.cancel')}
            </button>
          )}
          <span role="status" data-testid="exception-status" className="text-sm text-sentada">
            {status}
          </span>
        </div>
      </form>

      {items.length === 0 ? (
        <p className="rounded-control bg-background px-3 py-4 text-center text-sm text-muted" data-testid="exceptions-empty">
          {t('settings.exceptions.empty')}
        </p>
      ) : (
        <ul className="divide-y divide-line" data-testid="exception-list">
          {items.map((e) => (
            <li key={e.date} data-testid={`exception-${e.date}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  <span className="capitalize">{weekday(weekdayOf(e.date))}</span> {fmt.date(e.date)}
                </p>
                <p className="flex flex-wrap gap-x-3 text-sm text-muted">
                  <span>{e.open ? t('settings.exceptions.openHours', { start: e.start, end: e.end }) : t('settings.mode.closed')}</span>
                  {e.reason ? <span>{e.reason}</span> : null}
                </p>
                {e.upcoming > 0 && (
                  <p className="text-xs text-alerta" data-testid={`exception-upcoming-${e.date}`}>
                    {t('settings.exceptions.upcoming', { count: e.upcoming })}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => edit(e)} data-testid={`exception-edit-${e.date}`} className="touch-target rounded-control px-3 text-sm font-medium hover:bg-ink/5">
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => remove(e.date)}
                  aria-label={t('settings.exceptions.deleteAria', { date: e.date })}
                  data-testid={`exception-delete-${e.date}`}
                  className="touch-target rounded-control px-3 text-sm text-cancelada hover:bg-cancelada/10 disabled:opacity-60"
                >
                  {t('common.delete')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
