import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useT } from '../../i18n/react'
import { Field } from '../field'
import { WEEKDAY_ORDER } from '../../lib/availability'
import { KIND_LABEL, countLabel, describeLimit, describeRestriction, describeScope, limitInputSchema, type CapacityLimit } from '../../lib/capacity-limits'
import { LimitKind } from '../../lib/stored-values'
import { fieldErrors } from '../../lib/reservations'
import { deleteLimit, saveLimit } from '../../server/api'
import { refusalScroll, reveal, useSeen } from '../config-conflict'
import { saveAnswer } from '../../lib/save-answer'

type Scope = 'days' | 'date'
type Form = { kind: LimitKind; scope: Scope; days: number[]; date: string; start: string; end: string; max: string; zone: string; paxMin: string; paxMax: string }

const input = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary disabled:opacity-40'
const EMPTY: Form = { kind: LimitKind.people, scope: 'days', days: [], date: '', start: '20:00', end: '22:00', max: '', zone: '', paxMin: '', paxMax: '' }

type Props = { today: string; items: CapacityLimit[]; zones: { id: number; name: string }[]; version: string }

// Limits on people or reservations per slot, on weekdays or on a specific date.
// Saving an identical limit (type, scope, slot and restriction) updates its maximum; to change anything else, delete it and create another.
export function LimitsEditor({ today, items, zones, version }: Props) {
  const { t, tr, trFields, weekday } = useT()
  const router = useRouter()
  const [form, setForm] = useState<Form>(EMPTY)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const [seen, discard] = useSeen(version, form, EMPTY)

  const payload = {
    kind: form.kind,
    ...(form.scope === 'days' ? { days: form.days } : { date: form.date }),
    start: form.start,
    end: form.end,
    max: form.max.trim() === '' ? undefined : Number(form.max),
    zoneId: form.zone === '' ? null : Number(form.zone),
    paxMin: form.paxMin.trim() === '' ? null : Number(form.paxMin),
    paxMax: form.paxMax.trim() === '' ? null : Number(form.paxMax),
  }
  const parsed = limitInputSchema(today).safeParse(payload)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (f: string) => serverFields[f] ?? (submitted ? clientErrors[f] : undefined)
  const scopeError = errorOf('scope') ?? errorOf('days') ?? errorOf('date')

  // Accepts a function so several consecutive changes (e.g. ticking days) don't overwrite the previous state.
  const change = (patch: Partial<Form> | ((f: Form) => Partial<Form>)) => {
    setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }))
    setStatus(null)
    setServerFields({})
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setStatus(null)
    setServerError(null)
    setServerFields({})
    if (!parsed.success) return
    setBusy(true)
    try {
      const res = saveAnswer(await saveLimit({ data: { seen, form: payload } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) {
        setForm(EMPTY)
        setSubmitted(false)
        setServerFields({})
        setStatus(res.changes === 0 ? t('settings.noChanges') : t('settings.saved'))
        await router.invalidate({ sync: true })
      } else {
        if (res.stale) await router.invalidate({ sync: true })
        setServerError(tr(res.error))
        setServerFields(trFields(res.fields))
      }
    } catch {
      setServerError(t('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: number) {
    setStatus(null)
    setServerError(null)
    setServerFields({})
    setBusy(true)
    try {
      const res = saveAnswer(await deleteLimit({ data: { id, seen } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) setStatus(t('settings.deletedM'))
      await router.invalidate({ sync: true })
      if (!res.ok) setServerError(tr(res.error)) // after the reload: the router puts the old scroll position back then
    } catch {
      setServerError(t('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  const err = (id: string, msg: string | undefined) =>
    msg && (
      <p role="alert" data-testid={`error-limit-${id}`} className="text-xs text-cancelada">
        {msg}
      </p>
    )

  return (
    <section aria-labelledby="h-limites" data-testid="limits" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-limites" className="text-base font-semibold">
          {t('settings.limits.title')}
        </h2>
        <p className="text-sm text-muted">{t('settings.limits.description')}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-3" data-testid="limit-form">
        <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.kind')}>
            <select name="limit-kind" value={form.kind} onChange={(e) => change({ kind: e.target.value as LimitKind })} data-testid="limit-kind" className={input}>
              <option value={LimitKind.people}>{t('settings.limits.kind.people')}</option>
              <option value={LimitKind.bookings}>{t('settings.limits.kind.bookings')}</option>
            </select>
          </Field>
          <fieldset className="grid gap-1" data-testid="limit-scope">
            <legend className="text-xs text-muted">{t('settings.limits.scope')}</legend>
            <div role="radiogroup" aria-label={t('settings.limits.scopeAria')} className="flex gap-1 rounded-control bg-background p-1">
              {(['days', 'date'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={form.scope === s}
                  data-testid={`limit-scope-${s}`}
                  onClick={() => change({ scope: s })}
                  className={`touch-target flex-1 rounded-[8px] px-3 text-sm font-medium ${form.scope === s ? 'bg-primary text-on-primary' : 'text-ink hover:bg-ink/5'}`}
                >
                  {s === 'days' ? t('settings.limits.scope.days') : t('settings.field.date')}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        {form.scope === 'days' ? (
          <div role="group" aria-label={t('settings.limits.scope.days')} className="flex flex-wrap gap-1" data-testid="limit-days">
            {WEEKDAY_ORDER.map((d) => {
              const on = form.days.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={weekday(d)}
                  data-testid={`limit-day-${d}`}
                  onClick={() => change((f) => ({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] }))}
                  className={`touch-target flex-1 rounded-control px-3 text-sm font-medium capitalize ${on ? 'bg-primary text-on-primary' : 'bg-background text-ink hover:bg-ink/5'}`}
                >
                  {weekday(d).slice(0, 3)}
                </button>
              )
            })}
          </div>
        ) : (
          <Field className="grid gap-1 text-xs text-muted sm:max-w-[11rem]" label={t('settings.field.date')}>
            <input name="limit-date" type="date" min={today} value={form.date} onChange={(e) => change({ date: e.target.value })} data-testid="limit-date" className={input} />
          </Field>
        )}
        {err('scope', scopeError)}

        <div className="grid gap-2 sm:grid-cols-3">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.from')} error={errorOf('start')} errorTestId="error-limit-start">
            <input name="limit-start" type="time" value={form.start} onChange={(e) => change({ start: e.target.value })} data-testid="limit-start" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.to')} error={errorOf('end')} errorTestId="error-limit-end">
            <input name="limit-end" type="time" value={form.end} onChange={(e) => change({ end: e.target.value })} data-testid="limit-end" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.max', { kind: KIND_LABEL[form.kind] })} error={errorOf('max')} errorTestId="error-limit-max">
            <input name="limit-max" type="number" inputMode="numeric" min={1} step={1} value={form.max} onChange={(e) => change({ max: e.target.value })} data-testid="limit-max" className={input} />
          </Field>
        </div>

        <div className="grid gap-2 sm:grid-cols-3" data-testid="limit-restriction">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.zone')} error={errorOf('zone')} errorTestId="error-limit-zone">
            <select name="limit-zone" value={form.zone} onChange={(e) => change({ zone: e.target.value })} data-testid="limit-zone" className={input}>
              <option value="">{t('settings.limits.zoneAll')}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.paxFrom')} error={errorOf('paxMin')} errorTestId="error-limit-paxMin">
            <input name="limit-pax-min" type="number" inputMode="numeric" min={1} step={1} value={form.paxMin} onChange={(e) => change({ paxMin: e.target.value })} data-testid="limit-pax-min" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.limits.paxTo')} error={errorOf('paxMax')} errorTestId="error-limit-paxMax">
            <input name="limit-pax-max" type="number" inputMode="numeric" min={1} step={1} value={form.paxMax} onChange={(e) => change({ paxMax: e.target.value })} data-testid="limit-pax-max" className={input} />
          </Field>
          <p className="text-xs text-muted sm:col-span-3">{t('settings.limits.restrictionHint')}</p>
        </div>

        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid="limit-form-error">
            {serverError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} data-testid="limit-save" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
            {t('settings.limits.save')}
          </button>
          <span role="status" data-testid="limit-status" className="text-sm text-sentada">
            {status}
          </span>
        </div>
      </form>

      {items.length === 0 ? (
        <p className="rounded-control bg-background px-3 py-4 text-center text-sm text-muted" data-testid="limits-empty">
          {t('settings.limits.empty')}
        </p>
      ) : (
        <ul className="divide-y divide-line" data-testid="limit-list">
          {items.map((l) => (
            <li key={l.id} data-testid={`limit-${l.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t('settings.limits.maxShort', { limit: countLabel(l.kind, l.max) })}</p>
                <p className="flex flex-wrap gap-x-3 text-sm text-muted">
                  <span className="first-letter:uppercase">{tr(describeScope(l))}</span>
                  <span className="tabular-nums">{l.start} - {l.end}</span>
                </p>
                {describeRestriction(l) && (
                  <p className="text-sm text-muted" data-testid={`limit-restriction-${l.id}`}>
                    {tr(describeRestriction(l)!)}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(l.id)}
                aria-label={t('settings.limits.deleteAria', { limit: describeLimit(l) })}
                data-testid={`limit-delete-${l.id}`}
                className="touch-target rounded-control px-3 text-sm text-cancelada hover:bg-cancelada/10 disabled:opacity-60"
              >
                {t('common.delete')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
