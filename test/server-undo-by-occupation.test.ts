import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { es, freshDb, release } from './helpers.ts'
import { booking, occ, table, walkin } from './booking-fixtures.ts'
import { find, load, reactFakes, useT } from './load-component.ts'
import { detail } from './table-detail-harness.ts'
import { getBooking } from '../src/server/bookings.ts'
import { getOccupation } from '../src/server/floor-plan.ts'
import { ERR_BOOKING_STALE, createReservation, moveBooking, seatReservation } from '../src/server/reservations.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { undoBooking } from '../src/server/undo.ts'
import { en } from '../src/i18n/en/index.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

// A booking id alone does not identify a party: undoing a walk-in deletes its row and SQLite hands the id to the next booking.
// An action from a stale screen must name the occupation it saw (id and seating time) and be refused if it is gone.

const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'
type Db = ReturnType<typeof freshDb>

function walkIn(db: Db, tableId: string, pax: number, at: number) {
  const r = seatWalkIn(db, { tableId, pax, userId: 1 }, at, TZ)
  assert.ok(r.ok)
  return r.occupation
}

// The walk-in a screen still shows, after another device has undone it: its id is free again.
function goneWalkIn(db: Db) {
  const gone = walkIn(db, '1S', 2, NOW)
  assert.ok(undoBooking(db, { id: gone.bookingId, seatedAt: gone.seatedAt, action: 'walkin', userId: 2 }, NOW + 1000).ok)
  return { id: gone.bookingId, seatedAt: gone.seatedAt }
}

