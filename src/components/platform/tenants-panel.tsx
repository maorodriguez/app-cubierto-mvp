import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { createTenantFn, deleteTenantFn, restoreTenantFn, setTenantStatusFn, updateTenantFn } from '../../server/platform-api'
import type { TenantSummary } from '../../server/tenants'
import { TenantStatus } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import { msg, type Msg } from '../../i18n/core'
import { DeleteDialog } from './delete-dialog'
import { DemoDialog, type TenantList } from './demo-dialog'
import { platformAnswers, reloadUnlessSilent } from '../server-answers'
import { saveAnswer } from '../../lib/save-answer'

const field = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
const btn = 'touch-target rounded-control px-4 text-sm font-medium disabled:opacity-60'

type Fields = Record<string, Msg>
type Result = { ok: true } | { ok: false; error: Msg; fields?: Fields }

const zones = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['America/Bogota']
  }
})()

function Err({ id, fields, server }: { id: string; fields: Fields; server?: Msg }) {
  const { tr } = useT()
  const m = fields[id] ?? server
  return m ? (
    <p role="alert" className="text-xs text-cancelada" data-testid={`error-${id}`}>
      {tr(m)}
    </p>
  ) : null
}

function CreateForm({ defaultTimezone }: { defaultTimezone: string }) {
  const { t, tr } = useT()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Fields>({})
  const [error, setError] = useState<Msg | null>(null)
  const [done, setDone] = useState<Msg | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    setBusy(true)
    setError(null)
    setFields({})
    setDone(null)
    try {
      const res = saveAnswer((await createTenantFn({
        data: { name: String(f.get('name')), slug: String(f.get('slug') ?? '').trim() || undefined, timezone: String(f.get('timezone') ?? '').trim() || undefined, adminEmail: String(f.get('adminEmail')), adminPassword: String(f.get('adminPassword')) },
      })) as Result & { tenant?: { name: string } }, 'tenant')
      if (res.ok) {
        setDone(msg('platform.tenants.created', { name: String(res.tenant?.name) }))
        form.reset()
        setOpen(false)
        await router.invalidate()
      } else {
        setFields(res.fields ?? {})
        setError(Object.keys(res.fields ?? {}).length ? null : res.error)
      }
    } catch {
      setError(msg('settings.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label={t('platform.tenants.new')} className={open ? 'space-y-3 rounded-card bg-surface p-4' : 'space-y-3 p-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {open && <h2 className="text-base font-semibold">{t('platform.tenants.new')}</h2>}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="tenant-new" className={`${btn} ml-auto bg-primary text-on-primary`}>
          {open ? t('common.close') : t('platform.tenants.new')}
        </button>
      </div>
      {done && (
        <p role="status" className="text-sm text-sentada" data-testid="tenant-created">
          {tr(done)}
        </p>
      )}
      {open && (
        <form method="post" onSubmit={submit} noValidate className="space-y-3" data-testid="tenant-form">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted">
              {t('platform.tenants.name')}
              <input name="name" className={field} data-testid="tenant-name" />
              <Err id="name" fields={fields} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              {t('platform.tenants.slug')}
              <input name="slug" placeholder={t('platform.tenants.slugPlaceholder')} className={field} data-testid="tenant-slug" />
              <Err id="slug" fields={fields} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              {t('platform.tenants.timezone')}
              <input name="timezone" list="zones" defaultValue={defaultTimezone} className={field} data-testid="tenant-timezone" />
              <datalist id="zones">
                {zones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              <Err id="timezone" fields={fields} />
            </label>
            <span className="hidden sm:block" />
            <label className="grid gap-1 text-xs text-muted">
              {t('platform.tenants.adminEmail')}
              <input name="adminEmail" type="email" autoComplete="off" className={field} data-testid="tenant-admin-email" />
              <Err id="adminEmail" fields={fields} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              {t('platform.tenants.password')}
              <input name="adminPassword" type="password" autoComplete="new-password" className={field} data-testid="tenant-admin-password" />
              <Err id="adminPassword" fields={fields} />
            </label>
          </div>
          {error && (
            <p role="alert" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada" data-testid="tenant-form-error">
              {tr(error)}
            </p>
          )}
          <button disabled={busy} data-testid="tenant-create" className={`${btn} bg-primary text-on-primary`}>
            {t('platform.tenants.create')}
          </button>
        </form>
      )}
    </section>
  )
}

function TenantRow({ t }: { t: TenantSummary }) {
  const { t: x, tr, fmt } = useT()
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Fields>({})
  const [error, setError] = useState<Msg | null>(null)
  const suspended = t.status === TenantStatus.suspended

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    setFields({})
    setError(null)
    try {
      const res = saveAnswer((await updateTenantFn({ data: { id: t.id, form: { name: String(f.get('name')), timezone: String(f.get('timezone')) } } })) as Result, 'tenant')
      if (res.ok) {
        setEditing(false)
        await router.invalidate()
      } else {
        setFields(res.fields ?? {})
        setError(Object.keys(res.fields ?? {}).length ? null : res.error)
      }
    } catch {
      setError(msg('settings.failed'))
    } finally {
      setBusy(false)
    }
  }

  async function setStatus(status: TenantStatus) {
    setBusy(true)
    setError(null)
    try {
      const res = saveAnswer((await setTenantStatusFn({ data: { id: t.id, status } })) as Result, 'tenant')
      if (!res.ok) setError(res.error)
      setConfirming(false)
      await router.invalidate()
    } catch {
      setError(msg('settings.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="space-y-3 rounded-card bg-surface p-4" data-testid={`tenant-${t.slug}`} data-status={t.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold">
            <span className="truncate">{t.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${suspended ? 'bg-cancelada/10 text-cancelada' : 'bg-sentada/15 text-sentada'}`} data-testid={`tenant-status-${t.slug}`}>
              {suspended ? x('platform.tenants.suspended') : x('platform.tenants.active')}
            </span>
          </p>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>{t.slug}</span>
            <span>{t.timezone}</span>
            <span>{x('platform.tenants.createdOn', { date: fmt.instantDate(t.createdAt) })}</span>
            {suspended && t.suspendedAt ? <span>{x('platform.tenants.suspendedOn', { date: fmt.instantDate(t.suspendedAt) })}</span> : null}
          </p>
          <p className="text-sm tabular-nums" data-testid={`tenant-users-${t.slug}`}>
            {t.activeUsers === null ? x('platform.tenants.dbUnavailable') : x('platform.tenants.activeUsers', { count: t.activeUsers })}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Link to="/platform/restaurants/$id" params={{ id: String(t.id) }} data-testid={`tenant-open-${t.slug}`} className={`${btn} grid place-items-center bg-ink/5`}>
            {x('platform.tenants.users')}
          </Link>
          <button type="button" onClick={() => setEditing((v) => !v)} data-testid={`tenant-edit-${t.slug}`} className={`${btn} bg-ink/5`}>
            {x('common.edit')}
          </button>
          {suspended ? (
            <button type="button" disabled={busy} onClick={() => void setStatus(TenantStatus.active)} data-testid={`tenant-reactivate-${t.slug}`} className={`${btn} bg-ink/5`}>
              {x('platform.tenants.reactivate')}
            </button>
          ) : confirming ? (
            <span className="flex items-center gap-1" role="group" aria-label={x('platform.tenants.confirmSuspend')}>
              <button type="button" onClick={() => setConfirming(false)} className={`${btn} bg-ink/5`}>
                {x('platform.tenants.no')}
              </button>
              <button type="button" disabled={busy} onClick={() => void setStatus(TenantStatus.suspended)} data-testid={`tenant-suspend-yes-${t.slug}`} className={`${btn} bg-cancelada text-on-status`}>
                {x('platform.tenants.yesSuspend')}
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} data-testid={`tenant-suspend-${t.slug}`} className={`${btn} bg-ink/5`}>
              {x('platform.tenants.suspend')}
            </button>
          )}
          <button type="button" onClick={() => setDeleting(true)} data-testid={`tenant-delete-${t.slug}`} className={`${btn} bg-ink/5 text-cancelada`}>
            {x('platform.del.tenantButton')}
          </button>
        </div>
      </div>
      {deleting && (
        <DeleteDialog
          title={x('platform.del.tenantTitle', { name: t.name })}
          body={x('platform.del.tenantBody')}
          confirmLabel={x('platform.del.tenantConfirm')}
          nameLabel={x('platform.del.tenantConfirmLabel')}
          onConfirm={async (confirmName) => saveAnswer((await deleteTenantFn({ data: { id: t.id, form: { confirmName } } })) as Result, 'tenant')}
          onClose={() => setDeleting(false)}
          onDone={() => void router.invalidate()}
        />
      )}
      {editing && (
        <form onSubmit={save} noValidate className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" data-testid={`tenant-edit-form-${t.slug}`}>
          <label className="grid gap-1 text-xs text-muted">
            {x('platform.tenants.name')}
            <input name="name" defaultValue={t.name} className={field} data-testid="tenant-edit-name" />
            <Err id="name" fields={fields} />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            {x('platform.tenants.timezone')}
            <input name="timezone" list="zones" defaultValue={t.timezone} className={field} data-testid="tenant-edit-timezone" />
            <Err id="timezone" fields={fields} />
          </label>
          <button disabled={busy} data-testid="tenant-edit-save" className={`${btn} bg-primary text-on-primary`}>
            {x('common.save')}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-cancelada" data-testid={`tenant-error-${t.slug}`}>
          {tr(error)}
        </p>
      )}
    </li>
  )
}

function DeletedRow({ t }: { t: TenantSummary }) {
  const { t: x, tr, fmt } = useT()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Msg | null>(null)
  const [failed, setFailed] = useState(false)

  async function restore() {
    setBusy(true)
    setError(null)
    setFailed(false)
    let answered = true
    try {
      const res = saveAnswer((await restoreTenantFn({ data: { id: t.id } })) as Result, 'tenant')
      if (!res.ok) setError(res.error)
    } catch {
      answered = false
      setFailed(true)
    } finally {
      setBusy(false)
      await reloadUnlessSilent(answered, () => router.invalidate(), platformAnswers)
    }
  }

  return (
    <li className="space-y-1 rounded-control bg-background p-3" data-testid={`deleted-${t.slug}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{t.name}</p>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>{t.slug}</span>
            {t.deletedAt ? <span>{x('platform.del.deletedOn', { date: fmt.instantDate(t.deletedAt) })}</span> : null}
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => void restore()} data-testid={`tenant-restore-${t.slug}`} className={`${btn} bg-ink/5`}>
          {x('platform.del.restore')}
        </button>
      </div>
      {(error || failed) && (
        <p role="alert" className="text-sm text-cancelada" data-testid={`tenant-restore-error-${t.slug}`}>
          {error ? tr(error) : x('settings.failed')}
        </p>
      )}
    </li>
  )
}

// The list the demo dialog read again, in the place of the loaded one it was read over: a newer load wins.
// Outside the component: Back draws the route's cached load, still the old one, until it has been asked for again.
const readOver = new WeakMap<TenantSummary[], TenantList>()

export function TenantsPanel(loadedList: TenantList) {
  const [, redraw] = useState<TenantList>()
  const { tenants, deleted, defaultTimezone } = readOver.get(loadedList.tenants) ?? loadedList
  const { t, tr } = useT()
  const [demo, setDemo] = useState(false)
  const [loaded, setLoaded] = useState<Msg | null>(null)
  const status = useRef<HTMLParagraphElement>(null)
  // The button that opened the dialog is gone once the data is loaded: the focus goes to the result.
  useEffect(() => {
    if (loaded) status.current?.focus()
  }, [loaded])
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">{t('platform.tenants.title')}</h1>
      <CreateForm defaultTimezone={defaultTimezone} />
      {loaded && (
        <p ref={status} tabIndex={-1} role="status" className="text-sm text-sentada" data-testid="demo-loaded">
          {tr(loaded)}
        </p>
      )}
      {tenants.length === 0 ? (
        <div className="space-y-3 rounded-card bg-surface px-4 py-10 text-center" data-testid="tenants-empty">
          <p className="text-sm text-muted">{t('platform.tenants.empty')}</p>
          {/* Never offered once a restaurant existed, deleted ones included. */}
          {deleted.length === 0 && (
            <button type="button" onClick={() => setDemo(true)} data-testid="demo-load" className={`${btn} bg-ink/5`}>
              {t('platform.demo.load')}
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-3" data-testid="tenant-list">
          {tenants.map((t) => (
            <TenantRow key={t.id} t={t} />
          ))}
        </ul>
      )}
      <details className="rounded-card bg-surface p-4" data-testid="deleted-tenants">
        <summary className="touch-target flex cursor-pointer items-center text-sm font-medium">{t('platform.del.deletedList', { count: deleted.length })}</summary>
        {deleted.length === 0 ? (
          <p className="pt-2 text-sm text-muted">{t('platform.del.deletedEmpty')}</p>
        ) : (
          <ul className="space-y-2 pt-2">
            {deleted.map((d) => (
              <DeletedRow key={d.id} t={d} />
            ))}
          </ul>
        )}
      </details>
      {demo && <DemoDialog onClose={() => setDemo(false)} onLoaded={(name) => setLoaded(msg('platform.tenants.created', { name }))} onList={(list) => (readOver.set(loadedList.tenants, list), redraw(list))} />}
    </main>
  )
}
