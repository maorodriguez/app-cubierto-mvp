import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { UsersPanel } from '../components/platform/users-panel'
import { useT } from '../i18n/react'
import { getTenantDetail } from '../server/platform-api'

export const Route = createFileRoute('/_platform/platform/restaurants/$id')({
  loader: async ({ params }) => {
    // Only the plain spelling of an id: Number() would also take '0x1' or '1e0', and make NaN of 'abc', which the validator throws on.
    const id = Number(params.id)
    const detail = /^[1-9]\d*$/.test(params.id) && Number.isSafeInteger(id) ? await getTenantDetail({ data: { id } }) : null
    if (!detail) throw notFound()
    return detail
  },
  notFoundComponent: TenantNotFound,
  component: PlatformUsersPage,
})

function TenantNotFound() {
  const { t } = useT()
  return <TenantMessage text={t('platform.users.notFound')} />
}

function TenantMessage({ text }: { text: string }) {
  const { t } = useT()
  return (
    <main className="p-4 text-sm text-muted">
      <p role="alert">{text}</p>
      <Link to="/platform" className="touch-target inline-flex items-center text-ink underline">
        {t('platform.users.back')}
      </Link>
    </main>
  )
}

function PlatformUsersPage() {
  const { tr } = useT()
  const detail = Route.useLoaderData()
  if ('error' in detail) return <TenantMessage text={tr(detail.error)} />
  return <UsersPanel tenant={detail.tenant} users={detail.users} deletedUsers={detail.deletedUsers} />
}