function reservation(db: Db) {
  const customer = { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }
  const r = createReservation(db, { date: '2026-10-19', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', customer }, 1, NOW + 2000, TZ)
  assert.ok(r.ok)
  return r.reservation.id
}

function seat(db: Db, id: number, at: number) {
  const r = seatReservation(db, { id, userId: 2 }, at, TZ)
  assert.ok(r.ok)
  return r.reservation
}

test('undoBooking: a stale undo does not delete the walk-in that reused the id of an undone one', () => {
  const db = freshDb()
  const stale = goneWalkIn(db)
  const next = walkIn(db, '2S', 2, NOW + 3000)
  assert.equal(next.bookingId, stale.id, 'the id is reused')

  const res = undoBooking(db, { ...stale, action: 'walkin', userId: 1 }, NOW + 4000)

  assert.equal(getOccupation(db, '2S')?.seatedAt, next.seatedAt, 'the walk-in seated after was deleted')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('undoBooking: a stale walk-in undo does not unseat the reservation that reused the id', () => {
  const db = freshDb()
  const stale = goneWalkIn(db)
  const id = reservation(db)
  assert.equal(id, stale.id, 'the id is reused')
  seat(db, id, NOW + 3000)

  const res = undoBooking(db, { ...stale, action: 'walkin', userId: 1 }, NOW + 4000)

  assert.equal(getBooking(db, id)?.status, BookingStatus.seated, 'the reservation was sent back to upcoming')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('undoBooking: a stale screen does not undo a later seating of the same reservation', () => {
  const db = freshDb()
  const id = reservation(db)
  const first = seat(db, id, NOW + 3000)
  assert.ok(undoBooking(db, { id, seatedAt: first.seatedAt, action: 'seat', userId: 2 }, NOW + 4000).ok)
  seat(db, id, NOW + 5000)

  const res = undoBooking(db, { id, seatedAt: first.seatedAt, action: 'seat', userId: 1 }, NOW + 6000)

  assert.equal(getBooking(db, id)?.status, BookingStatus.seated, 'the later seating was undone')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('undoBooking: a stale "release" undo does not delete the walk-in that reused the id', () => {
  const db = freshDb()
  const first = walkIn(db, '1S', 2, NOW)
  assert.ok(release(db, '1S', 1, NOW + 1000).ok) // the stale screen keeps showing it as just finished
  const stale = { id: first.bookingId, seatedAt: first.seatedAt }
  assert.ok(undoBooking(db, { ...stale, action: 'release', userId: 2 }, NOW + 2000).ok) // another device brings it back…
  assert.ok(undoBooking(db, { ...stale, action: 'walkin', userId: 2 }, NOW + 3000).ok) // …and deletes it
  const next = walkIn(db, '2S', 2, NOW + 4000)
  assert.equal(next.bookingId, stale.id, 'the id is reused')

  const res = undoBooking(db, { ...stale, action: 'release', userId: 1 }, NOW + 5000)

  assert.equal(getOccupation(db, '2S')?.seatedAt, next.seatedAt, 'the walk-in seated after was deleted')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('moveBooking: a stale move does not move the walk-in that reused the id of an undone one', () => {
  const db = freshDb()
  const stale = goneWalkIn(db)
  const next = walkIn(db, '2S', 2, NOW + 3000)
  assert.equal(next.bookingId, stale.id, 'the id is reused')

  const res = moveBooking(db, { ...stale, tableId: '3S', userId: 1 }, NOW + 4000)

  assert.equal(getOccupation(db, '3S'), null, 'the walk-in seated after was moved')
  assert.ok(!res.ok && es(res.error), 'the refusal carries a message')
})

test('the stale undo message is the one of the catalog', () => {
  assert.equal(es(ERR_BOOKING_STALE), 'Esa reserva cambió desde que se mostró. No se hizo ningún cambio.')
})

test('undoBooking: a stale "Undo release" does not delete the walk-in another device already restored', () => {
  const db = freshDb()
  const first = walkIn(db, '1S', 2, NOW)
  assert.ok(release(db, '1S', 1, NOW + 1000).ok)
  const stale = { id: first.bookingId, seatedAt: first.seatedAt, action: 'release' as const }
  assert.ok(undoBooking(db, { ...stale, userId: 2 }, NOW + 2000).ok)

  const res = undoBooking(db, { ...stale, userId: 1 }, NOW + 3000)

  assert.equal(getOccupation(db, '1S')?.seatedAt, first.seatedAt, 'the restored walk-in was deleted')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('undoBooking: a stale "Undo" of a seating does not bring back a table that was already freed', () => {
  const db = freshDb()
  const id = reservation(db)
  const seated = seat(db, id, NOW + 3000)
  assert.ok(release(db, '5S', 2, NOW + 4000).ok)

  const res = undoBooking(db, { id, seatedAt: seated.seatedAt, action: 'seat', userId: 1 }, NOW + 5000)

  assert.equal(getBooking(db, id)?.status, BookingStatus.finished, 'the release was undone')
  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

test('undoBooking: the occupation is checked before the status', () => {
  const db = freshDb()
  const stale = goneWalkIn(db)
  assert.equal(reservation(db), stale.id, 'the id is reused by an upcoming reservation')

  const res = undoBooking(db, { ...stale, action: 'walkin', userId: 1 }, NOW + 4000)

  assert.deepEqual(res, { ok: false, error: ERR_BOOKING_STALE })
})

// The client sends the seating time it shows and the undo it offered.

async function sent(path: string, hook: string, action: 'undoBooking', args: object) {
  const calls: unknown[] = []
  const react = reactFakes()
  const stub = async (call: { data: unknown }) => (calls.push(call.data), { ok: true })
  const mod = await load(path, [hook], { ...react.fakes, useT, [action]: stub })
  return { calls, view: react.mount<any>(() => mod[hook](args)) }
}

test('floor plan: undo says which seating is being undone', async () => {
  const occupied = table('1S', 4, { ...occ('walkin', 2), seatedAt: 1000 })
  const { calls, view } = await sent('src/components/floor-plan/use-table-actions.ts', 'useTableActions', 'undoBooking', { table: occupied, onOccupation: () => {}, onStale: () => {} })
  await view.current.undo()
  assert.deepEqual(calls, [{ id: occupied.occupation!.bookingId, seatedAt: 1000, action: 'walkin' }])
})

test('reservations screen: undo says which seating is being undone', async () => {
  const { calls, view } = await sent('src/components/reservations/use-booking-actions.ts', 'useBookingActions', 'undoBooking', { upsert: () => {}, refresh: async () => {} })
  await view.current.undo(booking({ id: 41, status: BookingStatus.seated, seatedAt: 1000 }))
  await view.current.undo(walkin({ id: 42, seatedAt: 2000 }))
  await view.current.undo(walkin({ id: 43, status: BookingStatus.finished, seatedAt: 3000, finishedAt: 4000 }))
  assert.deepEqual(calls, [
    { id: 41, seatedAt: 1000, action: 'seat' },
    { id: 42, seatedAt: 2000, action: 'walkin' },
    { id: 43, seatedAt: 3000, action: 'release' },
  ])
})

test('floor plan: "Move table" keeps the seating time of the group it was opened for', async (t) => {
  const d = await detail(t, table('1S', 4, { ...occ('walkin', 2), seatedAt: 1000 }))
  d.press(en['reservations.action.moveTable'])
  assert.deepEqual(d.moves, [{ id: 1, pax: 2, tableId: '1S', seatedAt: 1000 }])
  d.view.unmount()
})

test('reservations screen: "Move table" keeps the seating time of the group it was opened for', async () => {
  const react = reactFakes()
  const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items: [] }
  const route = { fullPath: '/reservations', useLoaderData: () => ({ plan: { zones: [], tables: [] }, day }), useSearch: () => ({ view: 'list' }) }
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...react.fakes,
    useT,
    createFileRoute: () => (options: object) => ({ ...options, ...route }),
    useNavigate: () => () => {},
    z: {},
    usePlan: (plan: unknown) => ({ plan, now: Date.now }),
    useReservations: () => ({ items: [], todayNow: () => '2026-10-19' }),
    useBookingActions: () => ({}),
  })
  const view = react.mount<any>(() => {
    const page = Route.component()
    return page.type(page.props)
  })
  find(view.current, (e) => 'onMove' in e.props)!.props.onMove(booking({ id: 41, tableId: '1S', status: BookingStatus.seated, seatedAt: 1000 }))
  assert.equal(find(view.current, (e) => 'target' in e.props)!.props.target.seatedAt, 1000)
})

test('move dialog: the move says which seating is being moved', async () => {
  const react = reactFakes()
  const calls: unknown[] = []
  const { MoveDialog } = await load('src/components/reservations/move-dialog.tsx', ['MoveDialog'], {
    ...react.fakes,
    useT,
    moveBooking: async (call: { data: unknown }) => (calls.push(call.data), { ok: true, reservation: booking() }),
  })
  const target = { id: 41, pax: 2, tableId: '1S', seatedAt: 1000 }
  const view = react.mount<unknown>(() => MoveDialog({ target, plan: { zones: [], tables: [] }, onClose: () => {}, onMoved: () => {} }))
  find(view.current, (e) => e.props['data-testid'] === 'move-table')!.props.onChange({ target: { value: '2S' } })
  find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault: () => {} })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(calls, [{ id: 41, seatedAt: 1000, tableId: '2S' }])
})

// api.ts cannot be imported under node:test; its validator drops unknown keys, so the seating time has to be declared and passed on.
for (const name of ['undoBooking', 'moveBooking']) {
  test(`api: ${name} accepts the seating time and hands it to the server`, () => {
    const operation = readFileSync('src/server/api.ts', 'utf8').match(new RegExp(`export const ${name} = [\\s\\S]*?\\n {2}\\}\\)`))?.[0] ?? ''
    assert.match(operation, /seatedAt: z\./, 'the validator drops seatedAt')
    assert.match(operation, /seatedAt: data\.seatedAt|\.\.\.data/, `seatedAt is not passed on by ${name}`)
  })
}

test('api: undoBooking accepts the offered action and hands it to the server', () => {
  const operation = readFileSync('src/server/api.ts', 'utf8').match(/export const undoBooking = [\s\S]*?\n {2}\}\)/)?.[0] ?? ''
  assert.match(operation, /action: z\./, 'the validator drops action')
  assert.match(operation, /action: data\.action|\.\.\.data/, 'action is not passed on')
})
