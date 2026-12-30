import { createFileRoute } from '@tanstack/react-router'
import { TenantsPanel } from '../components/platform/tenants-panel'
import { getTenants } from '../server/platform-api'

export const Route = createFileRoute('/_platform/platform/')({
  loader: () => getTenants(),
  component: TenantsPage,
})

function TenantsPage() {
  const { tenants, deleted, defaultTimezone } = Route.useLoaderData()
  return <TenantsPanel tenants={tenants} deleted={deleted} defaultTimezone={defaultTimezone} />
}
