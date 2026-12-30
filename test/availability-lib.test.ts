import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RULES, checkReservation, describeExceptionChange, exceptionInputSchema, reservationWindow, rulesInputSchema, scheduleInputSchema, scheduleOutsideWindow, weekdayOf, type Rules } from '../src/lib/availability.ts'
import { fieldErrors, overlaps } from '../src/lib/reservations.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'
import { es, esFields } from './helpers.ts'

const rules = (over: Partial<Rules> = {}): Rules => ({ ...DEFAULT_RULES, ...over })
const open = (start: string, end: string) => ({ open: true as const, start, end })
const NOW = { date: '2026-10-19', time: '19:30' } // Monday
const check = (r: Rules, date: string, time: string, now = NOW) => checkReservation(r, { date, time }, now)
const esc = (c: ReturnType<typeof checkReservation>) => (c ? { field: c.field, error: es(c.error) } : null)

test('weekdayOf: 0 = Sunday', () => {
  assert.equal(weekdayOf('2026-10-18'), 0) // Sunday
  assert.equal(weekdayOf('2026-10-19'), 1) // Monday
  assert.equal(weekdayOf('2026-10-24'), 6) // Saturday
  assert.equal(weekdayOf('2028-02-29'), 2) // leap year, Tuesday
})

test('effective window: bookings, otherwise service hours, otherwise none', () => {
  const r = rules({ service: { 1: open('12:00', '23:00'), 2: open('12:00', '23:00') }, bookings: { 1: open('13:00', '21:00') } })
  assert.deepEqual(reservationWindow(r, '2026-10-19'), open('13:00', '21:00'))
  assert.deepEqual(reservationWindow(r, '2026-10-20'), open('12:00', '23:00'))
  assert.equal(reservationWindow(r, '2026-10-21'), null)
})

test('without rules nothing is rejected (as today)', () => {
  assert.equal(check(DEFAULT_RULES, '2026-10-19', '03:00'), null)
  assert.equal(check(DEFAULT_RULES, '2030-01-01', '23:59'), null)
})

test('closed day', () => {
  const r = rules({ bookings: { 0: { open: false } } })
  assert.deepEqual(esc(check(r, '2026-10-25', '20:00')), { field: 'date', error: 'No se aceptan reservas ese día' }) // Sunday
  assert.equal(check(r, '2026-10-26', '20:00'), null) // Monday not defined
})

test('outside the hours and inclusive limits', () => {
  const r = rules({ bookings: { 5: open('12:00', '22:00') } }) // Friday
  assert.deepEqual(esc(check(r, '2026-10-23', '22:30')), { field: 'time', error: 'Fuera del horario de reservas (12:00 - 22:00)' })
  assert.deepEqual(esc(check(r, '2026-10-23', '11:59')), { field: 'time', error: 'Fuera del horario de reservas (12:00 - 22:00)' })
  assert.equal(check(r, '2026-10-23', '12:00'), null)
  assert.equal(check(r, '2026-10-23', '22:00'), null)
  assert.equal(check(r, '2026-10-23', '22:01')?.field, 'time')
})

test('service hours act as booking hours if there are none of its own', () => {
  const r = rules({ service: { 5: open('12:00', '22:00') } })
  assert.equal(check(r, '2026-10-23', '23:00')?.field, 'time')
  assert.equal(check(r, '2026-10-23', '13:00'), null)
  const closed = rules({ service: { 5: { open: false } } })
  assert.equal(es(check(closed, '2026-10-23', '13:00')?.error), 'No se aceptan reservas ese día')
})

test('lead time: only today and only with a value greater than 0', () => {
  const r = rules({ anticipationMinutes: 60 })
  assert.deepEqual(esc(check(r, '2026-10-19', '20:00')), { field: 'time', error: 'La reserva necesita al menos 1 hora de anticipación' })
  assert.equal(check(r, '2026-10-19', '20:29')?.field, 'time')
  assert.equal(check(r, '2026-10-19', '20:30'), null) // exactly the lead time
  assert.equal(check(r, '2026-10-20', '12:00'), null) // tomorrow
  assert.equal(check(rules({ anticipationMinutes: 0 }), '2026-10-19', '00:01'), null)
})

