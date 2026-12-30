import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FILTERS, filterBookings, isFiltering, type Filters } from '../src/lib/booking-filters.ts'
import { booking, walkin } from './booking-fixtures.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const ana = booking({ id: 101, notes: 'Celebran cumpleaños' })
const luis = booking({
  id: 102,
  tableId: '12J',
  zoneName: 'Terraza',
  customer: { id: 2, name: 'Luis Mótest', countryCode: '+57', phone: '3109876543', vip: false, blocked: false },
  status: BookingStatus.seated,
})
const marta = booking({
  id: 103,
  tableId: 'VIP1',
  zoneName: 'Segundo Piso',
  customer: { id: 3, name: 'Marta Dúñtest', countryCode: '+52', phone: '5512345678', vip: false, blocked: false },
  status: BookingStatus.cancelled,
})
const w = walkin({ id: 104, tableId: '1S' })
const all = [ana, luis, marta, w]

const ids = (f: Partial<Filters>, items: (typeof all)[number][] = all) => filterBookings(items, { ...DEFAULT_FILTERS, ...f }).map((b) => b.id)

test('no criteria returns everything', () => {
  assert.deepEqual(ids({}), [101, 102, 103, 104])
  assert.deepEqual(ids({ q: '   ' }), [101, 102, 103, 104])
})

test('search by name ignoring accents and case', () => {
  assert.deepEqual(ids({ q: 'petest' }), [101])
  assert.deepEqual(ids({ q: 'MOTEST' }), [102])
  assert.deepEqual(ids({ q: 'duntest' }), [103])
})

test('partial phone search, with spaces and dashes', () => {
  assert.deepEqual(ids({ q: '30012' }), [101])
  assert.deepEqual(ids({ q: '300 123-4' }), [101])
  assert.deepEqual(ids({ q: '3109' }), [102])
})

test('search by notes, table and zone', () => {
  assert.deepEqual(ids({ q: 'cumpleanos' }), [101])
  assert.deepEqual(ids({ q: '12j' }), [102])
  assert.deepEqual(ids({ q: 'terraza' }), [102])
  assert.deepEqual(ids({ q: 'vip1' }), [103])
})

test('"walk" finds the walk-ins', () => {
  assert.deepEqual(ids({ q: 'walk' }), [104])
  assert.deepEqual(ids({ q: 'walk-in' }), [104])
})

test('no matches returns empty', () => {
  assert.deepEqual(ids({ q: 'zzzz' }), [])
})

test('type, zone and status', () => {
  assert.deepEqual(ids({ type: 'walkIns' }), [104])
  assert.deepEqual(ids({ type: 'reservations' }), [101, 102, 103])
  assert.deepEqual(ids({ zone: 'Terraza' }), [102])
  assert.deepEqual(ids({ status: 'cancelled' }), [103])
  assert.deepEqual(ids({ status: 'seated' }), [102, 104])
  assert.deepEqual(ids({ status: 'upcoming' }), [101])
  assert.deepEqual(ids({ status: 'finished' }), [])
})

test('the criteria are combined', () => {
  assert.deepEqual(ids({ q: 'ana', type: 'reservations', zone: 'Salón Principal' }), [101])
  assert.deepEqual(ids({ q: 'ana', zone: 'Terraza' }), [])
  assert.deepEqual(ids({ type: 'reservations', status: 'seated' }), [102])
})

test('isFiltering tells apart the initial value', () => {
  assert.equal(isFiltering(DEFAULT_FILTERS), false)
  assert.equal(isFiltering({ ...DEFAULT_FILTERS, q: '  ' }), false)
  assert.equal(isFiltering({ ...DEFAULT_FILTERS, q: 'a' }), true)
  assert.equal(isFiltering({ ...DEFAULT_FILTERS, type: 'walkIns' }), true)
  assert.equal(isFiltering({ ...DEFAULT_FILTERS, zone: 'Terraza' }), true)
  assert.equal(isFiltering({ ...DEFAULT_FILTERS, status: 'seated' }), true)
})

// Kept out of `all`, which the tests above compare by id.
const vipAna = booking({ id: 201, customer: { ...ana.customer!, vip: true } })

test('"vip" finds the bookings of VIP customers', () => {
  for (const q of ['vip', 'VIP', ' vip ', 'víp', 'vi', 'vip ana']) assert.deepEqual(ids({ q }, [vipAna]), [201], q)
  for (const q of ['vip1', 'vips', 'v.i.p.', 'no vip', 'ana vip']) assert.deepEqual(ids({ q }, [vipAna]), [], q)
  assert.deepEqual(ids({ q: 'vip', zone: 'Terraza' }, [vipAna]), [])
  assert.deepEqual(ids({ q: 'vip', type: 'walkIns' }, [vipAna]), [])
  assert.deepEqual(ids({ q: 'vip', status: 'seated' }, [vipAna]), [])
})

test('"vip" still finds what it found before, and nothing else without the mark', () => {
  const noted = booking({ id: 202, notes: 'Mesa VIP' })
  const vipTableWalkin = walkin({ id: 203, tableId: 'VIP1' })
  assert.deepEqual(ids({ q: 'vip' }, [...all, noted, vipTableWalkin]), [103, 202, 203])
})

test('"vip" returns every status of a VIP customer', () => {
  const finished = booking({ id: 204, customer: vipAna.customer, status: BookingStatus.finished })
  const cancelled = booking({ id: 205, customer: vipAna.customer, status: BookingStatus.cancelled })
  assert.deepEqual(ids({ q: 'vip' }, [finished, cancelled]), [204, 205])
})

test('"vip" with a zone or type keeps the VIP bookings that meet it', () => {
  assert.deepEqual(ids({ q: 'vip', zone: 'Salón Principal' }, [vipAna, ...all]), [201])
  assert.deepEqual(ids({ q: 'vip', type: 'reservations', status: 'upcoming' }, [vipAna, ...all]), [201])
})

test('"vip" finds a name or zone with that text, and blacklisting is not the mark', () => {
  const named = booking({ id: 206, customer: { ...ana.customer!, name: 'Vipin Demo' } })
  const zoned = walkin({ id: 207, zoneName: 'Terraza VIP' })
  const blocked = booking({ id: 208, customer: { ...ana.customer!, blocked: true } })
  assert.deepEqual(ids({ q: 'vip' }, [named, zoned, blocked]), [206, 207])
})

test('a phone typed with its dialing code, as the screens show it', () => {
  for (const q of ['+57 300 123 4567', '+573001234567', '+57 300-123-4567', ' +57 3001234567 ', '+57\u00a0300\u00a0123\u00a04567', '+57 300 12', '+ 57 300'])
    assert.deepEqual(ids({ q }), [101], q)
  // Code and phone are matched from the start, and only with the "+".
  for (const q of ['+1 300 123', '+7 300 123', '57 300 123 4567']) assert.deepEqual(ids({ q }), [], q)
})

test('"+ 1" still finds it written in a name', () => {
  const plus = booking({ id: 105, customer: { id: 5, name: 'Rosa + 1', countryCode: '+57', phone: '3200000000', vip: false, blocked: false } })
  assert.deepEqual(ids({ q: '+ 1' }, [...all, plus]), [105])
})

test('a lone "+" is no phone: it lists every booking that has a customer', () => {
  assert.deepEqual(ids({ q: '+' }), [101, 102, 103])
})
