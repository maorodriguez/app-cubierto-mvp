import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, i18n, idle, render, text, type Element } from './load-component.ts'
import { booking, table } from './booking-fixtures.ts'
import type { Locale } from '../src/i18n/core.ts'
import { DEFAULT_FILTERS, type Filters } from '../src/lib/booking-filters.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

// The "vip" search as the three views of /reservations draw it, and the placeholder that announces it.

// The hooks only these views use; `all` then lists every element of the drawn tree.
const draw = async (file: string, name: string, props: object, locale: Locale = 'en') => {
  const page = await render(`src/components/reservations/${file}.tsx`, name, props, { useT: i18n(locale), useBookingActions: () => idle, useDismiss: () => {}, SLOT_PX: 40, LANE_PX: 40 })
  return all(page, () => true)
}

const customer = (vip: boolean) => ({ id: vip ? 2 : 1, name: vip ? 'Luis Mótest' : 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip, blocked: false })
const items = [
  booking({ id: 301, customer: customer(true), tableId: '1S' }),
  booking({ id: 302, customer: customer(true), tableId: '2S', status: BookingStatus.seated }),
  booking({ id: 303, customer: customer(true), tableId: '3S', status: BookingStatus.cancelled }),
  booking({ id: 304, customer: customer(false), tableId: '4S' }),
]
const vip: Filters = { ...DEFAULT_FILTERS, q: 'vip' }
const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', rotationMinutes: 120, rotationRules: [], window: null, items }
const panel = (list: unknown[]) => draw('panel', 'ReservationPanel', { day, items: list, zones: [], filters: vip })
const counts = (page: Element[]) => page.filter((e) => String(e.props['data-testid']).startsWith('count-')).map((e) => [e.props.children].flat().join(''))

test('"vip" in the Map panel: the tabs count only the VIP bookings, cancelled ones under "finished"', async () => {
  const page = await panel(items)
  assert.deepEqual(counts(page), ['(1)', '(1)', '(1)'])
  assert.deepEqual(page.flatMap((e) => (e.props.booking ? [e.props.booking.id] : [])), [301])
})

test('"vip" matching only in another tab of the Map panel: that tab counts it, and it is not "no results"', async () => {
  const page = await panel([items[1], items[3]])
  assert.deepEqual(counts(page), ['(0)', '(1)', '(0)'])
  const ids = page.map((e) => e.props['data-testid'])
  assert.ok(ids.includes('panel-empty') && !ids.includes('panel-no-results'))
})

test('"vip" in the List draws the rows of the VIP bookings and counts only them', async () => {
  const page = await draw('booking-list', 'BookingList', { items, zones: ['Salón Principal'], today: day.today, date: day.date, now: Date.now, actions: idle, filters: vip })
  assert.deepEqual(page.flatMap((e) => String(e.props['data-testid']).match(/^row-(\d+)$/)?.slice(1) ?? []), ['301', '302', '303'])
  const facts = (testid: string) => all(page.find((e) => e.props['data-testid'] === testid), (e) => e.type === 'td' || (e.type === 'span' && !e.props['data-testid'])).map(text)
  // The fourth booking, not VIP, shares the hour and the zone: it is in neither count.
  assert.deepEqual(facts('counters-20:00'), ['0 walk-ins', '2 bookings', '4 people'])
  assert.deepEqual(facts('summary-Salón Principal'), ['2', '2', '4', '0'])
})

test('"vip" in the Timeline draws the blocks of the VIP bookings, the cancelled one only with that status', async () => {
  const plan = { zones: [{ id: 1, name: 'Salón Principal' }], tables: ['1S', '2S', '3S', '4S'].map((t) => table(t, 4)) }
  const blocks = async (filters: Filters) => {
    const page = await draw('timeline', 'Timeline', { plan, day, items, zones: [], now: Date.now, actions: idle, filters })
    return page.flatMap((e) => (e.props.block ? [e.props.block.booking.id] : []))
  }
  assert.deepEqual(await blocks(vip), [301, 302])
  assert.deepEqual(await blocks({ ...vip, status: 'cancelled' }), [303])
})

test('the search placeholder names VIP in both languages and the field keeps its accessible name', async () => {
  const field = async (locale: Locale) => {
    const page = await draw('filter-bar', 'FilterBar', { filters: DEFAULT_FILTERS, zones: [] }, locale)
    const input = page.find((e) => e.type === 'input')!
    return [input.props.placeholder, input.props['aria-label']]
  }
  assert.deepEqual(await field('es'), ['Nombre, teléfono, notas, mesa o VIP', 'Buscar reservas'])
  assert.deepEqual(await field('en'), ['Name, phone, notes, table or VIP', 'Search bookings'])
})
