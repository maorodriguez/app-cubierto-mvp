import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { es, freshDb, release } from './helpers.ts'
import { booking, occ, table } from './booking-fixtures.ts'
import { find, load, reactFakes, text, useT } from './load-component.ts'
import { getOccupation } from '../src/server/floor-plan.ts'
import { ERR_RELEASE_STALE, releaseTable, seatWalkIn } from '../src/server/walk-ins.ts'
import { undoBooking } from '../src/server/undo.ts'
import { DEFAULT_FILTERS, type Filters } from '../src/lib/booking-filters.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

// A stale screen still shows the party that has already left: its "free table" must not finish the party seated after it.
test('releaseTable: naming a booking that no longer occupies the table is rejected and the current party stays seated', () => {
  const db = freshDb()
  const first = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, 1000)
  assert.ok(first.ok)
  release(db, '1S', 1, 2000) // another device frees it
  const second = seatWalkIn(db, { tableId: '1S', pax: 3, userId: 2 }, 3000)
  assert.ok(second.ok)

  const stale = { tableId: '1S', bookingId: first.occupation.bookingId, seatedAt: first.occupation.seatedAt, userId: 1 }
  const res = releaseTable(db, stale, 4000)

  assert.equal(getOccupation(db, '1S')?.bookingId, second.occupation.bookingId, 'the party seated after was finished')
  assert.ok(!res.ok && es(res.error), 'the refusal carries a message')
})

test('releaseTable: naming the current booking frees the table, and the same id is refused once it is free', () => {
  const db = freshDb()
  const seated = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, 1000)
  assert.ok(seated.ok)
  const current = { tableId: '1S', bookingId: seated.occupation.bookingId, seatedAt: seated.occupation.seatedAt, userId: 1 }

  assert.deepEqual(releaseTable(db, current, 2000), { ok: true, released: true })
  assert.equal(getOccupation(db, '1S'), null)

  const again = releaseTable(db, current, 3000)
  assert.ok(!again.ok && es(again.error), 'the refusal carries a message')
})

// Undoing a walk-in deletes its row and SQLite hands the same id to the next one: the id alone does not identify the party.
test('releaseTable: a stale release does not finish the walk-in that reuses the id of an undone one', () => {
  const db = freshDb()
  const first = seatWalkIn(db, { tableId: '1S', pax: 2, userId: 1 }, 1000)
  assert.ok(first.ok)
  assert.ok(undoBooking(db, { id: first.occupation.bookingId, seatedAt: first.occupation.seatedAt, action: 'walkin', userId: 2 }, 2000).ok)
  const second = seatWalkIn(db, { tableId: '1S', pax: 3, userId: 2 }, 3000)
  assert.ok(second.ok)
  assert.equal(second.occupation.bookingId, first.occupation.bookingId, 'the id is reused')

  const res = releaseTable(db, { tableId: '1S', bookingId: first.occupation.bookingId, seatedAt: first.occupation.seatedAt, userId: 1 }, 4000)

  assert.equal(getOccupation(db, '1S')?.pax, 3, 'the party seated after was finished')
  assert.ok(!res.ok && es(res.error), 'the refusal carries a message')
})

// The refused release reloads the list, which moves the card to "finished": the message must not leave with it.
test('reservations panel: a refused release is still shown after the card leaves its tab', async () => {
  const react = reactFakes()
  let items = [booking({ id: 41, tableId: '1S', status: BookingStatus.seated })]
  const { ReservationPanel } = await load('src/components/reservations/panel.tsx', ['ReservationPanel'], {
    ...react.fakes,
    useT,
    releaseTable: async () => ({ ok: false, error: ERR_RELEASE_STALE }),
  })
  const view = react.mount<unknown>(() =>
    ReservationPanel({
      day: { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items },
      items,
      upsert: () => {},
      refresh: async () => void (items = items.map((b) => ({ ...b, status: BookingStatus.finished }))),
      filters: DEFAULT_FILTERS,
      onFilters: () => {},
      zones: [],
    }),
  )
  const click = (id: string) => find(view.current, (e) => e.props['data-testid'] === id)!.props.onClick()
  const card = () => find(view.current, (e) => 'onRelease' in e.props)
  const alert = () => text(find(view.current, (e) => e.props.role === 'alert'))

  click('tab-seated')
  card()!.props.onRelease()
  await new Promise((r) => setImmediate(r))

  assert.equal(card(), undefined, 'the card moved to another tab')
  assert.equal(alert(), 'That booking no longer occupies the table. Nothing was released.')

  click('tab-finished')
  assert.equal(alert(), '', 'choosing a tab dismisses it')
  assert.equal(card()!.props.error, undefined)
})

