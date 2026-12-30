import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BLOCK_REASON_MAX,
  fieldErrors,
  normalizePhone,
  originMsg,
  overlaps,
  reservationEditSchema,
  reservationSchema,
  STAY_MINUTES,
} from '../src/lib/reservations.ts'
import { es, esFields } from './helpers.ts'

const valid = {
  customer: { name: 'Ana Pétest', countryCode: '+57', phone: '300 123-4567', email: '' },
  date: '2026-10-20',
  time: '20:00',
  pax: 3,
  tableId: '5S',
  origin: 'telefono',
  notes: '  cumpleaños  ',
}

const errorsOf = (input: unknown) => {
  const r = reservationSchema.safeParse(input)
  return r.success ? null : esFields(fieldErrors(r.error))
}

test('a valid booking is normalized (phone without spaces or dashes, notes trimmed, empty email = absent)', () => {
  const r = reservationSchema.parse(valid)
  assert.equal(r.customer.phone, '3001234567')
  assert.equal(r.customer.email, undefined)
  assert.equal(r.notes, 'cumpleaños')
  assert.equal(normalizePhone('300 123-4567'), '3001234567')
})

test('the default dial code is +57', () => {
  const r = reservationSchema.parse({ ...valid, customer: { name: 'Ana', phone: '3001234567' } })
  assert.equal(r.customer.countryCode, '+57')
})

test('phone: 5 and 16 digits or with letters are rejected; 6 and 15 are accepted', () => {
  const phone = (p: string) => errorsOf({ ...valid, customer: { ...valid.customer, phone: p } })
  assert.match(es(phone('12345')?.['customer.phone']), /entre 6 y 15/)
  assert.match(phone('1'.repeat(16))?.['customer.phone'] ?? '', /entre 6 y 15/)
  assert.match(es(phone('30012abc67')?.['customer.phone']), /entre 6 y 15/)
  assert.equal(phone('123456'), null)
  assert.equal(phone('1'.repeat(15)), null)
})

test('empty name and invalid email give one message per field', () => {
  const errs = errorsOf({ ...valid, customer: { name: '   ', phone: '3001234567', email: 'no-es-correo' } })!
  assert.equal(errs['customer.name'], 'Escribe el nombre')
  assert.equal(errs['customer.email'], 'El correo no es válido')
})

test('time, date, people, table, origin and notes are validated', () => {
  assert.match(es(errorsOf({ ...valid, time: '25:00' })!.time), /HH:MM/)
  assert.match(es(errorsOf({ ...valid, time: '9:00' })!.time), /HH:MM/)
  assert.equal(errorsOf({ ...valid, time: '00:00' }), null)
  assert.equal(errorsOf({ ...valid, time: '23:59' }), null)
  assert.ok(errorsOf({ ...valid, date: '2026-02-30' })!.date)
  assert.ok(errorsOf({ ...valid, pax: 0 })!.pax)
  assert.ok(errorsOf({ ...valid, pax: 2.5 })!.pax)
  assert.ok(errorsOf({ ...valid, pax: undefined })!.pax)
  assert.ok(errorsOf({ ...valid, tableId: '' })!.tableId)
  assert.ok(errorsOf({ ...valid, origin: 'paloma' })!.origin)
  assert.equal(errorsOf({ ...valid, notes: 'x'.repeat(500) }), null)
  assert.match(es(errorsOf({ ...valid, notes: 'x'.repeat(501) })!.notes), /500/)
})

test('overlaps: 119 minutes overlap and 120 do not', () => {
  assert.equal(STAY_MINUTES, 120)
  assert.ok(overlaps('20:00', '20:00'))
  assert.ok(overlaps('20:00', '21:59'))
  assert.ok(overlaps('21:59', '20:00'))
  assert.ok(!overlaps('20:00', '22:00'))
  assert.ok(!overlaps('22:00', '20:00'))
})

test('originMsg', () => {
  assert.equal(es(originMsg('metaads')), 'Meta Ads')
  assert.equal(es(originMsg('telefono')), 'teléfono')
  assert.equal(es(originMsg(null)), '')
})


const editInput = { date: '2026-10-20', time: '20:00', pax: 3, tableId: '5S', origin: 'telefono' }
const editErrors = (input: unknown) => {
  const r = reservationEditSchema.safeParse(input)
  return r.success ? null : esFields(fieldErrors(r.error))
}

test('reservationEditSchema: the five required fields and optional notes', () => {
  assert.equal(editErrors(editInput), null)
  assert.deepEqual(Object.keys(editErrors({}) ?? {}).sort(), ['date', 'origin', 'pax', 'tableId', 'time'])
})

test('reservationEditSchema ignores the customer and empty notes mean "no notes"', () => {
  assert.equal(reservationEditSchema.parse({ ...editInput, notes: '   ' }).notes, undefined)
  assert.equal(reservationEditSchema.parse({ ...editInput, notes: ' hola ' }).notes, 'hola')
  assert.equal('customer' in reservationEditSchema.parse({ ...editInput, customer: { name: 'x' } }), false)
})

test('reservationEditSchema validates time, people, origin and notes the same as on create', () => {
  assert.match(es(editErrors({ ...editInput, time: '25:00' })!.time), /HH:MM/)
  assert.ok(editErrors({ ...editInput, pax: 0 })!.pax)
  assert.ok(editErrors({ ...editInput, origin: 'paloma' })!.origin)
  assert.ok(editErrors({ ...editInput, date: '2026-02-30' })!.date)
  assert.equal(editErrors({ ...editInput, notes: 'x'.repeat(500) }), null)
  assert.ok(editErrors({ ...editInput, notes: 'x'.repeat(501) })!.notes)
})

test('BLOCK_REASON_MAX is 200', () => {
  assert.equal(BLOCK_REASON_MAX, 200)
})
