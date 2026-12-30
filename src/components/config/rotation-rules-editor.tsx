import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useT } from '../../i18n/react'
import { Field } from '../field'
import { WEEKDAY_ORDER } from '../../lib/availability'
import { fieldErrors } from '../../lib/reservations'
import { describeRotationRestriction, rotationRuleInputSchema, type RotationRow } from '../../lib/rotation'
import { deleteRotationRule, saveRotationRule } from '../../server/api'
import { LastChange, LastChangeHeading } from '../last-change'
import { refusalScroll, reveal, useSeen } from '../config-conflict'
import { rowVersion } from '../../lib/config-version'
import { saveAnswer } from '../../lib/save-answer'
import { reloadUnlessSilent } from '../server-answers'

type Form = { zone: string; paxMin: string; paxMax: string; days: number[]; minutes: string }

const input = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary disabled:opacity-40'
const EMPTY: Form = { zone: '', paxMin: '', paxMax: '', days: [], minutes: '' }
const num = (s: string) => (s.trim() === '' ? null : Number(s))

type Props = { items: RotationRow[]; zones: { id: number; name: string }[]; timezone: string }

// Rotation time for bookings of a zone, a party size range and/or some weekdays. Saving the same restriction updates its minutes.
export function RotationRulesEditor({ items, zones, timezone }: Props) {
  const { t, tr, trFields, weekday } = useT()
  const router = useRouter()
  const [form, setForm] = useState<Form>(EMPTY)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const [seen, discard] = useSeen(rowVersion(items), form, EMPTY)

  const payload = { zoneId: form.zone === '' ? null : Number(form.zone), paxMin: num(form.paxMin), paxMax: num(form.paxMax), days: form.days, minutes: num(form.minutes) ?? undefined }
  const parsed = rotationRuleInputSchema.safeParse(payload)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (f: string) => serverFields[f] ?? (submitted ? clientErrors[f] : undefined)

  // Accepts a function so several consecutive changes (e.g. ticking days) don't overwrite the previous state.
  const change = (patch: Partial<Form> | ((f: Form) => Partial<Form>)) => {
    setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }))
    setStatus(null)
    setServerError(null)
    setServerFields({})
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setStatus(null)
    setServerError(null)
    if (!parsed.success) return
    setBusy(true)
    try {
      const res = saveAnswer(await saveRotationRule({ data: { seen, form: payload } }), 'changes')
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
      setServerError(t('settings.rotation.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: number) {
    let error: string | null = null
    let answered = true
    setStatus(null)
    setServerError(null)
    setServerFields({})
    setBusy(true)
    try {
      const res = saveAnswer(await deleteRotationRule({ data: { id, seen } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) setStatus(t('settings.deletedF'))
      else error = tr(res.error)
    } catch {
      answered = false
      error = t('settings.rotation.failed')
    } finally {
      // Also after a failure: it may already be gone. Not with the server silent: the reload would replace the screen.
      await reloadUnlessSilent(answered, () => router.invalidate({ sync: true }).catch(() => {}))
      setServerError(error) // after the reload: the router puts the old scroll position back then
      setBusy(false)
    }
  }

  const err = (id: string, msg: string | undefined) =>
    msg && (
      <p role="alert" data-testid={`error-rotation-${id}`} className="text-xs text-cancelada">
        {msg}
      </p>
    )

  return (
    <section aria-labelledby="h-rotation" data-testid="rotation-rules" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-rotation" className="text-base font-semibold">
          {t('settings.rotation.title')}
        </h2>
        <p className="text-sm text-muted">{t('settings.rotation.description')}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-3" data-testid="rotation-form">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.rotation.zone')} error={errorOf('zone')} errorTestId="error-rotation-zone">
            <select name="rotation-zone" value={form.zone} onChange={(e) => change({ zone: e.target.value })} data-testid="rotation-zone" className={input}>
              <option value="">{t('settings.rotation.zoneAll')}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.rotation.paxFrom')} error={errorOf('paxMin')} errorTestId="error-rotation-paxMin">
            <input name="rotation-pax-min" type="number" inputMode="numeric" min={1} step={1} value={form.paxMin} onChange={(e) => change({ paxMin: e.target.value })} data-testid="rotation-pax-min" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.rotation.paxTo')} error={errorOf('paxMax')} errorTestId="error-rotation-paxMax">
            <input name="rotation-pax-max" type="number" inputMode="numeric" min={1} step={1} value={form.paxMax} onChange={(e) => change({ paxMax: e.target.value })} data-testid="rotation-pax-max" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.rotation.minutes')} error={errorOf('minutes')} errorTestId="error-rotation-minutes">
            <input name="rotation-minutes" type="number" inputMode="numeric" min={15} max={480} step={1} value={form.minutes} onChange={(e) => change({ minutes: e.target.value })} data-testid="rotation-minutes" className={input} />
          </Field>
        </div>
        <div className="grid gap-1">
          <span className="text-xs text-muted" id="rotation-days-label">
            {t('settings.rotation.days')}
          </span>
          <div role="group" aria-labelledby="rotation-days-label" className="flex flex-wrap gap-1" data-testid="rotation-days">
            {WEEKDAY_ORDER.map((d) => {
              const on = form.days.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={weekday(d)}
                  data-testid={`rotation-day-${d}`}
                  onClick={() => change((f) => ({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] }))}
                  className={`touch-target flex-1 rounded-control px-3 text-sm font-medium capitalize ${on ? 'bg-primary text-on-primary' : 'bg-background text-ink hover:bg-ink/5'}`}
                >
                  {weekday(d).slice(0, 3)}
                </button>
              )
            })}
          </div>
          <p className="text-xs text-muted">{t('settings.rotation.daysHint')}</p>
          {err('days', errorOf('days'))}
        </div>
        {err('restriction', errorOf('restriction'))}

        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid="rotation-form-error">
            {serverError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} data-testid="rotation-save" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
            {t('settings.rotation.save')}
          </button>
          <span role="status" data-testid="rotation-status" className="text-sm text-sentada">
            {status}
          </span>
        </div>
      </form>

      {items.length === 0 ? (
        <p className="rounded-control bg-background px-3 py-4 text-center text-sm text-muted" data-testid="rotation-empty">
          {t('settings.rotation.empty')}
        </p>
      ) : (
        <div>
          <LastChangeHeading className="mr-[6.5rem]" />
          <ul className="divide-y divide-line" data-testid="rotation-list">
            {items.map((r) => {
              const line = t('settings.rotation.ruleLine', { restriction: describeRotationRestriction(r), minutes: r.minutes })
              return (
                <li key={r.id} data-testid={`rotation-${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 lg:grid-cols-[minmax(0,1fr)_15rem_6rem]">
                  <p className="text-sm first-letter:uppercase">{line}</p>
                  <LastChange stamp={r.stamp} timezone={timezone} column className="col-span-full row-start-2 lg:col-span-1 lg:col-start-2 lg:row-start-1" />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => remove(r.id)}
                    aria-label={t('settings.rotation.deleteAria', { rule: line })}
                    data-testid={`rotation-delete-${r.id}`}
                    className="touch-target col-start-2 row-start-1 justify-self-end rounded-control px-3 text-sm text-cancelada hover:bg-cancelada/10 disabled:opacity-60 lg:col-start-3"
                  >
                    {t('common.delete')}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