test('maximum days: 30 yes, 31 no', () => {
  const r = rules({ maxAdvanceDays: 30 })
  assert.equal(check(r, '2026-11-18', '20:00'), null) // today + 30
  assert.deepEqual(esc(check(r, '2026-11-19', '20:00')), { field: 'date', error: 'No se aceptan reservas con más de 30 días de anticipación' })
  assert.equal(check(rules({ maxAdvanceDays: null }), '2030-01-01', '20:00'), null)
})

test('order of the checks: maximum days, closed day, hours and lead time', () => {
  const r = rules({ maxAdvanceDays: 1, bookings: { 3: { open: false } }, anticipationMinutes: 600 })
  assert.match(es(check(r, '2026-10-21', '20:00')!.error), /más de 1 días/) // Wednesday closed, but already past the maximum
  const r2 = rules({ bookings: { 1: open('12:00', '22:00') }, anticipationMinutes: 600 })
  assert.match(es(check(r2, '2026-10-19', '23:00')!.error), /Fuera del horario/) // hours before lead time
})

test('scheduleOutsideWindow', () => {
  assert.equal(scheduleOutsideWindow(open('13:00', '21:00'), open('12:00', '22:00')), false)
  assert.equal(scheduleOutsideWindow(open('12:00', '22:00'), open('12:00', '22:00')), false)
  assert.equal(scheduleOutsideWindow(open('11:00', '21:00'), open('12:00', '22:00')), true)
  assert.equal(scheduleOutsideWindow(open('13:00', '23:00'), open('12:00', '22:00')), true)
  assert.equal(scheduleOutsideWindow(open('13:00', '21:00'), { open: false }), true)
  assert.equal(scheduleOutsideWindow({ open: false }, open('12:00', '22:00')), false)
  assert.equal(scheduleOutsideWindow(undefined, open('12:00', '22:00')), false)
  assert.equal(scheduleOutsideWindow(open('13:00', '21:00'), undefined), false)
})

const week = (over: Record<number, object> = {}) =>
  Array.from({ length: 7 }, (_, weekday) => ({ weekday, mode: 'none', ...(over[weekday] ?? {}) }))
const scheduleErrors = (input: unknown) => {
  const r = scheduleInputSchema.safeParse(input)
  return r.success ? null : esFields(fieldErrors(r.error))
}

