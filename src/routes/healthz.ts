import { createFileRoute } from '@tanstack/react-router'
import { platformDb } from '../server/platform-db'

export const Route = createFileRoute('/healthz')({
  server: {
    handlers: {
      GET: async () => {
        try {
          platformDb().prepare('SELECT 1').get()
          return new Response('ok')
        } catch {
          return new Response('db error', { status: 503 })
        }
      },
    },
  },
})
