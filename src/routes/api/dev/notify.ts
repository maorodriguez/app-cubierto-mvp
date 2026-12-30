import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { tryTenantContext, unavailableResponse } from '../../../server/context'
import { notify } from '../../../server/notifications'
import { platformDb } from '../../../server/platform-db'
import { SESSION_COOKIE, parseCookie } from '../../../server/session'
import { NotificationType } from '../../../lib/stored-values'

const body = z.object({
  type: z.enum([NotificationType.created, NotificationType.updated, NotificationType.cancelled]),
  title: z.string().min(1),
  body: z.string().min(1),
  actor: z.string().min(1),
  // Optional message key and parameters, so each viewer reads it in their own language.
  message: z
    .object({ key: z.enum(['notification.created', 'notification.updated', 'notification.cancelled']), params: z.record(z.string(), z.union([z.string(), z.number()])).optional() })
    .optional(),
})

// Development only: lets scripts/seed-notifications.ts publish to the session restaurant's bus (cookie `session`).
// In the production build it responds 404.
export const Route = createFileRoute('/api/dev/notify')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!import.meta.env.DEV) return new Response('Not found', { status: 404 })
        let ctx
        try {
          ctx = tryTenantContext(platformDb(), parseCookie(request.headers.get('cookie'), SESSION_COOKIE))
        } catch (err) {
          const res = unavailableResponse(err)
          if (!res) throw err
          return res
        }
        if (!ctx) return new Response('No autenticado', { status: 401 })
        const parsed = body.safeParse(await request.json().catch(() => null))
        if (!parsed.success) return new Response('Invalid data', { status: 400 })
        return Response.json(notify(ctx.db, parsed.data))
      },
    },
  },
})
