import { useEffect, useRef, useState } from 'react'
import { customerFormSchema } from '../../lib/customers'
import { NOTES_MAX, fieldErrors } from '../../lib/reservations'
import { createCustomer, updateCustomer } from '../../server/api'
import { isMissingTagError, tagIdsToSend, type TagInfo } from '../../lib/tags'
import { TagPicker } from './tag-picker'
import type { CustomerRow } from '../../server/customers'
import { IconClose } from '../icons'
import { useT } from '../../i18n/react'
import { FormField } from '../form-field'
import type { TextKey } from '../../i18n/core'
import { saveAnswer } from '../../lib/save-answer'

type Props = { editing?: CustomerRow; allTags: TagInfo[]; onClose: () => void; onSaved: () => Promise<unknown> | void; onTagCreated: (tag: TagInfo) => void }

const input = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
const pad = (n: number | string) => String(n).padStart(2, '0')

// Create and edit share the form and schema with the server. The birthday (day and month, no year) is requested with two selectors.
export function CustomerForm({ editing, allTags, onClose, onSaved, onTagCreated }: Props) {
  const { t, tr, trFields } = useT()
  const [name, setName] = useState(editing?.name ?? '')
  const [countryCode, setCountryCode] = useState(editing?.countryCode ?? '+57')
  const [phone, setPhone] = useState(editing?.phone ?? '')
  const [email, setEmail] = useState(editing?.email ?? '')
  const [month, setMonth] = useState(editing?.birthday?.slice(0, 2) ?? '')
  const [day, setDay] = useState(editing?.birthday?.slice(3, 5) ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [vip, setVip] = useState(editing?.vip ?? false)
  const [tagIds, setTagIds] = useState<number[]>(editing?.tags.map((tag) => tag.id) ?? [])
  // Tags are sent only when the picker was used (otherwise the customer's tags stay as they are, even if changed elsewhere meanwhile) and
  // only the ones that still exist: those of the list plus the ones created in this form.
  const [tagsTouched, setTagsTouched] = useState(false)
  const [createdTags, setCreatedTags] = useState<number[]>([])

  const [submitted, setSubmitted] = useState(false)
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})

  const dialog = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])

  // Only a month or only a day is not a birthday: it is left at a value the schema rejects with its message.
  const birthday = month && day ? `${month}-${day}` : month || day ? 'incompleto' : ''
  const sent = tagIdsToSend(tagsTouched, tagIds, allTags, createdTags)
  const values = { name, countryCode, phone, email, birthday, notes, vip, ...(sent ? { tagIds: sent } : {}) }
  const parsed = customerFormSchema.safeParse(values)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const show = (k: string) => serverFields[k] ?? (submitted || touched.has(k) ? clientErrors[k] : undefined)
  const touch = (k: string) => setTouched((t) => new Set(t).add(k))
  const edit = (k: string) => setServerFields(({ [k]: _gone, ...rest }) => rest)

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose()
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input, select, textarea, button:not([disabled])')]
    const [a, z] = [items[0], items[items.length - 1]]
    if (e.shiftKey && document.activeElement === a) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus())
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setServerError(null)
    if (!parsed.success) return
    setBusy(true)
    try {
      const res = saveAnswer(editing ? await updateCustomer({ data: { id: editing.id, form: values } }) : await createCustomer({ data: values }), 'customer')
      if (res.ok) {
        onSaved()
        onClose()
      } else {
        setServerError(tr(res.error))
        setServerFields(trFields(res.fields))
        // A tag deleted elsewhere: reload the tag list so the ghost id is dropped, then clear that error so saving again works.
        if (isMissingTagError(res.fields?.tagIds)) {
          await onSaved()
          setServerError(null)
          setServerFields(({ tagIds: _gone, ...rest }) => rest)
        }
      }
    } catch {
      setServerError(t('customers.tags.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? t('customers.edit') : t('customers.form.create')}
        data-testid="customer-form"
        onKeyDown={onKeyDown}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{editing ? t('customers.edit') : t('customers.form.create')}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>
        <form onSubmit={submit} noValidate className="space-y-3">
          <FormField name="name" text={t('customers.form.name')} error={show('name')}>
            <input name="name" ref={first} className={input} value={name} autoComplete="off" onChange={(e) => (setName(e.target.value), edit('name'))} onBlur={() => touch('name')} />
          </FormField>
          <div className="grid grid-cols-[5rem_1fr] gap-2">
            <FormField name="countryCode" text={t('customers.form.countryCode')} error={show('countryCode')}>
              <input name="countryCode" autoComplete="off" className={input} value={countryCode} onChange={(e) => (setCountryCode(e.target.value), edit('countryCode'))} onBlur={() => touch('countryCode')} />
            </FormField>
            <FormField name="phone" text={t('customers.form.phone')} error={show('phone')}>
              <input name="phone" className={input} inputMode="tel" value={phone} autoComplete="off" onChange={(e) => (setPhone(e.target.value), edit('phone'))} onBlur={() => touch('phone')} />
            </FormField>
          </div>
          <FormField name="email" text={t('customers.form.email')} error={show('email')}>
            <input name="email" autoComplete="off" className={input} type="email" value={email} onChange={(e) => (setEmail(e.target.value), edit('email'))} onBlur={() => touch('email')} />
          </FormField>
          <fieldset className="space-y-1" data-field="birthday" aria-describedby={show('birthday') ? 'error-birthday' : undefined}>
            <legend className="text-sm font-medium">{t('customers.form.birthday')}</legend>
            <div className="grid grid-cols-2 gap-2">
              <select name="birth-day" aria-invalid={show('birthday') ? true : undefined} aria-label={t('customers.form.day')} data-testid="birth-day" className={input} value={day} onChange={(e) => (setDay(e.target.value), edit('birthday'), touch('birthday'))}>
                <option value="">{t('customers.form.day')}</option>
                {Array.from({ length: 31 }, (_, i) => (
                  <option key={i} value={pad(i + 1)}>
                    {i + 1}
                  </option>
                ))}
              </select>
              <select name="birth-month" aria-invalid={show('birthday') ? true : undefined} aria-label={t('customers.form.month')} data-testid="birth-month" className={input} value={month} onChange={(e) => (setMonth(e.target.value), edit('birthday'), touch('birthday'))}>
                <option value="">{t('customers.form.month')}</option>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i} value={pad(i + 1)}>
                    {t(`customers.month.${i + 1}` as TextKey)}
                  </option>
                ))}
              </select>
            </div>
            {show('birthday') && (
              <span id="error-birthday" role="alert" data-testid="error-birthday" className="block text-xs text-cancelada">
                {show('birthday')}
              </span>
            )}
          </fieldset>
          <FormField name="notes" text={t('customers.form.notes')} error={show('notes')}>
            <textarea name="notes" className={`${input} h-20 py-2`} value={notes} maxLength={NOTES_MAX + 50} onChange={(e) => (setNotes(e.target.value), edit('notes'))} onBlur={() => touch('notes')} />
          </FormField>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input name="customer-vip-check" type="checkbox" checked={vip} onChange={(e) => setVip(e.target.checked)} data-testid="customer-vip-check" className="size-5" />
            {t('customers.form.vip')}
          </label>
          <fieldset className="space-y-2" data-field="tagIds" aria-describedby={show('tagIds') ? 'error-tagIds' : undefined}>
            <legend className="text-sm font-medium">{t('customers.tags.title')}</legend>
            <TagPicker
              all={allTags}
              selected={tagIds}
              onChange={(ids) => {
                setTagIds(ids)
                setTagsTouched(true)
                edit('tagIds')
                return null
              }}
              onCreated={(tag) => (setCreatedTags((c) => [...c, tag.id]), onTagCreated(tag))}
            />
            {show('tagIds') && (
              <span id="error-tagIds" role="alert" data-testid="error-tagIds" className="block text-xs text-cancelada">
                {show('tagIds')}
              </span>
            )}
          </fieldset>
          {serverError && !Object.keys(serverFields).length && (
            <p role="alert" data-testid="customer-form-error" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada">
              {serverError}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="touch-target flex-1 rounded-control bg-ink/5 text-sm">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy} data-testid="customer-save" className="touch-target flex-1 rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60">
              {editing ? t('customers.saveChanges') : t('customers.form.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
