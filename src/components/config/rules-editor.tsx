import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useT } from '../../i18n/react'
import { Field } from '../field'
import { hoursToMinutes, minutesToHours, rulesInputSchema, type Rules } from '../../lib/availability'
import { fieldErrors } from '../../lib/reservations'
import type { Stamp } from '../../lib/stamp'
import { saveRules } from '../../server/api'
import { LastChange } from '../last-change'
import { peek, refusalScroll, reveal, useDropWhileSaving, useFocusInForm, useHeld } from '../config-conflict'
import { stampVersion } from '../../lib/config-version'
import { saveAnswer } from '../../lib/save-answer'

const input = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary aria-readonly:opacity-40'

const toNumber = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s))

type Values = Pick<Rules, 'rotationMinutes' | 'anticipationMinutes' | 'maxAdvanceDays'>
type Props = { rules: Values; stamps: Partial<Record<keyof Values, Stamp>>; timezone: string }

// The decimal mark of the language; either one is accepted when typed.
const mark = (s: string, locale: string) => (locale === 'es' ? s.replace('.', ',') : s.replace(',', '.'))
const hours = (r: Values, locale: string) => mark(String(minutesToHours(r.anticipationMinutes)), locale)
const days = (r: Values) => (r.maxAdvanceDays === null ? '' : String(r.maxAdvanceDays))

export function RulesEditor({ rules, stamps, timezone }: Props) {
  const { t, tr, trFields, locale } = useT()
  const router = useRouter()
  const [rotation, setRotation] = useState(String(rules.rotationMinutes))
  const [anticipation, setAnticipation] = useState(hours(rules, locale))
  const [maxDays, setMaxDays] = useState(days(rules))
  useEffect(() => setAnticipation((s) => mark(s, locale)), [locale])
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const drop = useDropWhileSaving(busy)
  // An empty maximum means "no limit".
  const payload = { rotationMinutes: toNumber(rotation), anticipationMinutes: hoursToMinutes(anticipation), maxAdvanceDays: toNumber(maxDays) ?? null }
  // By value, not by text: "1,5" and "1.5" are the same time.
  const differs = (r: Values) => payload.rotationMinutes !== r.rotationMinutes || payload.anticipationMinutes !== r.anticipationMinutes || payload.maxAdvanceDays !== r.maxAdvanceDays
  const focus = useFocusInForm()
  const [held, discard] = useHeld(
    { rules, stamps },
    (d) => stampVersion(d.stamps),
    (d) => focus.focused || differs(d.rules),
    (d) => {
      // Only after a save of this form is it refilled with the focus inside: a refused one, or one someone else wrote right after.
      if (focus.focused && !focus.onButton && differs(d.rules)) focus.leave()
      setRotation(String(d.rules.rotationMinutes))
      setAnticipation(hours(d.rules, locale))
      setMaxDays(days(d.rules))
      if (busy) return
      // someone else's values, not the ones these notices are about
      setSaved(null)
      drop.clear()
    },
  )

  const parsed = rulesInputSchema.safeParse(payload)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (k: string) => serverFields[k] ?? (submitted ? clientErrors[k] : undefined)
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (drop.refused(e)) return
    set(e.target.value)
    setSaved(null)
    setServerFields({})
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return // Enter again: the button does not block it, staying enabled to keep the focus
    setSubmitted(true)
    drop.clear()
    setSaved(null)
    setServerError(null)
    setServerFields({})
    if (!parsed.success) return
    setBusy(true)
    try {
      const res = saveAnswer(await saveRules({ data: { seen: stampVersion(held.stamps), form: payload } }), 'changes')
      if (res.ok) {
        if (res.changes) discard()
        setServerFields({})
        setSaved(res.changes === 0 ? t('settings.noChanges') : t('settings.saved'))
        await router.invalidate({ sync: true }) // the inputs stay locked until the stored values are in
      } else {
        if (res.stale) {
          discard()
          setSubmitted(false)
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

  return (
    <section aria-labelledby="h-reglas" data-testid="rules-editor" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-reglas" className="text-base font-semibold">{t('settings.rules.title')}</h2>
      </header>
      <form method="post" onSubmit={submit} onFocus={focus.onFocus} onBlur={focus.onBlur} noValidate className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="min-w-0">
            <Field className="grid gap-1 text-sm font-medium" field="rotationMinutes" label={t('settings.rules.rotation.label')} hint={t('settings.rules.rotation.hint')} error={errorOf('rotationMinutes')} errorTestId="error-rotationMinutes">
              <input name="rotation" className={input} inputMode="numeric" value={rotation} onChange={edit(setRotation)} aria-readonly={busy} data-testid="rotation" />
            </Field>
            <LastChange stamp={held.stamps.rotationMinutes} timezone={timezone} className="mt-1" />
          </div>
          <div className="min-w-0">
            <Field className="grid gap-1 text-sm font-medium" field="anticipationMinutes" label={t('settings.rules.anticipation.label')} hint={t('settings.rules.anticipation.hint')} error={errorOf('anticipationMinutes')} errorTestId="error-anticipationMinutes">
              <input name="anticipation" className={input} inputMode="decimal" value={anticipation} onChange={edit(setAnticipation)} aria-readonly={busy} data-testid="anticipation" />
            </Field>
            <LastChange stamp={held.stamps.anticipationMinutes} timezone={timezone} className="mt-1" />
          </div>
          <div className="min-w-0">
            <Field className="grid gap-1 text-sm font-medium" field="maxAdvanceDays" label={t('settings.rules.maxDays.label')} hint={t('settings.rules.maxDays.hint')} error={errorOf('maxAdvanceDays')} errorTestId="error-maxAdvanceDays">
              <input name="max-days" className={input} inputMode="numeric" value={maxDays} onChange={edit(setMaxDays)} aria-readonly={busy} data-testid="max-days" />
            </Field>
            <LastChange stamp={held.stamps.maxAdvanceDays} timezone={timezone} className="mt-1" />
          </div>
        </div>
        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid="form-error-rules">
            {serverError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" aria-disabled={busy} data-testid="save-rules" onMouseDown={focus.onMouseDown} className="touch-target shrink-0 rounded-control bg-primary px-5 text-sm font-medium text-on-primary aria-disabled:opacity-60">
            {t('common.save')}
          </button>
          <span role="status" data-testid="saved-rules" className="text-sm text-sentada">
            {saved}
            {drop.dropped && (
              <span ref={peek} className="text-muted" data-testid="dropped-rules">
                {' '}
                {t('settings.typedWhileSaving')}
              </span>
            )}
          </span>
        </div>
      </form>
    </section>
  )
}