// The List view filtered by "Seated": the reload takes the row out of the list, and its message with it.
test('reservations list: a refused release is still shown after the row is filtered out', async () => {
  const react = reactFakes()
  let items = [booking({ id: 41, tableId: '1S', status: BookingStatus.seated })]
  const fakes = { ...react.fakes, useT, releaseTable: async () => ({ ok: false, error: ERR_RELEASE_STALE }) }
  const { useBookingActions } = await load('src/components/reservations/use-booking-actions.ts', ['useBookingActions'], fakes)
  const { BookingList } = await load('src/components/reservations/booking-list.tsx', ['BookingList'], fakes)
  const view = react.mount<unknown>(() => {
    const [filters, onFilters] = react.fakes.useState({ ...DEFAULT_FILTERS, status: 'seated' }) as [Filters, (f: Filters) => void]
    const actions = useBookingActions({ upsert: () => {}, refresh: async () => void (items = items.map((b) => ({ ...b, status: BookingStatus.finished }))) })
    return BookingList({ items, zones: [], today: '2026-10-19', date: '2026-10-19', now: Date.now, actions, filters, onFilters })
  })
  const row = () => find(view.current, (e) => 'booking' in e.props)
  const alert = () => text(find(view.current, (e) => e.props.role === 'alert'))

  await row()!.props.actions.release(row()!.props.booking)

  assert.equal(row(), undefined, 'the row is filtered out')
  assert.equal(alert(), 'That booking no longer occupies the table. Nothing was released.')

  find(view.current, (e) => 'showStatus' in e.props)!.props.onChange(DEFAULT_FILTERS)
  assert.equal(alert(), '', 'changing the filters dismisses it')
  assert.equal(row()!.props.actions.errors[41], undefined)
  view.unmount()
})

async function sent(path: string, hook: string, args: object) {
  const calls: unknown[] = []
  const react = reactFakes()
  const releaseStub = async (call: { data: unknown }) => (calls.push(call.data), { ok: true })
  const mod = await load(path, [hook], { ...react.fakes, useT, releaseTable: releaseStub })
  return { calls, view: react.mount<any>(() => mod[hook](args)) }
}

test('reservations screen: release says which booking is being freed', async () => {
  const seated = booking({ id: 41, tableId: '1S', seatedAt: 1000 })
  const { calls, view } = await sent('src/components/reservations/use-booking-actions.ts', 'useBookingActions', { upsert: () => {}, refresh: async () => {} })
  await view.current.release(seated)
  assert.deepEqual(calls, [{ tableId: '1S', bookingId: 41, seatedAt: 1000 }])
})

test('floor plan: release says which booking is being freed', async () => {
  const occupied = table('1S', 4, occ('walkin', 2))
  const { calls, view } = await sent('src/components/floor-plan/use-table-actions.ts', 'useTableActions', { table: occupied, onOccupation: () => {}, onStale: () => {} })
  await view.current.release()
  assert.deepEqual(calls, [{ tableId: '1S', bookingId: occupied.occupation!.bookingId, seatedAt: occupied.occupation!.seatedAt }])
})

// api.ts cannot be imported under node:test; its validator drops unknown keys, so the id has to be declared and passed on.
test('api: releaseTable accepts the booking id and hands it to the server', () => {
  const operation = readFileSync('src/server/api.ts', 'utf8').match(/export const releaseTable = [\s\S]*?\n {2}\}\)/)?.[0] ?? ''
  assert.match(operation, /bookingId: z\./, 'the validator drops bookingId')
  assert.match(operation, /bookingId: data\.bookingId|\.\.\.data/, 'bookingId is not passed to release')
  assert.match(operation, /seatedAt: z\./, 'the validator drops seatedAt')
  assert.match(operation, /seatedAt: data\.seatedAt|\.\.\.data/, 'seatedAt is not passed to release')
})
