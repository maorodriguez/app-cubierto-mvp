import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CUSTOMER_FILTERS,
  customerFormSchema,
  formatBirthday,
  hasCustomerFilters,
  isValidBirthday,
  normalizePage,
} from '../src/lib/customers.ts'
import { fieldErrors } from '../src/lib/reservations.ts'
import { es, esFields } from './helpers.ts'

const base = { name: 'Ana Pétest', countryCode: '+57', phone: '300 123-4567' }
const errorsOf = (input: unknown) => {
  const r = customerFormSchema.safeParse(input)
  return r.success ? null : esFields(fieldErrors(r.error))
}

test('isValidBirthday: 29/02 and 31/12 yes; 31/04, 00/05, 13/13 and odd formats no', () => {
  assert.ok(isValidBirthday('02-29'))
  assert.ok(isValidBirthday('12-31'))
  assert.ok(isValidBirthday('01-01'))
  assert.ok(!isValidBirthday('04-31'))
  assert.ok(!isValidBirthday('02-30'))
  assert.ok(!isValidBirthday('05-00'))
  assert.ok(!isValidBirthday('13-13'))
  assert.ok(!isValidBirthday('00-10'))
  assert.ok(!isValidBirthday('3-14'))
  assert.ok(!isValidBirthday('14/03'))
  assert.ok(!isValidBirthday('2026-03-14'))
  assert.ok(!isValidBirthday(''))
})

test('the schema normalizes and applies the default values', () => {
  const r = customerFormSchema.parse({ ...base, email: '', birthday: '', notes: '   ' })
  assert.deepEqual(
    { phone: r.phone, code: r.countryCode, email: r.email, birthday: r.birthday, notes: r.notes, vip: r.vip },
    { phone: '3001234567', code: '+57', email: undefined, birthday: undefined, notes: undefined, vip: false },
  )
})

test('a valid birthday is kept and an invalid one gives one message per field', () => {
  assert.equal(customerFormSchema.parse({ ...base, birthday: '03-14' }).birthday, '03-14')
  assert.equal(errorsOf({ ...base, birthday: '04-31' })?.birthday, 'Elige un día y un mes válidos')
  assert.equal(errorsOf({ ...base, birthday: '13-13' })?.birthday, 'Elige un día y un mes válidos')
  assert.equal(errorsOf({ ...base, birthday: '02-29' }), null)
})

test('notes: 500 characters yes, 501 no, and they are trimmed', () => {
  assert.equal(errorsOf({ ...base, notes: 'x'.repeat(500) }), null)
  assert.match(es(errorsOf({ ...base, notes: 'x'.repeat(501) })?.notes), /500/)
  assert.equal(customerFormSchema.parse({ ...base, notes: '  hola  ' }).notes, 'hola')
})

test('name, phone, country code and email are validated as when booking', () => {
  assert.equal(errorsOf({ ...base, name: '   ' })?.name, 'Escribe el nombre')
  assert.match(es(errorsOf({ ...base, phone: '12345' })?.phone), /entre 6 y 15/)
  assert.match(es(errorsOf({ ...base, phone: '30012abc67' })?.phone), /entre 6 y 15/)
  assert.equal(errorsOf({ ...base, phone: '123456' }), null)
  assert.match(es(errorsOf({ ...base, countryCode: '57' })?.countryCode), /indicativo/)
  assert.equal(errorsOf({ ...base, email: 'no-es-correo' })?.email, 'El correo no es válido')
  assert.equal(errorsOf({ ...base, email: 'ana@correo.co' }), null)
})

test('vip accepts booleans and rejects other types', () => {
  assert.equal(customerFormSchema.parse({ ...base, vip: true }).vip, true)
  assert.ok(errorsOf({ ...base, vip: 'si' })?.vip)
})

test('formatBirthday: MM-DD to dd/mm and empty for nothing or invalid', () => {
  assert.equal(formatBirthday('03-14'), '14/03')
  assert.equal(formatBirthday('12-01'), '01/12')
  assert.equal(formatBirthday(null), '')
  assert.equal(formatBirthday(undefined), '')
  assert.equal(formatBirthday('04-31'), '')
  assert.equal(formatBirthday('basura'), '')
})

test('normalizePage: invalid, negative and non-integer fall back to 1', () => {
  assert.equal(normalizePage(3), 3)
  assert.equal(normalizePage(1), 1)
  for (const bad of [0, -2, 1.5, Number.NaN, '2', undefined, null, Infinity]) assert.equal(normalizePage(bad), 1, String(bad))
})

test('hasCustomerFilters ignores the page and recognizes each criterion', () => {
  assert.equal(hasCustomerFilters(DEFAULT_CUSTOMER_FILTERS), false)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, page: 4 }), false)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, q: '  ' }), false)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, q: 'ana' }), true)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, vip: 'vip' }), true)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, email: 'without' }), true)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, birthday: true }), true)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, sort: 'bookings' }), true)
})
