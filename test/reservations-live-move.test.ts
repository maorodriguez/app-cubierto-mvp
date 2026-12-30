import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import type { Reservation } from '../src/lib/reservations.ts'
import type { AppEvent } from '../src/server/events.ts'

// The hook cannot be imported under node:test (extensionless imports, server functions) and there is no DOM, so its source is loaded
// with the imports replaced by a tiny fake of React, the live channel and the API (no network). Same hook code, driven event by event.
function renderHook(initial: { date: string; items: Reservation[] }) {
  const src = stripTypeScriptTypes(readFileSync('src/components/reservations/use-reservations.ts', 'utf8'))
    .replace(/^import .*$/gm, '')
    .replace('export function', 'function')
  let handler: (e: AppEvent) => void = () => {}
  let state: unknown
  let seeded = false
  const fakes = {
    useCallback: <T,>(fn: T) => fn,
    useEffect: () => {},
    useState: (v: unknown) => {
      if (!seeded) (state = v), (seeded = true)
      return [state, (n: unknown) => void (state = typeof n === 'function' ? (n as (p: unknown) => unknown)(state) : n)]
    },
    useLive: () => ({ connected: false }),
    useRouter: () => ({}),
    useLiveEvents: (h: typeof handler) => void (handler = h),
    listReservations: async () => ({ items: [] }),
  }
  const names = Object.keys(fakes)
  const useReservations = new Function(...names, `${src}\nreturn useReservations`)(...Object.values(fakes))
  return { items: () => useReservations(initial).items as Reservation[], emit: (e: AppEvent) => handler(e) }
}

const booking = (over: Partial<Reservation>) => ({ id: 7, date: '2026-10-19', time: '20:00', ...over }) as Reservation

test('live: a booking moved to another date disappears from the day it left', () => {
  const hook = renderHook({ date: '2026-10-19', items: [booking({}), booking({ id: 8, time: '21:00' })] })
  assert.deepEqual(hook.items().map((b) => b.id), [7, 8])

  hook.emit({ type: 'booking.changed', booking: booking({ date: '2026-10-20' }) }) // edited by another device: 19th -> 20th

  assert.deepEqual(hook.items().map((b) => b.id), [8]) // stale row on the 19th until a reload (use-reservations.ts:29)
})
