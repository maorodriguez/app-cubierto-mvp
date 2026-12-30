// What an Error may tell the browser, in a server-rendered page or a server function's answer. Any other message is withheld: it can
// carry SQL, file paths or stored values. The browser reads only the marker below.

// Thrown by the `_app` layout when `getMe` says the restaurant's database cannot be opened.
export const UNAVAILABLE_ERROR = 'tenant_unavailable'

export function clientMessage(error: Error): string {
  if (error.message === UNAVAILABLE_ERROR) return error.message
  console.error('[error] detail withheld from the browser:', error)
  return ''
}
