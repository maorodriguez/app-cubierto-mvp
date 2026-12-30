import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, renderer } from './table-detail-harness.ts'
import { walkin } from './booking-fixtures.ts'
import { load, text, useT as baseT, type Element } from './load-component.ts'
import { ERR_BOOKING_STALE } from '../src/server/reservations.ts'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { en } from '../src/i18n/en/index.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'
import type { Reservation } from '../src/lib/reservations.ts'

// The id of an undone walk-in is handed to the next one: what was open for the first must not pass to the second.

const useT = () => ({ ...baseT(), status: String })
const gone = walkin({ id: 41, tableId: '1S', zoneName: 'Salón', seatedAt: 1000 })
const next = walkin({ id: 41, tableId: '2S', zoneName: 'Salón', seatedAt: 2000 })
const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', window: null, rotationMinutes: 90, rotationRules: [] }
const plan = { zones: [{ id: 1, name: 'Salón' }], tables: ['1S', '2S'].map((id) => ({ id, zoneId: 1, maxPax: 4, block: null, blocks: [] })) }

type View = 'panel' | 'list' | 'timeline'

// Mounts the real screen with the real card and the real action hook; only the server is fake.
async function screen(t: TestContext, which: View) {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { view, fakes } = renderer()
  let items: Reservation[] = [gone]
  const undone: unknown[] = []
  const injected: Record<string, unknown> = {
    ...fakes,
    useT,
    useDismiss: () => {},
    SLOT_PX: 64,
    LANE_PX: 50,
    undoBooking: async (call: { data: unknown }) => (undone.push(call.data), { ok: false, error: ERR_BOOKING_STALE }),
  }
  const { useBookingActions } = await load('src/components/reservations/use-booking-actions.ts', ['useBookingActions'], injected)
  injected.useBookingActions = useBookingActions
  injected.ReservationCard = (await load('src/components/reservations/reservation-card.tsx', ['ReservationCard'], injected)).ReservationCard
  const [file, name] = { panel: ['panel', 'ReservationPanel'], list: ['booking-list', 'BookingList'], timeline: ['timeline', 'Timeline'] }[which]
  const component = (await load(`src/components/reservations/${file}.tsx`, [name], injected))[name]

  let afterRefresh = items
  const change = (to: Reservation[]) => {
    items = to
    view.update()
  }
  const refresh = async () => change(afterRefresh)
  function Screen() {
    const actions = useBookingActions({ upsert: () => {}, refresh })
    const props = { day, plan, items, zones: ['Salón'], today: day.today, date: day.date, now: Date.now, actions, filters: DEFAULT_FILTERS, onFilters: () => {}, upsert: () => {}, refresh }
    return { type: component, props }
  }
  view.mount(() => ({ type: Screen, props: {} }))

  const where = (match: (e: Element) => boolean) => all(view.tree, match)[0]
  const byId = (id: string) => where((e) => e.props['data-testid'] === id)
  const press = (id: string) => byId(id).props.onClick()
  // Opens the undo confirmation of walk-in 41 the way each screen offers it.
  const askUndo = () => {
    if (which === 'panel') press('tab-seated')
    if (which === 'timeline') where((e) => 'onOpen' in e.props).props.onOpen({ focus() {} })
    if (which === 'list') where((e) => e.props['aria-haspopup'] === 'menu').props.onClick()
    press('undo-41')
  }
  const alerts = () => all(view.tree, (e) => e.props.role === 'alert').map(text)
  return { view, byId, press, where, askUndo, alerts, change, undone, onRefresh: (to: Reservation[]) => void (afterRefresh = to) }
}

for (const which of ['panel', 'list', 'timeline'] as const) {
  test(`${which}: an open undo confirmation does not pass to the walk-in that reused the id`, async (t) => {
    const s = await screen(t, which)
    s.askUndo()
    assert.ok(s.byId('undo-confirm-41'), 'the confirmation is open')

    s.change([next])

    assert.equal(s.byId('undo-confirm-41'), undefined, '"Yes" would delete the new walk-in')
    s.view.unmount()
  })
}

test('list: an open actions menu does not pass to the walk-in that reused the id', async (t) => {
  const s = await screen(t, 'list')
  s.where((e) => e.props['aria-haspopup'] === 'menu').props.onClick()
  s.change([next])
  assert.equal(s.where((e) => e.props.role === 'menu'), undefined, '"Free table" would release the new walk-in')
  s.view.unmount()
})

test('timeline: a refused undo is still shown after the booking leaves the screen', async (t) => {
  const s = await screen(t, 'timeline')
  s.askUndo()
  s.onRefresh([])
  s.press('undo-confirm-41')
  await new Promise((r) => setImmediate(r))

  assert.equal(s.byId('timeline-dialog'), undefined, 'the dialog closed')
  assert.deepEqual(s.alerts(), [en['error.booking.stale']])
  s.where((e) => 'showStatus' in e.props).props.onChange(DEFAULT_FILTERS)
  assert.deepEqual(s.alerts(), [], 'changing the filters dismisses it')
  s.view.unmount()
})

test('timeline: a refused undo of a booking still on screen is shown once, on its card', async (t) => {
  const s = await screen(t, 'timeline')
  s.askUndo()
  s.press('undo-confirm-41')
  await new Promise((r) => setImmediate(r))

  assert.equal(s.byId('timeline-error'), undefined)
  assert.ok(s.byId('booking-error'), 'on the card')
  assert.deepEqual(s.alerts(), [en['error.booking.stale']])
  s.view.unmount()
})

test('a released booking that came back is still the same one: no remount on a status change', async (t) => {
  const s = await screen(t, 'list')
  s.askUndo()
  s.change([{ ...gone, status: BookingStatus.seated, pax: 3 }])
  assert.ok(s.byId('undo-confirm-41'), 'the same occupation keeps its confirmation')
  s.view.unmount()
})
