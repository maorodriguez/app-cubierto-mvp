import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useT } from '../../i18n/react'
import { WEEKDAY_ORDER, scheduleInputSchema, type Kind, type WeekSchedule } from '../../lib/availability'
import { fieldErrors } from '../../lib/reservations'
import type { Stamp } from '../../lib/stamp'
import { saveSchedule } from '../../server/api'
import { LastChange, LastChangeHeading } from '../last-change'
import { peek, refusalScroll, reveal, useDropWhileSaving, useFocusInForm, useHeld } from '../config-conflict'
import { stampVersion } from '../../lib/config-version'
import { saveAnswer } from '../../lib/save-answer'

type Mode = 'none' | 'closed' | 'open'
type Row = { weekday: number; mode: Mode; start: string; end: string }

const input = 'h-11 min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary disabled:opacity-40 aria-readonly:opacity-40'

const initialRows = (week: WeekSchedule): Row[] =>
  WEEKDAY_ORDER.map((weekday) => {
    const d = week[weekday]
    return { weekday, mode: !d ? 'none' : d.open ? 'open' : 'closed', start: d?.open ? d.start : '12:00', end: d?.open ? d.end : '22:00' }
  })

// What a save sends of each row: the hours of a day that is not open are not stored.
const daysOf = (rows: Row[]) => rows.map((r) => ({ weekday: r.weekday, mode: r.mode, ...(r.mode === 'open' ? { start: r.start, end: r.end } : {}) }))

type Props = { kind: Kind; title: string; description: string; week: WeekSchedule; stamps: Partial<Record<number, Stamp>>; timezone: string }

// Seven rows from Monday to Sunday: Undefined (restricts nothing), Closed, or Open with start and end times.
// Saves the whole schedule at once; the server compares and records only what changes.
export function ScheduleEditor({ kind, title, description, week, stamps, timezone }: Props) {
  const { t, tr, trFields, weekday } = useT()
  const router = useRouter()
  const [rows, setRows] = useState<Row[]>(() => initialRows(week))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const drop = useDropWhileSaving(busy)
  const focus = useFocusInForm()
  // Whether the form would send something else than what `w` stores.
  const differs = (w: WeekSchedule) => JSON.stringify(daysOf(rows)) !== JSON.stringify(daysOf(initialRows(w)))
  const [held, discard] = useHeld(
    { week, stamps },
    (d) => stampVersion(d.stamps),
    // Every row, not `differs`: the hours of a day that is not open are not sent, and are not to be refilled away.
    (d) => focus.focused || JSON.stringify(rows) !== JSON.stringify(initialRows(d.week)),
    (d) => {
      // Refilled with the focus in a field only after a save of this form: a refused one, or one someone else wrote right after.
      if (focus.focused && !focus.onButton && differs(d.week)) focus.leave()
      setRows(initialRows(d.week))
      if (busy) return
      // someone else's values, not the ones these notices are about
      setSaved(null)
      drop.clear()
    },
  )

  const payload = { kind, days: daysOf(rows) }
  const parsed = scheduleInputSchema.safeParse(payload)
  const stamped = Object.keys(held.stamps).length > 0 // no empty column while nothing was ever saved
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (i: number) => serverFields[`days.${i}.start`] ?? serverFields[`days.${i}.end`] ?? (submitted ? (clientErrors[`days.${i}.start`] ?? clientErrors[`days.${i}.end`]) : undefined)

  const change = (i: number, patch: Partial<Row>, e: React.ChangeEvent<HTMLElement>) => {
    if (drop.refused(e)) return
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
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
      const res = saveAnswer(await saveSchedule({ data: { seen: stampVersion(held.stamps), form: payload } }), 'changes')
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
    <section aria-labelledby={`h-${kind}`} data-testid={`schedule-${kind}`} className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id={`h-${kind}`} className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-muted">{description}</p>
      </header>
      <form onSubmit={submit} onFocus={focus.onFocus} onBlur={focus.onBlur} noValidate className="space-y-3">
        {stamped && <LastChangeHeading />}
        <ul className={stamped ? 'space-y-4 lg:space-y-2' : 'space-y-2'}>
          {rows.map((r, i) => {
            const error = errorOf(i)
            return (
              <li key={r.weekday} data-testid={`day-${kind}-${r.weekday}`} className="space-y-1">
                <div className={`grid grid-cols-[6.5rem_1fr] items-center gap-2 sm:grid-cols-[7rem_9rem_1fr] ${stamped ? 'lg:grid-cols-[7rem_9rem_1fr_15rem]' : ''}`}>
                  <span className="text-sm font-medium capitalize">{weekday(r.weekday)}</span>
                  <select name={`mode-${kind}-${r.weekday}`}
                    aria-label={t('settings.schedule.dayState', { day: weekday(r.weekday) })}
                    data-testid={`mode-${kind}-${r.weekday}`}
                    aria-readonly={busy}
                    value={r.mode}
                    onChange={(e) => change(i, { mode: e.target.value as Mode }, e)}
                    className={input}
                  >
                    <option value="none">{t('settings.mode.none')}</option>
                    <option value="closed">{t('settings.mode.closed')}</option>
                    <option value="open">{t('settings.mode.open')}</option>
                  </select>
                  <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1">
                  <input name={`start-${kind}-${r.weekday}`}
                    type="time"
                    aria-label={t('settings.schedule.dayStart', { day: weekday(r.weekday) })}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `error-${kind}-${r.weekday}` : undefined}
                    data-testid={`start-${kind}-${r.weekday}`}
                    disabled={r.mode !== 'open'}
                    aria-readonly={busy}
                    value={r.start}
                    onChange={(e) => change(i, { start: e.target.value }, e)}
                    className={`${input}`}
                  />
                  <input name={`end-${kind}-${r.weekday}`}
                    type="time"
                    aria-label={t('settings.schedule.dayEnd', { day: weekday(r.weekday) })}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `error-${kind}-${r.weekday}` : undefined}
                    data-testid={`end-${kind}-${r.weekday}`}
                    disabled={r.mode !== 'open'}
                    aria-readonly={busy}
                    value={r.end}
                    onChange={(e) => change(i, { end: e.target.value }, e)}
                    className={`${input}`}
                  />
                  </div>
                  <LastChange stamp={held.stamps[r.weekday]} timezone={timezone} column className="col-span-full lg:col-span-1" />
                </div>
                {error && (
                  <p id={`error-${kind}-${r.weekday}`} role="alert" data-testid={`error-${kind}-${r.weekday}`} className="text-xs text-cancelada">
                    {error}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        {serverError && !Object.keys(serverFields).length && (
          <p ref={reveal} role="alert" className={`${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`} data-testid={`form-error-${kind}`}>
            {serverError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" aria-disabled={busy} data-testid={`save-${kind}`} onMouseDown={focus.onMouseDown} className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary aria-disabled:opacity-60">
            {t('common.save')}
          </button>
          <span role="status" data-testid={`saved-${kind}`} className="text-sm text-sentada">
            {saved}
            {drop.dropped && (
              <span ref={peek} className="text-muted" data-testid={`dropped-${kind}`}>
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
