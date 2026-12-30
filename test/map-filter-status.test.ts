import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, fakes, idle, load, render, text } from './load-component.ts'
import { DEFAULT_FILTERS, type Filters } from '../src/lib/booking-filters.ts'

// The Map panel and the List share one set of filters; the status one has no control in the panel, which filters by tabs.
test('map panel: changing one of its filters keeps the List status filter', async () => {
  const { FilterBar } = await load('src/components/reservations/filter-bar.tsx', ['FilterBar'], fakes())
  const filters: Filters = { ...DEFAULT_FILTERS, status: 'cancelled' }
  const sent: Filters[] = []
  const panel = await render(
    'src/components/reservations/panel.tsx',
    'ReservationPanel',
    { day: { date: '2026-10-19', today: '2026-10-19' }, items: [], filters, onFilters: (f: Filters) => sent.push(f), zones: ['Terraza'], collapsed: false },
    { FilterBar, useBookingActions: () => idle },
  )
  const control = (name: string) => all(panel, (e) => e.props.name === name)[0]
  control('filter-q').props.onChange({ target: { value: 'ana' } })
  control('filter-type').props.onChange({ target: { value: 'walkIns' } })
  control('filter-zone').props.onChange({ target: { value: 'Terraza' } })
  assert.deepEqual(sent, [
    { ...filters, q: 'ana' },
    { ...filters, type: 'walkIns' },
    { ...filters, zone: 'Terraza' },
  ])
})

test('map panel: both "Clear filters" buttons clear its filters and keep the List status filter', async () => {
  const { FilterBar } = await load('src/components/reservations/filter-bar.tsx', ['FilterBar'], fakes())
  const filters: Filters = { ...DEFAULT_FILTERS, q: 'nobody', status: 'cancelled' }
  const sent: Filters[] = []
  const panel = await render(
    'src/components/reservations/panel.tsx',
    'ReservationPanel',
    { day: { date: '2026-10-19', today: '2026-10-19' }, items: [], filters, onFilters: (f: Filters) => sent.push(f), zones: [], collapsed: false },
    { FilterBar, useBookingActions: () => idle },
  )
  const buttons = all(panel, (e) => e.type === 'button' && text(e) === 'Clear filters')
  assert.equal(buttons.length, 2)
  for (const b of buttons) b.props.onClick()
  assert.deepEqual(sent, Array(2).fill({ ...DEFAULT_FILTERS, status: 'cancelled' }))
})
