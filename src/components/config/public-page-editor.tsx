import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n/react'
import { savedVersion } from '../../lib/config-version'
import { publicContactSchema } from '../../lib/public-contact'
import { fieldErrors } from '../../lib/reservations'
import { getPublicProfile, savePublicProfile, setPublicPage } from '../../server/api'
import type { ContactState, PublicProfile, SwitchState } from '../../server/public-profile'
import { refusalScroll, reveal, useFocusInForm, useHeld } from '../config-conflict'
import { Field } from '../field'
import { LastChange } from '../last-change'
import { saveAnswer } from '../../lib/save-answer'

const input = 'h-11 w-full rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary aria-readonly:opacity-40'
const alert = `${refusalScroll} rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada`

// "Página pública": who can see the restaurant at /r/<slug> (docs/public-page.md). The switch and the contact details are
// saved apart: they live in different databases.
export function PublicPageEditor({ profile, timezone }: { profile: PublicProfile; timezone: string }) {
  const { t } = useT()
  return (
    <section aria-labelledby="h-public" data-testid="public-page-editor" className="space-y-3 rounded-card bg-surface p-4">
      <header>
        <h2 id="h-public" className="text-base font-semibold">{t('settings.public.title')}</h2>
      </header>
      <p className="text-sm text-muted">{t('settings.public.explain')}</p>
      <PageSwitch page={profile.page} slug={profile.slug} timezone={timezone} />
      <ContactForm contact={profile.contact} timezone={timezone} />
    </section>
  )
}

export function PageSwitch({ page, slug, timezone }: { page: SwitchState; slug: string; timezone: string }) {
  const { t, tr } = useT()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unknown, setUnknown] = useState(false) // the stored value could not be read: none is shown
  const control = useRef<HTMLElement | null>(null) // the switch, or the retry that takes its place
  const wasUnknown = useRef(false)
  // Before the scripts run a click would move the switch and save nothing, leaving it showing a state that was never stored.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const [held, , take] = useHeld(
    page,
    (p) => String(p.version),
    () => false,
    () => {
      setNotice(null)
      setError(null)
    },
    (fresh, shown) => fresh.version < shown.version,
  )

  // The switch takes the focus when "Reintentar" brings it back; the retry only when the focus left with the switch.
  useEffect(() => {
    const lost = globalThis.document?.activeElement === globalThis.document?.body
    if (unknown ? lost : wasUnknown.current) control.current?.focus()
    wasUnknown.current = unknown
  }, [unknown])

  const announce = (on: boolean) => setNotice(t(on ? 'settings.public.isOn' : 'settings.public.isOff'))

  // After a refused or failed change, and from "Reintentar": asked directly, since a failed route loader would replace the
  // tab and lose the typed contact details. `asked` only for a failed change, whose answer may have been lost on the way back.
  async function read(asked?: boolean, refused?: string) {
    try {
      const { page: stored } = await getPublicProfile()
      if (!stored) throw new Error('no usable answer') // a page in the server's place
      take(stored)
      setUnknown(false)
      if (refused) setError(refused)
      else if (asked === stored.on) announce(stored.on)
      else if (asked !== undefined) setError(t('settings.failed'))
    } catch {
      setUnknown(true)
    }
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setError(null)
    await action()
    setBusy(false)
  }

  const change = (on: boolean) =>
    run(async () => {
      try {
        const res = saveAnswer(await setPublicPage({ data: { on, seen: held.version } }), 'page')
        if (!res.ok) return read(undefined, tr(res.error))
        take(res.page)
        announce(res.page.on)
      } catch {
        await read(on) // expired session or network failure
      }
    })

  return (
    <div className="space-y-2">
      {unknown ? (
        <>
          <p role="alert" className="text-sm text-cancelada" data-testid="public-unread">
            {t('settings.public.unread')}
          </p>
          <button
            type="button"
            ref={(el) => void (control.current = el)}
            onClick={() => void run(() => read())}
            aria-disabled={busy}
            data-testid="public-retry"
            className="touch-target rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-ink/5 aria-disabled:opacity-60"
          >
            {t('common.retry')}
          </button>
        </>
      ) : (
        <>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input
              name="public-page"
              type="checkbox"
              role="switch"
              autoComplete="off" // Firefox would otherwise restore an earlier checked and disabled state on reload
              ref={(el) => void (control.current = el)}
              checked={held.on}
              disabled={!ready}
              aria-disabled={busy}
              onChange={(e) => void change(e.target.checked)}
              className="size-5 shrink-0 disabled:opacity-60 aria-disabled:opacity-60"
              data-testid="public-switch"
            />
            {t('settings.public.switch')}
          </label>
          <LastChange stamp={held.last} timezone={timezone} />
          {held.on && (
            <a href={`/r/${slug}`} target="_blank" rel="noopener noreferrer" data-testid="public-link" className="touch-target inline-flex items-center text-sm font-medium text-primary underline">
              {t('settings.public.open')}
            </a>
          )}
        </>
      )}
      <p role="status" data-testid="public-switch-status" className="text-sm text-sentada">
        {notice}
      </p>
      {error && !unknown && (
        <p ref={reveal} role="alert" className={alert} data-testid="public-switch-error">
          {error}
        </p>
      )}
    </div>
  )
}

