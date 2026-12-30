// Is this the server's own answer to a save? Something in its place (a proxy, an error page) can answer with 200: a page or an empty
// body comes through as the Response itself, which has its own `ok`, and JSON that is not the server's as undefined. None counts: these throw, so a
// form takes them as it takes a failed connection.
function check<T>(res: T, real: (answer: Record<string, any>) => unknown): T {
  if (!res || res instanceof Response || !real(res as Record<string, any>)) throw new Error('no usable answer')
  return res
}

type Reason = (error: any) => unknown
const save = <T>(res: T, stored: string[], reason: Reason) =>
  check(res, (a) => (a.ok === true ? stored.every((key) => a[key] != null) : a.ok === false && reason(a.error)))

// `stored`: what a done save of this call always carries. A refusal carries its reason as a message: `tr` has no text for anything else.
export const saveAnswer = <T>(res: T, ...stored: string[]) => save(res, stored, (error) => typeof error?.key === 'string')

// For a form with a text of its own for a reason that says nothing: any reason will do.
export const saveAnswerAnyReason = <T>(res: T, ...stored: string[]) => save(res, stored, (error) => error)

// A save the server answers with a bare yes or no.
export const yesNoAnswer = <T>(res: T) => check(res, (a) => typeof a.ok === 'boolean')

// The public survey says what happened in `state`.
export const surveySendAnswer = <T>(res: T) =>
  check(res, (a) => (a.state === 'invalid' ? a.fields : ['sent', 'used', 'expired', 'not-found', 'throttled', 'unavailable'].includes(a.state)))