test('hours schema: valid, invalid HH:MM, start >= end, repeated days and length', () => {
  assert.equal(scheduleErrors({ kind: ScheduleKind.service, days: week({ 1: { mode: 'open', start: '12:00', end: '23:30' }, 0: { mode: 'closed' } }) }), null)
  assert.equal(scheduleErrors({ kind: ScheduleKind.service, days: week({ 1: { mode: 'open', start: '25:00', end: '23:30' } }) })?.['days.1.start'], 'Usa el formato HH:MM')
  assert.equal(scheduleErrors({ kind: ScheduleKind.service, days: week({ 1: { mode: 'open', start: '12:00' } }) })?.['days.1.end'], 'Usa el formato HH:MM')
  assert.equal(scheduleErrors({ kind: ScheduleKind.bookings, days: week({ 2: { mode: 'open', start: '22:00', end: '12:00' } }) })?.['days.2.start'], 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(scheduleErrors({ kind: ScheduleKind.bookings, days: week({ 2: { mode: 'open', start: '12:00', end: '12:00' } }) })?.['days.2.start'], 'La hora de inicio debe ser anterior a la de fin')
  const dup = week(); dup[3] = { weekday: 2, mode: 'none' }
  assert.equal(scheduleErrors({ kind: ScheduleKind.service, days: dup })?.['days.3.weekday'], 'Día repetido')
  assert.ok(scheduleErrors({ kind: ScheduleKind.service, days: week().slice(0, 6) }))
  assert.ok(scheduleErrors({ kind: 'otro', days: week() }))
})

const rulesErrors = (input: unknown) => {
  const r = rulesInputSchema.safeParse(input)
  return r.success ? null : esFields(fieldErrors(r.error))
}
const ok = { rotationMinutes: 120, anticipationMinutes: 0, maxAdvanceDays: null }

test('rules schema: rotation, lead time and maximum days limits', () => {
  assert.equal(rulesErrors(ok), null)
  assert.ok(rulesErrors({ ...ok, rotationMinutes: 14 })?.rotationMinutes)
  assert.equal(rulesErrors({ ...ok, rotationMinutes: 15 }), null)
  assert.equal(rulesErrors({ ...ok, rotationMinutes: 480 }), null)
  assert.ok(rulesErrors({ ...ok, rotationMinutes: 481 })?.rotationMinutes)
  assert.ok(rulesErrors({ ...ok, rotationMinutes: 90.5 })?.rotationMinutes)
  assert.ok(rulesErrors({ ...ok, anticipationMinutes: -1 })?.anticipationMinutes)
  assert.equal(rulesErrors({ ...ok, anticipationMinutes: 1440 }), null)
  assert.ok(rulesErrors({ ...ok, anticipationMinutes: 1441 })?.anticipationMinutes)
  assert.ok(rulesErrors({ ...ok, maxAdvanceDays: 0 })?.maxAdvanceDays)
  assert.equal(rulesErrors({ ...ok, maxAdvanceDays: 365 }), null)
  assert.ok(rulesErrors({ ...ok, maxAdvanceDays: 366 })?.maxAdvanceDays)
  assert.ok(rulesErrors({ rotationMinutes: 120 })) // missing fields
})

test('overlaps with 90 and 180 minute rotations', () => {
  assert.equal(overlaps('20:00', '21:30', 90), false)
  assert.equal(overlaps('20:00', '21:29', 90), true)
  assert.equal(overlaps('20:00', '22:30', 180), true)
  assert.equal(overlaps('20:00', '23:00', 180), false)
  assert.equal(overlaps('20:00', '21:30'), true) // default 120
})

import { describeRuleChange, describeSchedule, describeScheduleChange } from '../src/lib/availability.ts'
import { tr } from '../src/i18n/core.ts'

test('describeSchedule: undefined, closed and hours', () => {
  assert.equal(es(describeSchedule(undefined)), 'sin definir')
  assert.equal(es(describeSchedule({ open: false })), 'cerrado')
  assert.equal(es(describeSchedule(open('12:00', '23:30'))), '12:00 - 23:30')
})

test('describeScheduleChange: text with the day, the hours and the old and new values', () => {
  assert.equal(
    es(describeScheduleChange(ScheduleKind.service, 1, open('12:00', '22:00'), open('12:00', '23:30'))),
    'Horario de atención · lunes: 12:00 - 22:00 → 12:00 - 23:30',
  )
  assert.equal(es(describeScheduleChange(ScheduleKind.bookings, 0, undefined, { open: false })), 'Horario de reservas · domingo: sin definir → cerrado')
  assert.equal(es(describeScheduleChange(ScheduleKind.bookings, 6, { open: false }, undefined)), 'Horario de reservas · sábado: cerrado → sin definir')
})

test('describeScheduleChange: an equal value produces no description', () => {
  assert.equal(describeScheduleChange(ScheduleKind.service, 1, open('12:00', '22:00'), open('12:00', '22:00')), null)
  assert.equal(describeScheduleChange(ScheduleKind.service, 1, undefined, undefined), null)
  assert.equal(describeScheduleChange(ScheduleKind.service, 1, { open: false }, { open: false }), null)
})

test('describeRuleChange: rotation, lead time and maximum days', () => {
  assert.equal(es(describeRuleChange('rotationMinutes', 120, 90)), 'Rotación: 120 → 90 min')
  assert.equal(es(describeRuleChange('anticipationMinutes', 0, 60)), 'Anticipación mínima: 0 → 1 hora')
  const half = describeRuleChange('anticipationMinutes', 60, 90)!
  assert.equal(es(half), 'Anticipación mínima: 1 → 1,5 horas')
  assert.equal(tr('en', half), 'Minimum notice: 1 → 1.5 hours')
  assert.equal(es(describeRuleChange('anticipationMinutes', 90, 0)), 'Anticipación mínima: 1,5 → 0 horas')
  assert.equal(es(describeRuleChange('anticipationMinutes', 0, 10)), 'Anticipación mínima: 0 → 0,17 horas')
  assert.equal(es(describeRuleChange('maxAdvanceDays', null, 30)), 'Máximo de días de antelación: sin límite → 30 días')
  assert.equal(es(describeRuleChange('maxAdvanceDays', 30, null)), 'Máximo de días de antelación: 30 → sin límite')
  assert.equal(describeRuleChange('rotationMinutes', 120, 120), null)
  assert.equal(describeRuleChange('maxAdvanceDays', null, null), null)
})

// --- Date exceptions ---

const closed = (reason: string | null = null) => ({ open: false as const, reason })
const openEx = (start: string, end: string, reason: string | null = null) => ({ open: true as const, start, end, reason })

test('exception: without it the weekly hours apply', () => {
  const r = rules({ bookings: { 5: open('12:00', '22:00') }, exceptions: { '2026-12-24': closed() } })
  assert.equal(check(r, '2026-10-23', '20:00'), null) // another Friday, no exception
  assert.deepEqual(esc(check(r, '2026-10-23', '22:30')), { field: 'time', error: 'Fuera del horario de reservas (12:00 - 22:00)' })
})

test('exception: closed day, with and without reason', () => {
  const r = rules({ exceptions: { '2026-12-24': closed('Nochebuena'), '2026-12-25': closed() } })
  assert.deepEqual(esc(check(r, '2026-12-24', '20:00')), { field: 'date', error: 'No se aceptan reservas ese día (Nochebuena)' })
  assert.deepEqual(esc(check(r, '2026-12-25', '20:00')), { field: 'date', error: 'No se aceptan reservas ese día' })
  assert.equal(check(r, '2026-12-26', '20:00'), null)
})

test('exception: exceptional hours with valid start and end', () => {
  const r = rules({ bookings: { 1: open('12:00', '22:00') }, exceptions: { '2026-10-26': openEx('12:00', '16:00') } }) // Monday
  assert.equal(check(r, '2026-10-26', '12:00'), null)
  assert.equal(check(r, '2026-10-26', '16:00'), null)
  assert.deepEqual(esc(check(r, '2026-10-26', '20:00')), { field: 'time', error: 'Fuera del horario de reservas (12:00 - 16:00)' })
  assert.equal(check(r, '2026-11-02', '20:00'), null) // another Monday: weekly hours
})

test('exception: opening a closed weekly day, even outside service hours', () => {
  const r = rules({ service: { 0: { open: false } }, bookings: { 0: { open: false } }, exceptions: { '2026-10-25': openEx('12:00', '18:00') } }) // Sunday
  assert.equal(check(r, '2026-10-25', '13:00'), null)
  assert.deepEqual(esc(check(r, '2026-11-01', '13:00')), { field: 'date', error: 'No se aceptan reservas ese día' }) // another Sunday
  const outside = rules({ service: { 1: open('12:00', '14:00') }, exceptions: { '2026-10-26': openEx('18:00', '23:00') } })
  assert.equal(check(outside, '2026-10-26', '20:00'), null) // it does not need to fit within service hours
  assert.deepEqual(reservationWindow(outside, '2026-10-26'), open('18:00', '23:00'))
})

test('exception: the maximum days and lead time still apply', () => {
  const r = rules({ maxAdvanceDays: 30, anticipationMinutes: 60, exceptions: { '2026-10-19': openEx('12:00', '23:00'), '2026-12-24': openEx('12:00', '16:00') } })
  assert.deepEqual(esc(check(r, '2026-12-24', '12:00')), { field: 'date', error: 'No se aceptan reservas con más de 30 días de anticipación' })
  assert.deepEqual(esc(check(r, '2026-10-19', '20:00')), { field: 'time', error: 'La reserva necesita al menos 1 hora de anticipación' }) // it is 19:30
  assert.equal(check(r, '2026-10-19', '21:00'), null)
})

const exceptionErrors = (today: string, v: object): Record<string, string> => {
  const res = exceptionInputSchema(today).safeParse(v)
  assert.equal(res.success, false)
  return res.success ? {} : esFields(fieldErrors(res.error))
}

test('exception schema: dates', () => {
  const schema = exceptionInputSchema('2026-10-19')
  const ok = (date: string) => schema.safeParse({ date, mode: 'closed' }).success
  const bad = (date: string) => exceptionErrors('2026-10-19', { date, mode: 'closed' }).date
  assert.equal(ok('2026-10-19'), true) // today
  assert.equal(ok('2028-10-18'), true) // 730 days
  assert.equal(bad('2028-10-19'), 'Máximo dos años de anticipación') // 731 days
  assert.equal(bad('2026-10-18'), 'La fecha ya pasó')
  assert.equal(bad('2026-02-30'), 'Elige una fecha válida')
  assert.equal(bad('24/12/2026'), 'Elige una fecha válida')
})

test('exception schema: times and reason', () => {
  const schema = exceptionInputSchema('2026-10-19')
  const errs = (v: object) => exceptionErrors('2026-10-19', { date: '2026-12-24', ...v })
  assert.equal(schema.safeParse({ date: '2026-12-24', mode: 'open', start: '12:00', end: '16:00' }).success, true)
  assert.equal(errs({ mode: 'open', start: '16:00', end: '12:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(errs({ mode: 'open', start: '12:00', end: '12:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(errs({ mode: 'open', start: '25:00', end: '16:00' }).start, 'Usa el formato HH:MM')
  assert.equal(errs({ mode: 'open', start: '12:00' }).end, 'Usa el formato HH:MM')
  assert.equal(schema.safeParse({ date: '2026-12-24', mode: 'closed', start: '99', end: 'x' }).success, true) // closed ignores the hours
  assert.equal(errs({ mode: 'closed', reason: 'a'.repeat(101) }).reason, 'Máximo 100 caracteres')
  const withReason = schema.safeParse({ date: '2026-12-24', mode: 'closed', reason: `  ${'a'.repeat(100)}  ` })
  assert.equal(withReason.success && withReason.data.reason?.length, 100) // trimmed before measuring
  const empty = schema.safeParse({ date: '2026-12-24', mode: 'closed', reason: '   ' })
  assert.equal(empty.success && empty.data.reason, undefined)
})

test('log text: creation, change, removal, reason and no change', () => {
  assert.equal(es(describeExceptionChange('2026-12-24', undefined, closed('Nochebuena'))), 'Excepción de horario · 24/12/2026: sin excepción → cerrado (Nochebuena)')
  assert.equal(es(describeExceptionChange('2026-12-24', closed('Nochebuena'), openEx('12:00', '16:00'))), 'Excepción de horario · 24/12/2026: cerrado (Nochebuena) → 12:00 - 16:00')
  assert.equal(es(describeExceptionChange('2026-12-24', openEx('12:00', '16:00'), undefined)), 'Excepción de horario · 24/12/2026: 12:00 - 16:00 → sin excepción')
  assert.equal(es(describeExceptionChange('2026-12-24', closed('A'), closed('B'))), 'Excepción de horario · 24/12/2026: cerrado (A) → cerrado (B)')
  assert.equal(describeExceptionChange('2026-12-24', closed('A'), closed('A')), null)
  assert.equal(describeExceptionChange('2026-12-24', undefined, undefined), null)
})
