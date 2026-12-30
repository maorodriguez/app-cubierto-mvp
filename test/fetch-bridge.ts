import type { TestContext } from 'node:test'

// Beside api-harness.ts: the handlers it loads, called as the server calls them.
export type Handler = ((o?: { data: unknown }) => Promise<unknown>) & { validate?: { parse?: (d: unknown) => unknown } }

export function callHandler(api: Record<string, Handler>, name: string, data?: unknown) {
  const handler = api[name]
  return handler({ data: handler.validate?.parse ? handler.validate.parse(data) : data })
}

// The app's own fetch reaches the real handlers, named by the URL: the request's headers are theirs and a thrown Response is the answer.
export function bridgeFetch(t: TestContext, api: Record<string, Handler>) {
  t.mock.method(globalThis, 'fetch', async (name: string, init: RequestInit) => {
    ;(globalThis as unknown as { __headers?: Record<string, string> }).__headers = Object.fromEntries(new Headers(init.headers))
    try {
      return Response.json((await callHandler(api, name, init.body ? JSON.parse(init.body as string) : undefined)) ?? null)
    } catch (err) {
      if (err instanceof Response) return err
      throw err
    }
  })
}