type Form = { address: string; phone: string; email: string }
const filled = (c: ContactState): Form => ({ address: c.address ?? '', phone: c.phone ?? '', email: c.email ?? '' })
const FIELDS = [
  { name: 'address', label: 'settings.public.address', type: 'text' },
  { name: 'phone', label: 'settings.public.phone', type: 'tel' },
  { name: 'email', label: 'settings.public.email', type: 'email' },
] as const

export function ContactForm({ contact, timezone }: { contact: ContactState; timezone: string }) {
  const { t, tr, trFields } = useT()
  const router = useRouter()
  const [form, setForm] = useState(() => filled(contact))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverFields, setServerFields] = useState<Record<string, string>>({})
  const focus = useFocusInForm()
  const [held, discard] = useHeld(
    contact,
    savedVersion,
    (c) => focus.focused || FIELDS.some(({ name }) => form[name] !== (c[name] ?? '')),
    (c) => {
      // A save with Enter keeps the focus, unless what is stored is not what is on screen.
      if (focus.focused && FIELDS.some(({ name }) => form[name].trim() !== (c[name] ?? ''))) focus.leave()
      setForm(filled(c))
      if (!busy) setSaved(null) // someone else's values, not the ones this notice is about
    },
  )

  const parsed = publicContactSchema.safeParse(form)
  const clientErrors = parsed.success ? {} : trFields(fieldErrors(parsed.error))
  const errorOf = (k: string) => serverFields[k] ?? (submitted ? clientErrors[k] : undefined)

  const edit = (name: keyof Form, value: string) => {
    setForm({ ...form, [name]: value })
    setSaved(null)
    setServerFields({})
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setSubmitted(true)
    setSaved(null)
    setServerError(null)
    setServerFields({})
    if (!parsed.success) return
    if (focus.onButton) focus.blur() // about to be disabled, which does not always report the blur
    setBusy(true)
    try {
      const res = saveAnswer(await savePublicProfile({ data: { seen: savedVersion(held), form } }), 'changes')
      if (res.ok) {
        if (res.changes) discard()
        else setForm(parsed.data) // nothing to reload: what was typed differs from the stored values only in outer spaces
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
    <form method="post" onSubmit={submit} onFocus={focus.onFocus} onBlur={focus.onBlur} noValidate className="space-y-3 border-t border-line pt-3">
      {FIELDS.map(({ name, label, type }) => (
        <Field key={name} className="grid gap-1 text-sm font-medium" field={name} label={t(label)} hint={name === 'phone' ? t('settings.public.phoneHint') : undefined} error={errorOf(name)} errorTestId={`error-public-${name}`}>
          <input
            name={name}
            type={type}
            autoComplete="off"
            className={input}
            value={form[name]}
            onChange={(e) => edit(name, e.target.value)}
            readOnly={busy}
            aria-readonly={busy}
            data-testid={`public-${name}`}
          />
        </Field>
      ))}
      {serverError && !Object.keys(serverFields).length && (
        <p ref={reveal} role="alert" className={alert} data-testid="form-error-public">
          {serverError}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} data-testid="save-public" onMouseDown={focus.onMouseDown} className="touch-target shrink-0 rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
          {t('common.save')}
        </button>
        <span role="status" data-testid="saved-public" className="text-sm text-sentada">
          {saved}
        </span>
      </div>
      <LastChange stamp={held.last} timezone={timezone} />
    </form>
  )
}
