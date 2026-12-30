// What can come back instead of the server's yes to a sign-out: each leaves the session open, so none counts.
export const NOT_SIGNED_OUT: [string, () => Promise<unknown>][] = [
  ["a proxy's 503 JSON", async () => ({ error: 'unavailable' })],
  ['a 200 page in front of the server', async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })],
  ['a body that cannot be read', async () => Promise.reject(new SyntaxError('Unexpected token'))],
  ['no server', async () => Promise.reject(new TypeError('fetch failed'))],
  ['nothing at all', async () => undefined],
  ['a sign-out the server could not record', async () => ({ signedOut: false })],
  ['a yes that is not the boolean', async () => ({ signedOut: 'true' })],
]
