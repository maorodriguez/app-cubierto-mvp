import { createFileRoute, redirect } from '@tanstack/react-router'
import { getMe } from '../server/api'

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    throw redirect({ to: (await getMe()) ? '/reservations' : '/login' })
  },
})
