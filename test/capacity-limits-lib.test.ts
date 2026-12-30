import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applies, checkLimits, describeDays, describeLimit, describeLimitChange, limitInputSchema, type CapacityLimit } from '../src/lib/capacity-limits.ts'
import { fieldErrors } from '../src/lib/reservations.ts'
import { es, esFields } from './helpers.ts'

const TODAY = '2026-10-19' // Monday
const FRI = '2026-10-23' // Friday
let id = 0
const lim = (o: Partial<CapacityLimit> = {}): CapacityLimit => ({ id: ++id, kind: 'personas', weekdays: [1, 2, 3, 4, 5], date: null, start: '20:00', end: '22:00', max: 40, ...o })
const check = (limits: CapacityLimit[], time: string, pax: number, existing: { time: string; pax: number }[] = [], date = FRI) => {
  const r = checkLimits(limits, { date, time, pax }, existing)
  return r && { error: es(r.error) }
}

test('people limit: full, with room and exactly at the maximum', () => {
  const limits = [lim()]
  const booked = [{ time: '21:00', pax: 36 }]
  assert.deepEqual(check(limits, '20:30', 6, booked), { error: 'Se alcanzó el límite de 40 personas entre 20:00 y 22:00' })
  assert.equal(check(limits, '20:30', 4, booked), null) // 36 + 4 = 40
  assert.equal(check(limits, '20:30', 2, booked), null)
  assert.deepEqual(check(limits, '20:30', 41, []), { error: 'Se alcanzó el límite de 40 personas entre 20:00 y 22:00' }) // a single booking already exceeds it
})

test('the message uses the singular with a maximum of 1', () => {
  assert.deepEqual(check([lim({ kind: 'reservas', max: 1 })], '21:00', 1, [{ time: '20:00', pax: 2 }]), { error: 'Se alcanzó el límite de 1 reserva entre 20:00 y 22:00' })
  assert.deepEqual(check([lim({ max: 1 })], '21:00', 2, []), { error: 'Se alcanzó el límite de 1 persona entre 20:00 y 22:00' })
})

test('bookings limit: counts bookings, not people', () => {
  const limits = [lim({ kind: 'reservas', max: 3 })]
  const three = [{ time: '20:00', pax: 8 }, { time: '21:00', pax: 8 }, { time: '22:00', pax: 8 }]
  assert.deepEqual(check(limits, '21:30', 1, three), { error: 'Se alcanzó el límite de 3 reservas entre 20:00 y 22:00' })
  assert.equal(check(limits, '21:30', 1, three.slice(0, 2)), null)
})

test('the time slot includes start and end and leaves everything else out', () => {
  const limits = [lim({ max: 4 })]
  const full = [{ time: '21:00', pax: 4 }]
  assert.notEqual(check(limits, '20:00', 1, full), null)
  assert.notEqual(check(limits, '22:00', 1, full), null)
  assert.equal(check(limits, '19:59', 1, full), null)
  assert.equal(check(limits, '22:01', 1, full), null)
})

test('existing items outside the time slot do not add up', () => {
  const limits = [lim({ max: 10 })]
  assert.equal(check(limits, '21:00', 5, [{ time: '19:00', pax: 9 }, { time: '23:00', pax: 9 }, { time: '20:00', pax: 5 }]), null) // 5 + 5
  assert.notEqual(check(limits, '21:00', 6, [{ time: '20:00', pax: 5 }]), null)
})

test('another day or no limits: accepted', () => {
  const full = [{ time: '21:00', pax: 40 }]
  assert.equal(check([lim()], '21:00', 2, full, '2026-10-24'), null) // Saturday, the limit is Monday to Friday
  assert.equal(check([], '21:00', 2, full), null)
  assert.equal(check([lim({ weekdays: null, date: '2026-12-24' })], '21:00', 2, full), null) // another date
})

test('weekly and date limit at the same time: the lowest decides', () => {
  const limits = [lim({ max: 40 }), lim({ weekdays: null, date: FRI, max: 20 })]
  const booked = [{ time: '21:00', pax: 19 }]
  assert.deepEqual(check(limits, '21:00', 2, booked), { error: 'Se alcanzó el límite de 20 personas entre 20:00 y 22:00' })
  assert.equal(check(limits, '21:00', 1, booked), null)
})

test('several limits: all must be met and the most restrictive is reported', () => {
  const limits = [lim({ max: 40 }), lim({ kind: 'reservas', max: 2, id: 99 })]
  const booked = [{ time: '20:00', pax: 5 }, { time: '21:00', pax: 5 }]
  assert.deepEqual(check(limits, '21:30', 2, booked), { error: 'Se alcanzó el límite de 2 reservas entre 20:00 y 22:00' }) // meets people, exceeds bookings
  assert.equal(check(limits, '21:30', 2, booked.slice(0, 1)), null) // meets both
  const both = [lim({ max: 12 }), lim({ kind: 'reservas', max: 2, id: 98 })]
  assert.deepEqual(check(both, '21:30', 8, booked), { error: 'Se alcanzó el límite de 2 reservas entre 20:00 y 22:00' }) // both fail: the lower maximum wins
})

