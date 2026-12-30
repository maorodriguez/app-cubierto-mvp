import { countSave } from './checked-user.ts'

// A document states the account it shows with every request it makes for it, and the server refuses one whose cookie is another
// account's by now (server/context.ts): a stale screen neither reads nor writes there.
export const ACCOUNT_HEADER = 'x-account'
export const ACCOUNT_PARAM = 'account' // the export links and the live channel, which carry no header
export const ACCOUNT_CHANGED_HEADER = 'x-account-changed'

// The account this document has drawn. Set by the effect of the `_app` and `_platform` layouts, so only in the browser.
let drawn: string | undefined
export const drawAccount = (account: string) => {
  drawn = account
}
export const drawnAccount = () => drawn
export const isOtherAccount = (account: string | undefined) => drawn !== undefined && account !== undefined && account !== drawn

// Loads the screen again without its query: nothing typed, filtered or opened under the last account comes along.
export const reloadScreen = () => window.location.replace(window.location.pathname)

// True when the session is another account's by now: the document is loading again, which drops all it holds of the drawn one.
export function reloadIfOther(user: unknown): boolean {
  if (!isOtherAccount((user as { account?: string } | null | undefined)?.account)) return false
  reloadScreen()
  return true
}

// The fetch of every server function (start.ts).
export async function accountFetch(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers)
  if (drawn !== undefined) headers.set(ACCOUNT_HEADER, drawn)
  const send = () => fetch(input, { ...init, headers })
  const res = await ((init?.method ?? 'GET') === 'GET' ? send() : countSave(send))
  if (res.headers.has(ACCOUNT_CHANGED_HEADER)) reloadScreen()
  return res
}
