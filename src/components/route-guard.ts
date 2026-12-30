import { redirect } from '@tanstack/react-router'
import { can, type Capability, type Role } from '../lib/permissions'

// beforeLoad for restricted modules: a role without the permission goes to Reservations before the route requests data.
// The server rejects their requests anyway; this only avoids showing a screen they couldn't use.
export const guard =
  (capability: Capability) =>
  ({ context }: { context: { user: { role: Role } } }) => {
    if (!can(context.user.role, capability)) throw redirect({ to: '/reservations' })
  }