test('applies: day of the week or date', () => {
  assert.equal(applies(lim(), FRI), true)
  assert.equal(applies(lim(), '2026-10-25'), false) // Sunday
  assert.equal(applies(lim({ weekdays: [0] }), '2026-10-25'), true)
  assert.equal(applies(lim({ weekdays: null, date: FRI }), FRI), true)
  assert.equal(applies(lim({ weekdays: null, date: FRI }), '2026-10-30'), false)
})

// --- schema ---
const errs = (v: object) => {
  const res = limitInputSchema(TODAY).safeParse({ kind: 'personas', days: [1, 2], start: '20:00', end: '22:00', max: 40, ...v })
  return res.success ? {} : esFields(fieldErrors(res.error))
}
const ok = (v: object) => limitInputSchema(TODAY).safeParse({ kind: 'personas', days: [1, 2], start: '20:00', end: '22:00', max: 40, ...v })

test('schema: valid and normalized scope', () => {
  const r = ok({ days: [5, 1, 3] })
  assert.deepEqual(r.success && r.data, { kind: 'personas', weekdays: [1, 3, 5], date: null, start: '20:00', end: '22:00', max: 40, zoneId: null, paxMin: null, paxMax: null })
  const d = ok({ days: undefined, date: '2026-12-24' })
  assert.deepEqual(d.success && [d.data.weekdays, d.data.date], [null, '2026-12-24'])
  assert.equal(ok({ days: undefined, date: TODAY }).success, true)
  assert.equal(ok({ days: undefined, date: '2028-10-18' }).success, true) // 730 days
})

test('schema: invalid scope', () => {
  const msg = 'Elige días de la semana o una fecha, no ambos ni ninguno'
  assert.equal(errs({ days: undefined }).scope, msg) // none
  assert.equal(errs({ days: [] }).scope, msg)
  assert.equal(errs({ date: '2026-12-24' }).scope, msg) // both
  assert.equal(errs({ days: undefined, date: '2026-10-18' }).date, 'La fecha ya pasó')
  assert.equal(errs({ days: undefined, date: '2026-02-30' }).date, 'Elige una fecha válida')
  assert.equal(errs({ days: undefined, date: '2028-10-19' }).date, 'Máximo dos años de anticipación')
  assert.equal(errs({ days: [1, 1] }).days, 'Días repetidos')
  assert.notEqual(errs({ days: [7] })['days.0'], undefined)
  assert.notEqual(errs({ days: [-1] })['days.0'], undefined)
})

test('schema: all errors come out at once', () => {
  const e = errs({ days: undefined, start: '25:00', end: '20:00', max: undefined })
  assert.deepEqual([e.scope, e.start, e.max], ['Elige días de la semana o una fecha, no ambos ni ninguno', 'Usa el formato HH:MM', 'Indica el máximo'])
})

test('schema: time slot', () => {
  assert.equal(errs({ start: '22:00', end: '20:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(errs({ start: '20:00', end: '20:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(errs({ start: '25:00' }).start, 'Usa el formato HH:MM')
  assert.equal(errs({ end: '8pm' }).end, 'Usa el formato HH:MM')
  assert.equal(ok({ start: '00:00', end: '23:59' }).success, true)
})

test('schema: maximum per kind', () => {
  assert.equal(errs({ max: 0 }).max, 'El máximo debe ser mayor que cero')
  assert.equal(errs({ max: -3 }).max, 'El máximo debe ser mayor que cero')
  assert.equal(errs({ max: 2.5 }).max, 'Debe ser un número entero')
  assert.equal(errs({ max: undefined }).max, 'Indica el máximo')
  assert.equal(errs({ max: 5001 }).max, 'Máximo 5000 personas')
  assert.equal(ok({ max: 5000 }).success, true)
  assert.equal(errs({ kind: 'reservas', max: 1001 }).max, 'Máximo 1000 reservas')
  assert.equal(ok({ kind: 'reservas', max: 1000 }).success, true)
  assert.notEqual(errs({ kind: 'mesas' }).kind, undefined)
})

test('texts: days and limit', () => {
  assert.equal(es(describeDays([0, 1, 2, 3, 4, 5, 6])), 'todos los días')
  assert.equal(es(describeDays([5, 4, 3, 2, 1])), 'lunes a viernes')
  assert.equal(es(describeDays([3, 1])), 'lunes, miércoles')
  assert.equal(es(describeDays([0, 6])), 'sábado, domingo') // Monday first
  assert.equal(es(describeLimit(lim())), 'Límite de personas · lunes a viernes · 20:00 - 22:00')
  assert.equal(es(describeLimit(lim({ kind: 'reservas', weekdays: null, date: '2026-12-24' }))), 'Límite de reservas · 24/12/2026 · 20:00 - 22:00')
})

test('texts: creation, change, removal and no change', () => {
  const l = lim()
  assert.equal(es(describeLimitChange(l, null, 40)), 'Límite de personas · lunes a viernes · 20:00 - 22:00: sin límite → 40')
  assert.equal(es(describeLimitChange(l, 40, 50)), 'Límite de personas · lunes a viernes · 20:00 - 22:00: 40 → 50')
  assert.equal(es(describeLimitChange(l, 50, null)), 'Límite de personas · lunes a viernes · 20:00 - 22:00: 50 → sin límite')
  assert.equal(describeLimitChange(l, 40, 40), null)
})
