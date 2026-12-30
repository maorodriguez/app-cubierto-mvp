import { createFileRoute, redirect } from '@tanstack/react-router'
import { Shell } from '../components/shell'
import { UNAVAILABLE_ERROR } from '../lib/client-errors'
import { useDrawnAccount } from '../components/use-drawn-account'
import { getMe } from '../server/api'

// Pathless layout: every `_app.*` screen requires a session and is drawn inside the shell.
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context }) => {
    const user = context.checked ?? (await getMe()) // `checked`: the Encuestas check has just asked (routes/__root.tsx)
    if (!user) throw redirect({ to: '/login' })
    if ('unavailable' in user) throw new Error(UNAVAILABLE_ERROR) // its restaurant's database does not open: a clear answer, not the router's default error page
    return { user }
  },
  component: AppLayout,
})

function AppLayout() {
  const { user } = Route.useRouteContext()
  const other = useDrawnAccount(user.account)
  return other ? null : <Shell email={user.email} restaurant={user.tenantName} role={user.role} />
}
