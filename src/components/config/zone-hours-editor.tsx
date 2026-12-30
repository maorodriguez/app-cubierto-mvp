import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useT } from '../../i18n/react'
import { Field } from '../field'
import { WEEKDAY_ORDER } from '../../lib/availability'
import { describeDays } from '../../lib/capacity-limits'
import { fieldErrors } from '../../lib/reservations'
import { zoneHoursInputSchema, type ZoneHoursRow } from '../../lib/zone-hours'
import { deleteZoneHours, saveZoneHours } from '../../server/api'
import { LastChange, LastChangeHeading } from '../last-change'
import { refusalScroll, reveal, useSeen } from '../config-conflict'
import { rowVersion } from '../../lib/config-version'
import { saveAnswer } from '../../lib/save-answer'
import { reloadUnlessSilent } from '../server-answers'

type Form = { zone: string; days: number[]; start: string; end: string }

const input = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary disabled:opacity-40'
const EMPTY: Form = { zone: '', days: [], start: '12:00', end: '16:00' }

type Props = { items: ZoneHoursRow[]; zones: { id: number; name: string }[]; timezone: string }

// Booking intervals per zone and weekdays. Saving the same interval again changes nothing; to change one, delete it and add another.
export function ZoneHoursEditor({ items, zones, timezone }: Props) {
  const { t, tr, trFields, weekday } = useT()
  const router = useRouter()
  const [form, setForm] = useState<Form>(EMPTY)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const [seen, discard] = useSeen(rowVersion(items), { ...form, zone: '' }, EMPTY) // a zone alone starts nothing: it stays chosen after a save

  const payload = { zoneId: form.zone === '' ? undefined : Number(form.zone), days: form.days, start: form.start, end: form.end }
  const parsed = zoneHoursInputSchema.safeParse(payload)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (f: string) => serverFields[f] ?? (submitted ? clientErrors[f] : undefined)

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
    if (!parsed.success) return
    setBusy(true)
    try {
      const res = saveAnswer(await saveZoneHours({ data: { seen, form: payload } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) {
        setForm((f) => ({ ...EMPTY, zone: f.zone })) // keeps the zone to add its next interval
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
      setServerError(t('settings.zoneHours.failed')) // expired session or network failure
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
      const res = saveAnswer(await deleteZoneHours({ data: { id, seen } }), 'changes')
      if (res.ok ? res.changes : res.stale) discard()
      if (res.ok) setStatus(t('settings.deletedM'))
      else error = tr(res.error)
    } catch {
      answered = false
      error = t('settings.zoneHours.failed')
    } finally {
      // Also after a failure: it may already be gone. Not with the server silent: the reload would replace the screen.
      await reloadUnlessSilent(answered, () => router.invalidate({ sync: true }).catch(() => {}))
      setServerError(error) // after the reload: the router puts the old scroll position back then
      setBusy(false)
    }
  }

  const err = (id: string, msg: string | undefined) =>
    msg && (
      <p role="alert" data-testid={`error-zone-hours-${id}`} className="text-xs text-cancelada">
        {msg}
      </p>
    )

  const byZone = zones.map((z) => ({ zone: z, rows: items.filter((i) => i.zoneId === z.id) })).filter((g) => g.rows.length > 0)

  return (
    <section aria-labelledby="h-zone-hours" data-testid="zone-hours" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-zone-hours" className="text-base font-semibold">
          {t('settings.zoneHours.title')}
        </h2>
        <p className="text-sm text-muted">{t('settings.zoneHours.description')}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-3" data-testid="zone-hours-form">
        <Field className="grid gap-1 text-xs text-muted sm:max-w-[16rem]" label={t('settings.zoneHours.zone')} error={errorOf('zone')} errorTestId="error-zone-hours-zone">
          <select name="zone-hours-zone" value={form.zone} onChange={(e) => change({ zone: e.target.value })} data-testid="zone-hours-zone" className={input}>
            <option value="">{t('settings.zoneHours.choose')}</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>

        <div role="group" aria-label={t('settings.zoneHours.days')} className="flex flex-wrap gap-1" data-testid="zone-hours-days">
          {WEEKDAY_ORDER.map((d) => {
            const on = form.days.includes(d)
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={weekday(d)}
                data-testid={`zone-hours-day-${d}`}
                onClick={() => change((f) => ({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] }))}
                className={`touch-target flex-1 rounded-control px-3 text-sm font-medium capitalize ${on ? 'bg-primary text-on-primary' : 'bg-background text-ink hover:bg-ink/5'}`}
              >
                {weekday(d).slice(0, 3)}
              </button>
            )
          })}
        </div>
        {err('days', errorOf('days'))}

        <div className="grid gap-2 sm:grid-cols-2 sm:max-w-[24rem]">
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.zoneHours.from')} error={errorOf('start')} errorTestId="error-zone-hours-start">
            <input name="zone-hours-start" type="time" value={form.start} onChange={(e) => change({ start: e.target.value })} data-testid="zone-hours-start" className={input} />
          </Field>
          <Field className="grid gap-1 text-xs text-muted" label={t('settings.zoneHours.to')} error={errorOf('end')} errorTestId="error-zone-hours-end">
            <input name="zone-hours-end" type="time" value={form.end} onChange={(e) => change({ end: e.target.value })} data-testid="zone-hours-end" className={input} />
          </Field>
        </div>

        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid="zone-hours-form-error">
            {serverError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} data-testid="zone-hours-save" className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
            {t('settings.zoneHours.save')}
          </button>
          <span role="status" data-testid="zone-hours-status" className="text-sm text-sentada">
            {status}
          </span>
        </div>
      </form>

      {byZone.length === 0 ? (
        <p className="rounded-control bg-background px-3 py-4 text-center text-sm text-muted" data-testid="zone-hours-empty">
          {t('settings.zoneHours.empty')}
        </p>
      ) : (
        <div className="space-y-3" data-testid="zone-hours-list">
          <LastChangeHeading className="mr-[6.5rem]" />
          {byZone.map(({ zone, rows }) => (
            <div key={zone.id} data-testid={`zone-hours-zone-${zone.id}`}>
              <h3 className="text-sm font-semibold">{zone.name}</h3>
              <ul className="divide-y divide-line">
                {rows.map((r) => (
                  <li key={r.id} data-testid={`zone-hours-${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 lg:grid-cols-[minmax(0,1fr)_15rem_6rem]">
                    <p className="flex flex-wrap gap-x-3 text-sm text-muted">
                      <span className="first-letter:uppercase">{tr(describeDays(r.weekdays))}</span>
                      <span className="tabular-nums">{r.start} - {r.end}</span>
                    </p>
                    <LastChange stamp={r.stamp} timezone={timezone} column className="col-span-full row-start-2 lg:col-span-1 lg:col-start-2 lg:row-start-1" />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => remove(r.id)}
                      aria-label={t('settings.zoneHours.deleteAria', { zone: r.zoneName, days: describeDays(r.weekdays), start: r.start, end: r.end })}
                      data-testid={`zone-hours-delete-${r.id}`}
                      className="touch-target col-start-2 row-start-1 justify-self-end rounded-control px-3 text-sm text-cancelada hover:bg-cancelada/10 disabled:opacity-60 lg:col-start-3"
                    >
                      {t('common.delete')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
