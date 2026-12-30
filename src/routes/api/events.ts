import { createFileRoute } from '@tanstack/react-router'
import { ACCOUNT_PARAM } from '../../lib/screen-account'
import { lookContext } from '../../server/context'
import { busFor, streamAccess, streamStillValid, type AppEvent } from '../../server/events'
import { platformDb } from '../../server/platform-db'
import { SESSION_COOKIE, parseCookie } from '../../server/session'

export const Route = createFileRoute('/api/events')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Each restaurant only receives events from its own database; a suspended restaurant cannot connect.
        const cookie = parseCookie(request.headers.get('cookie'), SESSION_COOKIE)
        const ctx = streamAccess(platformDb(), cookie, new URL(request.url).searchParams.get(ACCOUNT_PARAM))
        if (ctx instanceof Response) return ctx
        const bus = busFor(ctx.db)
        const enc = new TextEncoder()
        let cleanup = () => {}
        const stream = new ReadableStream({
          start(controller) {
            const send = (e: AppEvent) => controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
            const ping = setInterval(() => {
              // Every ping re-checks the session: a deleted (or deleted and restored) restaurant, or a deleted user, ends the stream.
              if (!streamStillValid(ctx.db, lookContext(platformDb(), cookie))) {
                cleanup()
                controller.close()
                return
              }
              controller.enqueue(enc.encode(': ping\n\n'))
            }, 25_000)
            bus.on('event', send)
            controller.enqueue(enc.encode(': connected\n\n'))
            cleanup = () => {
              clearInterval(ping)
              bus.off('event', send)
            }
            request.signal.addEventListener('abort', () => {
              cleanup()
              controller.close()
            })
          },
          cancel() {
            cleanup()
          },
        })
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          },
        })
      },
    },
  },
})
