import { appearanceCookies, type Appearance } from './cookies.ts'

// Applies the look chosen on screen at once and saves it in order. Every save sends the whole look, so the last
// successful one always leaves the server equal to the screen. A save that fails or is refused ({ ok: false }) takes
// the screen back to the last look the server confirmed, but only if the user has not chosen anything newer since.
export type SaverOptions = {
  initial: Appearance
  persist?: () => ((look: Appearance) => Promise<unknown>) | undefined
  apply: (look: Appearance) => void // state + cookies
  failed: (failed: boolean) => void
  settled?: () => void // no save is in flight any more: the server's own look can be adopted again
}

const same = (a: Appearance, b: Appearance) => a.theme === b.theme && a.mode === b.mode
export const writeCookies = (look: Appearance) => {
  for (const c of appearanceCookies(look)) document.cookie = c
}

export function createSaver(o: SaverOptions) {
  let confirmed = o.initial // last look the server has
  let current = o.initial // look shown on screen
  let seq = 0
  let pending = 0
  let queue: Promise<void> = Promise.resolve()
  let showingFailure = false

  return {
    current: () => current,
    pending: () => pending,
    // The server's own look arrived (navigation, sign-in): adopt it, unless a save is in flight.
    sync(server: Appearance) {
      if (pending > 0) return
      confirmed = server
      if (!same(current, server)) {
        current = server
        o.apply(server)
      }
    },
    choose(change: Partial<Appearance>): Promise<void> {
      const next = { ...current, ...change }
      if (same(next, current)) return queue
      current = next
      const mine = ++seq
      if (showingFailure) {
        showingFailure = false
        o.failed(false) // a new choice clears the message of a previous failure
      }
      o.apply(next)
      const persist = o.persist?.()
      if (!persist) {
        confirmed = next
        return queue
      }
      pending++
      queue = queue.then(async () => {
        try {
          const res = await persist(next)
          if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) throw new Error('refused')
          confirmed = next
          if (mine === seq) {
            showingFailure = false
            o.failed(false)
          }
        } catch {
          if (mine === seq) {
            current = confirmed
            o.apply(confirmed)
            showingFailure = true
            o.failed(true)
          }
        } finally {
          pending--
          if (pending === 0) o.settled?.()
        }
      })
      return queue
    },
  }
}
