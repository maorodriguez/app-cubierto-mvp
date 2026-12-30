import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { blockedAt, zonedToEpoch } from '../../lib/block-range'
import { isValidDate } from '../../lib/dates'
import type { Plan } from '../../lib/floor-plan'
import { fieldErrors, NOTES_MAX, ORIGINS, reservationEditSchema, reservationSchema, type Reservation } from '../../lib/reservations'
import { createReservation, searchCustomers, updateReservation } from '../../server/api'
import { VipBadge } from '../customers/vip-badge'
import { BlockedBadge } from '../customers/blocked-badge'
import { IconClose } from '../icons'
import { Origin } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import { FormField } from '../form-field'
import { saveAnswer } from '../../lib/save-answer'

type Customer = Awaited<ReturnType<typeof searchCustomers>>[number]

type Props = {
  plan: Plan
  initial: { tableId?: string; date: string }
  // Edit mode: the customer is shown read-only and the rest starts from the current values.
  editing?: Reservation
  today: string
  onClose: () => void
  onCreated: (reservation: Reservation) => void
}

const input = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
const label = 'block space-y-1 text-sm font-medium'

// The people stepper is a group of buttons, not a single control: the visible text names the group and the error describes it.
function GroupField({ name, text, error, children }: { name: string; text: string; error?: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <div className={label} data-field={name} role="group" aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-error` : undefined}>
      <span id={`${id}-label`}>{text}</span>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs font-normal text-cancelada" data-testid={`error-${name}`}>
          {error}
        </p>
      )}
    </div>
  )
}

export function ReservationForm({ plan, initial, editing, today, onClose, onCreated }: Props) {
  const { t: tx, tr, trFields, origin: originName } = useT()
  const [name, setName] = useState('')
  const [countryCode, setCountryCode] = useState('+57')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [date, setDate] = useState(editing?.date ?? initial.date)
  const [time, setTime] = useState(editing?.time ?? '')
  const [pax, setPax] = useState(editing?.pax ?? 2)
  const [tableId, setTableId] = useState(editing?.tableId ?? initial.tableId ?? '')
  const [origin, setOrigin] = useState<Origin>(editing?.origin ?? Origin.phone)
  const [notes, setNotes] = useState(editing?.notes ?? '')

  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})

  // Customer search: queried after a 250 ms pause since the last keystroke in name or phone.
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<Customer[]>([])
  const [searchFailed, setSearchFailed] = useState(false)
  useEffect(() => {
    setSearchFailed(false)
    if (query.trim().length < 2) {
      setSuggestions([])
      return
    }
    let stale = false
    const t = setTimeout(async () => {
      try {
        const found = await searchCustomers({ data: { q: query } })
        if (!stale) setSuggestions(found)
      } catch {
        if (stale) return
        setSuggestions([])
        setSearchFailed(true)
      }
    }, 250)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [query])

  const fields = { date, time, pax, tableId, origin, notes }
  const values = { customer: { name, countryCode, phone, email }, ...fields }
  const parsed = editing ? reservationEditSchema.safeParse(fields) : reservationSchema.safeParse(values)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const show = (key: string) => (submitted || touched.has(key) ? (serverFields[key] ?? clientErrors[key]) : serverFields[key])
  const touch = (key: string) => setTouched((t) => new Set(t).add(key))
  // Editing the field that failed drops its message, and with it the general one (it would otherwise appear alone, repeating the text).
  const edit = (key: string) => {
    setServerFields(({ [key]: _gone, ...rest }) => rest)
    setServerError(null)
  }

  // Only tables with capacity for the given number of people are offered, grouped by zone. A table is left out when it is blocked
  // at the booking's start (the server checks the whole rotation window); a table blocked only for part of the day stays.
  const groups = useMemo(() => {
    const at = isValidDate(date) ? Math.max(zonedToEpoch(date, /^\d{2}:\d{2}$/.test(time) ? time : '00:00', plan.timezone), plan.serverNow) : plan.serverNow
    return plan.zones
      .map((z) => ({ zone: z, tables: plan.tables.filter((t) => t.zoneId === z.id && t.maxPax >= pax && (!blockedAt(t.blocks, at) || t.id === editing?.tableId)) }))
      .filter((g) => g.tables.length > 0)
  }, [plan, pax, editing, date, time])
  const tableFits = groups.some((g) => g.tables.some((t) => t.id === tableId))

  const firstRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => (firstRef.current ?? dialogRef.current?.querySelector<HTMLElement>('input, select'))?.focus(), [])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose()
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('input, select, textarea, button:not([disabled])')].filter((el) => el.tabIndex >= 0)
    const [first, last] = [focusable[0], focusable[focusable.length - 1]]
    if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
  }

  function pick(c: Customer) {
    setName(c.name)
    setCountryCode(c.countryCode)
    setPhone(c.phone)
    setEmail(c.email ?? '')
    setSuggestions([])
    setQuery('')
    setServerFields({})
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setServerError(null)
    if (!parsed.success || !tableFits) return
    setBusy(true)
    try {
      const res = saveAnswer(editing ? await updateReservation({ data: { id: editing.id, edit: fields } }) : await createReservation({ data: values }), 'reservation')
      if (res.ok) {
        onCreated(res.reservation)
        onClose()
      } else {
        setServerError(tr(res.error))
        setServerFields(trFields(res.fields))
      }
    } catch {
      setServerError(tx('settings.failed')) // expired session or network failure
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? tx('reservations.form.edit') : tx('reservations.form.new')}
        data-testid="reservation-form"
        onKeyDown={onKeyDown}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{editing ? tx('reservations.form.edit') : tx('reservations.form.new')}</h2>
          <button type="button" onClick={onClose} aria-label={tx('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>

        <form onSubmit={submit} noValidate className="space-y-4">
          {editing ? (
            <div className="space-y-1 rounded-control bg-background px-3 py-2 text-sm" data-testid="edit-customer">
              <p className="text-sm font-medium text-muted">{tx('reservations.card.customer')}</p>
              <p className="font-medium">{editing.customer?.name}</p>
              <p className="tabular-nums text-muted">
                {editing.customer?.countryCode} {editing.customer?.phone}
              </p>
            </div>
          ) : (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-muted">{tx('reservations.card.customer')}</legend>
            <div className="relative">
              <FormField name="customer.name" text={tx('reservations.form.name')} error={show('customer.name')}>
                <input name="name"
                  ref={firstRef}
                  className={input}
                  value={name}
                  autoComplete="off"
                  onChange={(e) => (setName(e.target.value), setQuery(e.target.value), edit('customer.name'))}
                  onBlur={() => touch('customer.name')}
                />
              </FormField>
              {suggestions.length > 0 && (
                <ul role="listbox" aria-label={tx('reservations.form.found')} className="absolute inset-x-0 top-full z-10 mt-1 rounded-card bg-surface p-1 shadow-overlay" data-testid="suggestions">
                  {suggestions.map((c) => (
                    <li key={c.id} role="option" aria-selected={false}>
                      <button type="button" onClick={() => pick(c)} className="touch-target w-full rounded-control px-3 text-left text-sm hover:bg-ink/5">
                        <span className="font-medium">{c.name}</span>
                        {c.vip && (
                          <>
                            {' '}
                            <VipBadge />
                          </>
                        )}
                        {c.blocked && (
                          <>
                            {' '}
                            <BlockedBadge />
                          </>
                        )}{' '}
                        <span className="tabular-nums text-muted">{c.countryCode} {c.phone}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid grid-cols-[5rem_1fr] gap-2">
              <FormField name="customer.countryCode" text={tx('reservations.form.countryCode')} error={show('customer.countryCode')}>
                <input name="countryCode" autoComplete="off" className={input} value={countryCode} onChange={(e) => (setCountryCode(e.target.value), edit('customer.countryCode'))} onBlur={() => touch('customer.countryCode')} />
              </FormField>
              <FormField name="customer.phone" text={tx('reservations.form.phone')} error={show('customer.phone')}>
                <input name="phone"
                  className={input}
                  inputMode="tel"
                  value={phone}
                  autoComplete="off"
                  onChange={(e) => (setPhone(e.target.value), setQuery(e.target.value), edit('customer.phone'))}
                  onBlur={() => touch('customer.phone')}
                />
              </FormField>
            </div>
            <FormField name="customer.email" text={tx('reservations.form.email')} error={show('customer.email')}>
              <input name="email" autoComplete="off" className={input} type="email" value={email} onChange={(e) => (setEmail(e.target.value), edit('customer.email'))} onBlur={() => touch('customer.email')} />
            </FormField>
            {searchFailed && (
              <p role="alert" className="text-xs text-cancelada" data-testid="search-error">
                {tx('customers.blacklist.failed')}
              </p>
            )}
          </fieldset>
          )}

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-muted">{tx('reservations.type.booking')}</legend>
            <div className="grid grid-cols-2 gap-2">
              <FormField name="date" text={tx('reservations.form.date')} error={show('date')}>
                <input name="date" className={input} type="date" min={today} value={date} onChange={(e) => (setDate(e.target.value), edit('date'))} onBlur={() => touch('date')} />
              </FormField>
              <FormField name="time" text={tx('reservations.form.time')} error={show('time')}>
                <input name="time" className={input} type="time" step={900} value={time} onChange={(e) => (setTime(e.target.value), edit('time'))} onBlur={() => touch('time')} />
              </FormField>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <GroupField name="pax" text={tx('reservations.people')} error={show('pax')}>
                <div className="flex items-center gap-2">
                  <button type="button" aria-label={tx('reservations.fewerPeople')} disabled={pax <= 1} onClick={() => (setPax(pax - 1), edit('pax'))} className="touch-target rounded-control bg-ink/5 text-lg disabled:opacity-40">−</button>
                  <output className="w-8 text-center font-semibold tabular-nums" data-testid="form-pax">{pax}</output>
                  <button type="button" aria-label={tx('reservations.morePeople')} onClick={() => (setPax(pax + 1), edit('pax'))} className="touch-target rounded-control bg-ink/5 text-lg">+</button>
                </div>
              </GroupField>
              <FormField name="tableId" text={tx('reservations.table')} error={show('tableId') ?? (submitted && tableId && !tableFits ? tx('reservations.form.tableCapacity') : undefined)}>
                <select name="tableId" className={input} value={tableFits ? tableId : ''} onChange={(e) => (setTableId(e.target.value), edit('tableId'))} onBlur={() => touch('tableId')}>
                  <option value="">{tx('reservations.chooseTable')}</option>
                  {groups.map((g) => (
                    <optgroup key={g.zone.id} label={g.zone.name}>
                      {g.tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {tx('reservations.tableOption', { id: t.id, max: t.maxPax })}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </FormField>
            </div>
            <FormField name="origin" text={tx('reservations.form.origin')} error={show('origin')}>
              <select name="origin" className={input} value={origin} onChange={(e) => setOrigin(e.target.value as Origin)}>
                {ORIGINS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {originName(o.value)[0].toUpperCase() + originName(o.value).slice(1)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField name="notes" text={tx('reservations.form.notes')} error={show('notes')}>
              <textarea name="notes" className={`${input} h-20 py-2`} value={notes} maxLength={NOTES_MAX + 50} onChange={(e) => setNotes(e.target.value)} onBlur={() => touch('notes')} />
            </FormField>
          </fieldset>

          {serverError && !Object.keys(serverFields).length && (
            <p role="alert" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada" data-testid="form-error">
              {serverError}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="touch-target flex-1 rounded-control bg-ink/5 text-sm">
              {tx('common.cancel')}
            </button>
            <button type="submit" disabled={busy} className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60">
              {editing ? tx('reservations.form.saveChanges') : tx('reservations.form.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
