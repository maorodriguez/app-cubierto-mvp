import { createSerializationAdapter } from '@tanstack/react-router'
import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start'
import { clientMessage } from './lib/client-errors.ts'
import { lowerCaseAddress } from './lib/not-found.ts'
import { accountFetch } from './lib/screen-account.ts'
import { markHandlerFailures } from './server/server-failure.ts'

// Every Error that crosses to the browser goes through here: the framework's default would send its message as it is.
const withheldError = createSerializationAdapter({
  key: 'withheldError',
  test: (value): value is Error => value instanceof Error,
  toSerializable: clientMessage,
  fromSerializable: (message: string) => new Error(message),
})

// Around every server function, so that the error log keeps lines for what goes wrong in the server's own code.
const serverFailures = createMiddleware({ type: 'function' }).server(({ next, data }) => markHandlerFailures(data, async () => next()))

// Before the router: it reads a query with its values rewritten, and an input `rewrite` would redirect lower case addresses too.
const lowerCaseScreens = createMiddleware().server(({ request, handlerType, next }) => {
  const to = handlerType === 'router' ? lowerCaseAddress(request.url) : null
  return to === null ? next() : new Response(null, { status: 307, headers: { location: to } })
})

export const startInstance = createStart(() => ({
  // Declaring this file turns off the CSRF check that Start adds on its own: it is added back here, the same one.
  requestMiddleware: [createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === 'serverFn' }), lowerCaseScreens],
  functionMiddleware: [serverFailures],
  serializationAdapters: [withheldError],
  serverFns: { fetch: accountFetch }, // states the screen's account with every call
}))
