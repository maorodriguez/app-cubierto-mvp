import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import React from 'react'

// A floor action must show an error when the server call throws (expired session, network down), like reservation-form.tsx does.
// React is not rendered under node:test here (no DOM library), so the hook runs on a minimal hook dispatcher and the server
// module is replaced by a stub whose calls fail: no network, no database.
const data = (code: string) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs: Record<string, string> = {
  // Every call fails (network down) unless a test sets globalThis.__api[name] to answer it.
  'server/api': data(
    `const down = async () => { throw new Error('network down') }
     const call = (n) => (...a) => (globalThis.__api?.[n] ?? down)(...a)
     export const seatReservation = call('seatReservation'), cancelReservation = call('cancelReservation'), releaseTable = call('releaseTable'),
       undoBooking = call('undoBooking'), moveBooking = call('moveBooking'), deleteNotification = call('deleteNotification'),
       clearNotifications = call('clearNotifications'), seatWalkIn = call('seatWalkIn')`,
  ),
  // The real useT is a .tsx module (JSX), which node cannot load.
  'i18n/react': data(`export const useT = () => ({ t: (k) => k, tr: (m) => JSON.stringify(m) })`),
}
registerHooks({
  resolve: (spec, ctx, next) => {
    const hit = Object.keys(stubs).find((k) => spec.endsWith(k))
    return hit && /\/use-[a-z-]+\.ts$/.test(ctx.parentURL ?? '') ? { url: stubs[hit], shortCircuit: true } : next(spec, ctx)
  },
})

