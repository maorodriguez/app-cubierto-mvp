import { DatabaseSync } from 'node:sqlite'

// Marks what the server raises itself, so that the error log can give it a budget that requests cannot use up. A request can build an
// error with any name, code and stack, so the mark is never read from the error: it is set where the server writes its own lines, around
// its own SQLite calls and around its server functions.

type Registry = { errors: WeakSet<Error>; writing: boolean }
// On globalThis: the build may load this module once for the startup plugin and again for the server functions.
const registry: Registry = ((globalThis as { [key: symbol]: unknown })[Symbol.for('cubierto.serverFailure')] ??= { errors: new WeakSet<Error>(), writing: false }) as Registry

export const isServerFailure = (error: Error | undefined): boolean => (error ? registry.errors.has(error) : registry.writing)

// A line of the server's own. Its text must not be built from a request's data.
export function logFailure(line: string): void {
  registry.writing = true
  try {
    console.error(line)
  } finally {
    registry.writing = false
  }
}

// A whole step of the server's own that no request's data goes into, such as opening and migrating a database.
export function markFailures<T>(run: () => T): T {
  try {
    return run()
  } catch (err) {
    if (err instanceof Error) registry.errors.add(err)
    throw err
  }
}

// What the app itself sends a server function is made of values JSON has. A call made by hand can carry promises, errors or iterators,
// and what comes out of those is the client's.
function isPlain(data: unknown): boolean {
  const pending = [data]
  const seen = new Set<object>()
  while (pending.length) {
    const value = pending.pop()
    if (typeof value === 'function') return false
    if (typeof value !== 'object' || value === null || seen.has(value)) continue
    seen.add(value)
    const proto = Object.getPrototypeOf(value)
    if (!(Array.isArray(value) || proto === Object.prototype || proto === null) || Object.getOwnPropertySymbols(value).length) return false
    for (const item of Object.values(value)) pending.push(item) // one by one: a spread of a huge list overflows the stack
  }
  return true
}

// A call to a server function: what its validator and handler throw is the server's own, unless the data could have brought it along.
export async function markHandlerFailures<T>(data: unknown, run: () => Promise<T>): Promise<T> {
  if (!isPlain(data)) return run() // decided before the call: the handler may change the data
  try {
    return await run()
  } catch (err) {
    if (err instanceof Error) registry.errors.add(err)
    throw err
  }
}

function marked<T>(wrapper: Function, run: () => T): T {
  try {
    return run()
  } catch (err) {
    if (err instanceof Error) {
      // The stack starts at the caller again, not at this wrapper: the log tells the kinds of error apart by its first frames.
      Error.captureStackTrace(err, wrapper)
      registry.errors.add(err)
    }
    throw err
  }
}

export class ServerDatabase extends DatabaseSync {
  override exec(sql: string): void {
    marked(ServerDatabase.prototype.exec, () => super.exec(sql))
  }
  override prepare(...args: Parameters<DatabaseSync['prepare']>): ReturnType<DatabaseSync['prepare']> {
    const statement = marked(ServerDatabase.prototype.prepare, () => super.prepare(...args))
    // shortcut: `iterate` is not covered, nothing uses it; add it here before the first use.
    for (const method of ['run', 'get', 'all'] as const) {
      const call = (statement[method] as (...params: unknown[]) => unknown).bind(statement)
      const wrapper = (...params: unknown[]): unknown => marked(wrapper, () => call(...params))
      Object.defineProperty(statement, method, { value: wrapper })
    }
    return statement
  }
}
