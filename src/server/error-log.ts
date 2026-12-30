import { ERR_FORBIDDEN } from './access.ts'
import { ERR_UNAUTHENTICATED, ERR_UNAVAILABLE } from './context.ts'
import { UNAVAILABLE_ERROR } from '../lib/client-errors.ts'
import { tr } from '../i18n/core.ts'
import { isServerFailure } from './server-failure.ts'

// Every Error on its way to `console.error` becomes one line of JSON, the framework's own copy included: an error's text can come from the
// request, and printed raw it could write log lines of its own. A request can also build the whole error (name, stack and cause of any type
// and size), so nothing here trusts one: each part is turned into text and cut before it is kept or written. A line without an Error keeps
// its form, under the same limits.

const MAX_NAME = 100
const MAX_MESSAGE = 500
const MAX_STACK = 2000
const MAX_READ = 10_000 // of a stack, to look for its frames
// Two budgets with the same limits, one for the failures the server raises itself (`server-failure.ts`) and one for everything else, so
// that requests cannot use up the server's. The server's table is larger: the start writes one kind for each broken restaurant. An
// expected refusal always counts with the requests. What is over the limits is also counted on a line of its own, a minute later.
// shortcut: 10 lines a minute for each kind, a fixed number of kinds and one shared kind for the rest, counted in this process: a stop
// within that minute loses the count, and a failure in a route handler or a page render shares the requests' budget. Move the log to a
// service with its own limits if that matters.
const LIMIT = 10
const MAX_KINDS = 50
const MAX_SERVER_KINDS = 1000
const WINDOW_MS = 60_000
const OTHER = 'other'

const REFUSALS = new Set([ERR_UNAUTHENTICATED, ERR_FORBIDDEN, UNAVAILABLE_ERROR, tr('es', ERR_UNAVAILABLE)])

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text)

const isObject = (value: unknown) => typeof value === 'function' || (typeof value === 'object' && value !== null)
const plain = (value: unknown) => (isObject(value) ? Object.prototype.toString.call(value) : String(value))

// One level only and never an object's own `toString`: a few arrays that share each other would print as gigabytes.
function text(value: unknown): string {
  if (value instanceof Error) return plain(value.stack ?? value.message)
  if (!isObject(value)) return String(value)
  return `{${Object.entries(value as object).slice(0, 10).map(([k, v]) => `${k}: ${plain(v)}`).join(', ')}}`
}

// The `at …` lines only: the stack starts with the message, which may have lines that look like frames.
function framesOf(stack: string, message: string): string[] {
  const at = stack.slice(0, 1000).indexOf(message.slice(0, 200))
  const start = at < 0 ? 0 : at + message.length
  return stack.slice(start, start + MAX_READ).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('at '))
}

// The framework's validator throws a plain Error whose message is the list of issues. A ZodError from our own code is a real failure.
function isValidation(name: string, message: string): boolean {
  if (name !== 'Error' || !message.startsWith('[')) return false
  try {
    const issues = JSON.parse(message)
    return Array.isArray(issues) && issues.length > 0 && issues.every((i) => typeof i?.message === 'string' && Array.isArray(i.path))
  } catch {
    return false
  }
}

// A request the framework could not decode: nothing but decoders between the throw and its handler. If a new version renames them, the stack is kept.
function isUndecodable(frames: string[]): boolean {
  const handler = frames.findIndex((f) => /^at (async )?handleServerAction /.test(f))
  return handler >= 0 && frames.slice(0, handler).every((f) => /JSON\.parse|Seroval|fromJSON|node:internal|\/_libs\/|process\./.test(f))
}

type Entry = { kind: string[]; line: string | Record<string, string | undefined>; expected?: boolean }

// What to write, and the texts that make its kind: where an error was thrown, never its message; without an error, the line itself.
function describe(args: unknown[], error: Error | undefined): Entry {
  const context = cut(args.filter((a) => a !== error).map(text).join(' '), MAX_MESSAGE)
  if (!error) return { kind: [context], line: context }
  const { code, cause } = error as { code?: unknown; cause?: unknown }
  const name = text(error.name)
  const message = text(error.message)
  const frames = framesOf(text(error.stack ?? ''), message)
  const expected = REFUSALS.has(message) || isValidation(name, message) || isUndecodable(frames)
  return {
    expected,
    kind: [cut(name, MAX_NAME), cut(frames.slice(0, 2).join('\n'), MAX_MESSAGE)],
    line: {
      name: cut(name, MAX_NAME),
      code: code === undefined ? undefined : cut(text(code), MAX_NAME),
      message: cut(message, MAX_MESSAGE),
      context: context || undefined,
      stack: expected ? undefined : cut(frames.join('\n'), MAX_STACK),
      cause: expected || cause == null ? undefined : cut(text(cause), MAX_STACK),
    },
  }
}

type Kind = { start: number; count: number }
const unwritten = (kind?: Kind) => Math.max(0, (kind?.count ?? 0) - LIMIT)

export function installErrorLog(target: Pick<Console, 'error'> = console, now: () => number = Date.now, kinds = new Map<string, Kind>()): void {
  const write = target.error.bind(target)
  const seen = new WeakSet<Error>() // the framework logs an error and then `clientMessage` does: one line
  // `forgotten`: errors not written, of kinds that left the table
  const requests = { kinds, max: MAX_KINDS, forgotten: 0 }
  const server = { kinds: new Map<string, Kind>(), max: MAX_SERVER_KINDS, forgotten: 0 }
  const dropped = { requests: 0, server: 0 } // since the last line about them
  const report = () => {
    write(`[error-log] ${dropped.requests + dropped.server} errors or lines over the limits were not written in the last ${WINDOW_MS / 1000} s: ${dropped.requests} from requests, ${dropped.server} from the server`)
    dropped.requests = dropped.server = 0
  }
  target.error = (...args: unknown[]) => {
    const error = args.find((a): a is Error => a instanceof Error)
    if (error && seen.has(error)) return
    if (error) seen.add(error)

    let entry: Entry
    try {
      entry = describe(args, error)
    } catch {
      entry = { kind: [], line: '[error] an error that cannot be printed' }
    }

    const time = now()
    const own = isServerFailure(error) && !entry.expected
    const budget = own ? server : requests
    let key = JSON.stringify(entry.kind) // a copy: a cut text would keep the whole one in memory
    if (!budget.kinds.has(key) && budget.kinds.size >= budget.max) {
      for (const [k, kind] of budget.kinds) {
        if (time - kind.start < WINDOW_MS) continue
        budget.forgotten += unwritten(kind)
        budget.kinds.delete(k)
      }
      if (budget.kinds.size >= budget.max) key = OTHER
    }
    let kind = budget.kinds.get(key)
    let suppressed = 0
    if (!kind || time - kind.start >= WINDOW_MS) {
      suppressed = unwritten(kind)
      budget.kinds.set(key, (kind = { start: time, count: 0 }))
    }
    if (++kind.count > LIMIT) {
      if (!dropped.requests && !dropped.server) setTimeout(report, WINDOW_MS).unref?.() // the first one of the minute
      dropped[own ? 'server' : 'requests']++
      return
    }

    const { forgotten } = budget
    const counts = suppressed || forgotten ? { suppressed: suppressed || undefined, suppressedOther: forgotten || undefined } : undefined
    budget.forgotten = 0
    const { line } = entry
    const written = typeof line === 'string' ? [line, JSON.stringify(counts)].filter(Boolean).join(' ') : `[error] ${JSON.stringify({ ...line, ...counts })}`
    // JSON.stringify leaves the last ones as they are, and some log readers break lines on them.
    write(written.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`))
  }
}
