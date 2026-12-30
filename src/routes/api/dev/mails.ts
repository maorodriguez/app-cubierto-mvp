import { createFileRoute } from '@tanstack/react-router'
import { recentMail } from '../../../server/mailer'

// Development only: the emails the console driver kept (the recovery link can be followed from here). Production: 404.
export const Route = createFileRoute('/api/dev/mails')({
  server: {
    handlers: {
      GET: async () => (import.meta.env.DEV ? Response.json(recentMail()) : new Response('Not found', { status: 404 })),
    },
  },
})
