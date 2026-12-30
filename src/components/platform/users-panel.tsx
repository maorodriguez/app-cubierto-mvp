import { Link, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { createTenantUser, deleteTenantUser, resetTenantUserPassword, restoreTenantUser, setTenantUserActive, setTenantUserRole } from '../../server/platform-api'
import type { Tenant } from '../../server/tenants'
import type { DeletedUserRow, UserRow } from '../../server/tenant-users'
import { TenantStatus } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import { msg, type Msg, type TextKey } from '../../i18n/core'
import { DeleteDialog } from './delete-dialog'
import { platformAnswers, reloadUnlessSilent } from '../server-answers'
import { saveAnswer } from '../../lib/save-answer'

const field = 'h-11 w-full min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
const btn = 'touch-target rounded-control px-4 text-sm font-medium disabled:opacity-60'

type Fields = Record<string, Msg>
type Result = { ok: true } | { ok: false; error: Msg; fields?: Fields }

const ROLE_LABEL = { host: 'platform.users.roleHost', admin: 'platform.users.roleAdmin' } as const satisfies Record<string, TextKey>

function Err({ id, fields }: { id: string; fields: Fields }) {
  const { tr } = useT()
  return fields[id] ? (
    <p role="alert" className="text-xs text-cancelada" data-testid={`error-${id}`}>
      {tr(fields[id])}
    </p>
  ) : null
}

function CreateUser({ tenantId }: { tenantId: number }) {
  const { t, tr } = useT()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Fields>({})
  const [error, setError] = useState<Msg | null>(null)
  const [done, setDone] = useState<Msg | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    setBusy(true)
    setFields({})
    setError(null)
    setDone(null)
    try {
      const res = saveAnswer((await createTenantUser({ data: { tenantId, form: { email: String(f.get('email')), password: String(f.get('password')), role: String(f.get('role')) } } })) as Result, 'user')
      if (res.ok) {
        setDone(msg('platform.users.created'))
        form.reset()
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
    <section aria-label={t('platform.users.new')} className="space-y-3 rounded-card bg-surface p-4">
      <h2 className="text-base font-semibold">{t('platform.users.new')}</h2>
      <form method="post" onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2" data-testid="user-form">
        <label className="grid gap-1 text-xs text-muted">
          {t('login.email')}
          <input name="email" type="email" autoComplete="off" className={field} data-testid="user-email" />
          <Err id="email" fields={fields} />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          {t('platform.users.password')}
          <input name="password" type="password" autoComplete="new-password" className={field} data-testid="user-password" />
          <Err id="password" fields={fields} />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          {t('platform.users.role')}
          <select name="role" defaultValue="host" className={field} data-testid="user-role">
            <option value="host">{t('platform.users.roleHost')}</option>
            <option value="admin">{t('platform.users.roleAdmin')}</option>
          </select>
          <Err id="role" fields={fields} />
        </label>
        <div className="flex items-end gap-3">
          <button disabled={busy} data-testid="user-create" className={`${btn} bg-primary text-on-primary`}>
            {t('platform.users.create')}
          </button>
          {done && (
            <span role="status" className="text-sm text-sentada" data-testid="user-created">
              {tr(done)}
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="rounded-control bg-cancelada/10 px-3 py-2 text-sm text-cancelada sm:col-span-2" data-testid="user-form-error">
            {tr(error)}
          </p>
        )}
      </form>
    </section>
  )
}

function UserRowItem({ tenantId, u }: { tenantId: number; u: UserRow }) {
  const { t, tr } = useT()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [fields, setFields] = useState<Fields>({})
  const [error, setError] = useState<Msg | null>(null)
  const [done, setDone] = useState<Msg | null>(null)

  async function run(action: () => Promise<Result>, ok?: Msg) {
    setBusy(true)
    setError(null)
    setFields({})
    setDone(null)
    try {
      const res = await action()
      if (res.ok) {
        if (ok) setDone(ok)
        await router.invalidate()
      } else {
        setFields(res.fields ?? {})
        setError(res.error)
      }
      return res.ok
    } catch {
      setError(msg('settings.failed'))
    } finally {
      setBusy(false)
    }
  }

  async function reset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = String(new FormData(e.currentTarget).get('password'))
    if (await run(async () => saveAnswer((await resetTenantUserPassword({ data: { tenantId, userId: u.id, password } })) as Result), msg('platform.users.passwordUpdated'))) setResetting(false)
  }

  return (
    <li className={`space-y-2 rounded-card bg-surface p-4 ${u.active ? '' : 'opacity-70'}`} data-testid={`user-${u.email}`} data-active={u.active} data-role={u.role}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{u.email}</p>
          {!u.active && (
            <p className="text-sm text-muted" data-testid={`user-state-${u.email}`}>
              {t('platform.users.stateInactive')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <label className="sr-only" htmlFor={`role-${u.id}`}>
            {t('platform.users.roleOf', { email: u.email })}
          </label>
          <select
            id={`role-${u.id}`}
            value={u.role}
            disabled={busy}
            data-testid={`user-role-${u.email}`}
            onChange={(e) => void run(async () => saveAnswer((await setTenantUserRole({ data: { tenantId, userId: u.id, role: e.target.value } })) as Result, 'user'))}
            className={`${field} w-auto`}
          >
            <option value="host">{t('platform.users.roleHost')}</option>
            <option value="admin">{t('platform.users.roleAdmin')}</option>
          </select>
          <button type="button" disabled={busy} onClick={() => setResetting((v) => !v)} data-testid={`user-reset-${u.email}`} className={`${btn} bg-ink/5`}>
            {t('platform.users.passwordButton')}
          </button>
          <button type="button" disabled={busy} onClick={() => void run(async () => saveAnswer((await setTenantUserActive({ data: { tenantId, userId: u.id, active: !u.active } })) as Result, 'user'))} data-testid={`user-toggle-${u.email}`} className={`${btn} bg-ink/5`}>
            {u.active ? t('platform.users.deactivate') : t('platform.users.reactivate')}
          </button>
          <button type="button" disabled={busy} onClick={() => setDeleting(true)} data-testid={`user-delete-${u.email}`} className={`${btn} bg-ink/5 text-cancelada`}>
            {t('platform.del.userButton')}
          </button>
        </div>
      </div>
      {deleting && (
        <DeleteDialog
          title={t('platform.del.userTitle', { email: u.email })}
          body={t('platform.del.userBody')}
          confirmLabel={t('platform.del.userConfirm')}
          onConfirm={async () => saveAnswer((await deleteTenantUser({ data: { tenantId, userId: u.id } })) as Result, 'user')}
          onClose={() => setDeleting(false)}
          onDone={() => void router.invalidate()}
        />
      )}
      {resetting && (
        <form method="post" onSubmit={reset} noValidate className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end" data-testid={`user-reset-form-${u.email}`}>
          <label className="grid gap-1 text-xs text-muted">
            {t('platform.users.newPassword')}
            <input name="password" type="password" autoComplete="new-password" className={field} data-testid="user-reset-password" />
            <Err id="password" fields={fields} />
          </label>
          <button disabled={busy} data-testid="user-reset-save" className={`${btn} bg-primary text-on-primary`}>
            {t('platform.users.savePassword')}
          </button>
        </form>
      )}
      {error && Object.keys(fields).length === 0 && (
        <p role="alert" className="text-sm text-cancelada" data-testid={`user-error-${u.email}`}>
          {tr(error)}
        </p>
      )}
      {done && (
        <p role="status" className="text-sm text-sentada" data-testid={`user-done-${u.email}`}>
          {tr(done)}
        </p>
      )}
    </li>
  )
}

function DeletedUserItem({ tenantId, u }: { tenantId: number; u: DeletedUserRow }) {
  const { t, tr, fmt } = useT()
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
      const res = saveAnswer((await restoreTenantUser({ data: { tenantId, userId: u.id } })) as Result, 'user')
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
    <li className="space-y-1 rounded-control bg-background p-3" data-testid={`deleted-user-${u.email}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{u.email}</p>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>{t(ROLE_LABEL[u.role])}</span>
            <span>{t('platform.del.deletedOn', { date: fmt.instantDate(u.deletedAt) })}</span>
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => void restore()} data-testid={`user-restore-${u.email}`} className={`${btn} bg-ink/5`}>
          {t('platform.del.restore')}
        </button>
      </div>
      {(error || failed) && (
        <p role="alert" className="text-sm text-cancelada" data-testid={`user-restore-error-${u.email}`}>
          {error ? tr(error) : t('settings.failed')}
        </p>
      )}
    </li>
  )
}

export function UsersPanel({ tenant, users, deletedUsers }: { tenant: Tenant; users: UserRow[]; deletedUsers: DeletedUserRow[] }) {
  const { t } = useT()
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <div>
        <Link to="/platform" className="touch-target inline-flex items-center text-sm text-muted hover:text-ink" data-testid="back-to-tenants">
          {t('platform.users.back')}
        </Link>
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
          {tenant.name}
          {tenant.status === TenantStatus.suspended && <span className="rounded-full bg-cancelada/10 px-2 py-0.5 text-xs font-medium text-cancelada">{t('platform.tenants.suspended')}</span>}
        </h1>
      </div>
      <CreateUser tenantId={tenant.id} />
      <ul className="space-y-3" data-testid="user-list">
        {users.map((u) => (
          <UserRowItem key={u.id} tenantId={tenant.id} u={u} />
        ))}
      </ul>
      <details className="rounded-card bg-surface p-4" data-testid="deleted-users">
        <summary className="touch-target flex cursor-pointer items-center text-sm font-medium">{t('platform.del.usersDeleted', { count: deletedUsers.length })}</summary>
        {deletedUsers.length === 0 ? (
          <p className="pt-2 text-sm text-muted">{t('platform.del.usersDeletedEmpty')}</p>
        ) : (
          <ul className="space-y-2 pt-2">
            {deletedUsers.map((d) => (
              <DeletedUserItem key={d.id} tenantId={tenant.id} u={d} />
            ))}
          </ul>
        )}
      </details>
    </main>
  )
}