type Dispatcher = Record<string, unknown>
const internals = (React as unknown as Record<string, { H: Dispatcher | null }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE

// Renders `hook` repeatedly on a tiny dispatcher (useState, useContext, useCallback, useMemo only) and returns the latest result.
function renderHook<T>(hook: () => T) {
  const state: unknown[] = []
  let cursor = 0
  const current: { value?: T } = {}
  const dispatcher: Dispatcher = {
    useState: (init: unknown) => {
      const i = cursor++
      if (!(i in state)) state[i] = typeof init === 'function' ? (init as () => unknown)() : init
      return [state[i], (v: unknown) => { state[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(state[i]) : v; render() }]
    },
    useContext: (c: { _currentValue: unknown }) => c._currentValue,
    useCallback: (f: unknown) => f,
    useMemo: (f: () => unknown) => f(),
  }
  function render() {
    cursor = 0
    const prev = internals.H
    internals.H = dispatcher
    try { current.value = hook() } finally { internals.H = prev }
  }
  render()
  return current as { value: T }
}

for (const action of ['seat', 'cancel', 'release', 'undo'] as const) {
  test(`useBookingActions.${action}: a failing server call shows an error and frees the row`, async () => {
    const { useBookingActions } = await import('../src/components/reservations/use-booking-actions.ts')
    const h = renderHook(() => useBookingActions({ upsert: () => {}, refresh: async () => {} }))
    const booking = { id: 7, tableId: 3 } as never
    // Today the rejection escapes `run` (try/finally, no catch): swallow it here so the assertions below report the real symptom.
    await h.value[action](booking).catch(() => {})
    assert.equal(h.value.busyId, null, 'the row is not left busy')
    assert.ok(h.value.errors[7], 'the user sees an error for the row')
  })
}

test('useMoveBooking: a failing server call shows an error and frees the dialog', async () => {
  const { useMoveBooking } = await import('../src/components/reservations/use-move-booking.ts')
  const h = renderHook(() => useMoveBooking({ id: 7, seatedAt: 1000, onMoved: () => assert.fail('moved'), onClose: () => assert.fail('closed') }))
  await h.value.move('T2').catch(() => {})
  assert.equal(h.value.busy, false)
  assert.equal(h.value.error, 'settings.failed')
})

test('useNotificationActions: a failing delete or clear-all shows an error', async () => {
  const { useNotificationActions } = await import('../src/components/use-notification-actions.ts')
  for (const action of ['remove', 'clearAll'] as const) {
    const h = renderHook(() => useNotificationActions())
    assert.equal(h.value.error, null)
    await (action === 'remove' ? h.value.remove(1) : h.value.clearAll()).catch(() => {})
    assert.equal(h.value.error, 'settings.failed', action)
  }
})

for (const action of ['seat', 'undo', 'release'] as const) {
  test(`useTableActions.${action}: a failing server call shows an error and frees the panel`, async () => {
    const { useTableActions } = await import('../src/components/floor-plan/use-table-actions.ts')
    const table = { id: 'T1', occupation: { bookingId: 5 } } as never
    const h = renderHook(() => useTableActions({ table, onOccupation: () => assert.fail('occupation changed'), onStale: () => {} }))
    await (action === 'seat' ? h.value.seat(2) : h.value[action]()).catch(() => {})
    assert.equal(h.value.busy, false, 'the panel is not left busy')
    assert.equal(h.value.error, 'floor.blockFailed')
  })
}

// The server answering (not throwing): what the hooks do with a refusal and with success.
const api = globalThis as unknown as { __api?: Record<string, (...a: unknown[]) => Promise<unknown>> }
const refused = async () => ({ ok: false, error: { key: 'boom' } })
const refusal = JSON.stringify({ key: 'boom' }) // the test `tr` stringifies the Msg

for (const [action, call] of [['seat', 'seatWalkIn'], ['undo', 'undoBooking'], ['release', 'releaseTable']] as const) {
  test(`useTableActions.${action}: a refusal shows its message, asks for a fresh plan and leaves the occupation alone`, async () => {
    const { useTableActions } = await import('../src/components/floor-plan/use-table-actions.ts')
    let stale = 0
    api.__api = { [call]: refused }
    try {
      const table = { id: 'T1', occupation: { bookingId: 5 } } as never
      const h = renderHook(() => useTableActions({ table, onOccupation: () => assert.fail('occupation changed'), onStale: () => void stale++ }))
      await (action === 'seat' ? h.value.seat(2) : h.value[action]())
      assert.equal(h.value.error, refusal)
      assert.equal(stale, 1)
      assert.equal(h.value.busy, false)
    } finally {
      api.__api = undefined
    }
  })
}

test('useTableActions: an accepted seat sets the new occupation; undo and release free the table and clear a stale error', async () => {
  const { useTableActions } = await import('../src/components/floor-plan/use-table-actions.ts')
  const occupation = { bookingId: 9 }
  const seen: unknown[] = []
  api.__api = { seatWalkIn: async () => ({ ok: true, occupation }), undoBooking: async () => ({ ok: true, action: 'seat' }), releaseTable: async () => ({ ok: true, released: true }) }
  try {
    const table = { id: 'T1', occupation: { bookingId: 5 } } as never
    const h = renderHook(() => useTableActions({ table, onOccupation: (id, o) => void seen.push([id, o]), onStale: () => assert.fail('stale') }))
    h.value.setError('old')
    await h.value.seat(2)
    assert.equal(h.value.error, null) // a new attempt clears the previous error
    h.value.setConfirmUndo(true)
    assert.equal(h.value.confirmUndo, true)
    await h.value.undo()
    assert.equal(h.value.confirmUndo, false) // the confirmation closes
    await h.value.release()
    assert.deepEqual(seen, [['T1', occupation], ['T1', null], ['T1', null]])
  } finally {
    api.__api = undefined
  }
})

test('useTableActions.undo: a refusal also closes the confirmation, and a free table has nothing to undo', async () => {
  const { useTableActions } = await import('../src/components/floor-plan/use-table-actions.ts')
  let calls = 0
  api.__api = { undoBooking: async () => (calls++, { ok: false, error: { key: 'boom' } }) }
  try {
    const busy = renderHook(() => useTableActions({ table: { id: 'T1', occupation: { bookingId: 5 } } as never, onOccupation: () => {}, onStale: () => {} }))
    busy.value.setConfirmUndo(true)
    await busy.value.undo()
    assert.equal(busy.value.confirmUndo, false)
    const free = renderHook(() => useTableActions({ table: { id: 'T2', occupation: null } as never, onOccupation: () => {}, onStale: () => {} }))
    await free.value.undo()
    assert.equal(calls, 1) // only the occupied table called the server
  } finally {
    api.__api = undefined
  }
})

test('useMoveBooking: success hands over the moved booking and closes; a refusal or no destination shows an error and keeps the dialog open', async () => {
  const { useMoveBooking } = await import('../src/components/reservations/use-move-booking.ts')
  const events: unknown[] = []
  const hook = () => useMoveBooking({ id: 7, seatedAt: 1000, onMoved: (r) => void events.push(['moved', r]), onClose: () => void events.push('closed') })
  try {
    api.__api = { moveBooking: async () => assert.fail('no destination: the server is not called') }
    const none = renderHook(hook)
    await none.value.move('')
    assert.equal(none.value.error, 'reservations.move.chooseDestination')

    api.__api = { moveBooking: refused }
    const no = renderHook(hook)
    await no.value.move('T2')
    assert.equal(no.value.error, refusal)
    assert.equal(no.value.busy, false)
    assert.deepEqual(events, [])

    api.__api = { moveBooking: async (a) => (assert.deepEqual(a, { data: { id: 7, seatedAt: 1000, tableId: 'T2' } }), { ok: true, reservation: { id: 7 } }) }
    const ok = renderHook(hook)
    await ok.value.move('T2')
    assert.deepEqual(events, [['moved', { id: 7 }], 'closed'])
    assert.equal(ok.value.error, null)
  } finally {
    api.__api = undefined
  }
})

test('useNotificationActions: a later success clears the error of a failed attempt', async () => {
  const { useNotificationActions } = await import('../src/components/use-notification-actions.ts')
  const h = renderHook(() => useNotificationActions())
  await h.value.remove(1)
  assert.equal(h.value.error, 'settings.failed')
  api.__api = { deleteNotification: async () => ({ ok: true }) }
  try {
    await h.value.remove(1)
    assert.equal(h.value.error, null)
  } finally {
    api.__api = undefined
  }
})
