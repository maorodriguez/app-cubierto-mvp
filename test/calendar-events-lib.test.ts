import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calendarEventSchema, monthWeeks, shiftMonth } from '../src/lib/calendar-events.ts'
import { addDays, todayIn } from '../src/lib/dates.ts'
import { fieldErrors } from '../src/lib/reservations.ts'
import { esFields } from './helpers.ts'

const TODAY = '2026-10-19'
const base = { name: 'Cena', date: TODAY, start: '19:00', end: '21:00', capacity: '', price: '', description: '', active: true }
const check = (patch: object, today = TODAY, kept?: string) => {
  const r = calendarEventSchema(today, kept).safeParse({ ...base, ...patch })
  return r.success ? null : esFields(fieldErrors(r.error))
}
const ok = (patch: object, today?: string, kept?: string) => assert.equal(check(patch, today, kept), null, JSON.stringify(patch))
const bad = (field: string, message: RegExp, patch: object, today?: string, kept?: string) => assert.match(check(patch, today, kept)?.[field] ?? '', message, JSON.stringify(patch))

test('each limit on both sides', () => {
  ok({ name: 'n'.repeat(100) })
  bad('name', /Máximo 100/, { name: 'n'.repeat(101) })
  bad('name', /Escribe el nombre/, { name: '   ' })
  bad('name', /Escribe el nombre/, { name: '\u0301' }) // nothing left of its identity
  for (const blank of ['\u200b', '\u200d \u2060', '\u00ad', '\u3164', '\u2800', '\ufeff\u200b\u0301', '\ufff9', '\ufffa \ufffb']) bad('name', /Escribe el nombre/, { name: blank })
  ok({ name: 'Día 👨‍👩‍👧' }) // a joiner inside a visible name
  ok({ price: 'p'.repeat(60) })
  bad('price', /Máximo 60/, { price: 'p'.repeat(61) })
  ok({ description: 'd'.repeat(1000) })
  bad('description', /Máximo 1000/, { description: 'd'.repeat(1001) })
  for (const capacity of ['', '1', '5000', ' 40 ']) ok({ capacity })
  for (const capacity of ['0', '5001', '-3']) bad('capacity', /Entre 1 y 5000/, { capacity })
  for (const capacity of ['2.5', 'diez', '1e3']) bad('capacity', /entero/, { capacity })
})

// Marks of two classes in blocks: normalizing them takes time that grows with the square of the length (seconds at 80,000).
const ACCENTS = 'a' + '\u0301'.repeat(80_000) + '\u0316'.repeat(80_000)
for (const [field, message] of [['name', 'Máximo 100 caracteres'], ['price', 'Máximo 60 caracteres'], ['description', 'Máximo 1000 caracteres'], ['date', 'Elige una fecha válida'], ['start', 'Usa el formato HH:MM'], ['end', 'Usa el formato HH:MM'], ['capacity', 'Debe ser un número entero']]) {
  test(`a very long text of accents as the ${field} is refused at once, with that message only`, () => {
    const start = performance.now()
    const errors = check({ [field]: ACCENTS })
    const ms = performance.now() - start
    assert.deepEqual(errors, { [field]: message })
    assert.ok(ms < 2000, `${Math.round(ms)} ms`)
  })
}

test('hours: required, HH:MM and start before end', () => {
  bad('start', /anterior/, { start: '19:00', end: '19:00' })
  bad('start', /anterior/, { start: '21:00', end: '19:00' })
  bad('start', /HH:MM/, { start: '' })
  bad('end', /HH:MM/, { end: '24:00' })
})

test('every field gets its message at once, the hours order included', () => {
  assert.deepEqual(Object.keys(check({ name: '', start: '21:00', end: '19:00', capacity: '0' })!).sort(), ['capacity', 'name', 'start'])
})

test('dates: real, not past, up to day 730; the kept date skips both checks', () => {
  bad('date', /Elige una fecha$/, { date: '' })
  bad('date', /válida/, { date: '2027-02-29' })
  bad('date', /ya pasó/, { date: '2026-10-18' })
  ok({ date: TODAY, start: '00:00', end: '00:01' }) // today, whatever the time
  ok({ date: addDays(TODAY, 730) })
  bad('date', /dos años/, { date: addDays(TODAY, 731) })
  ok({ date: '2020-01-01' }, TODAY, '2020-01-01')
  bad('date', /ya pasó/, { date: '2020-01-02' }, TODAY, '2020-01-01')
})

test('"today" is the restaurant\'s, also when UTC is already the next day', () => {
  const today = todayIn('America/Bogota', Date.parse('2026-10-20T02:00:00Z'))
  assert.equal(today, TODAY)
  ok({ date: TODAY }, today)
})

test('price and description are trimmed and otherwise kept; blanks are null', () => {
  const data = calendarEventSchema(TODAY).parse({ ...base, price: '  $5.000  o  Preventa ', description: '  línea 1\n<b>línea 2</b> ', capacity: ' ' })
  assert.equal(data.price, '$5.000  o  Preventa')
  assert.equal(data.description, 'línea 1\n<b>línea 2</b>')
  assert.equal(data.capacity, null)
  assert.equal(calendarEventSchema(TODAY).parse({ ...base, price: '   ', description: '   ' }).price, null)
})

test('the month grid: Monday first, year changes and leap days', () => {
  assert.equal(shiftMonth('2026-12-31', 1), '2027-01-01')
  assert.equal(shiftMonth('2027-01-15', -1), '2026-12-01')
  assert.equal(shiftMonth('2028-03-31', -1), '2028-02-01')
  const feb = monthWeeks('2028-02-10')
  assert.deepEqual(feb[0], [null, '2028-02-01', '2028-02-02', '2028-02-03', '2028-02-04', '2028-02-05', '2028-02-06'])
  assert.equal(feb.flat().filter(Boolean).length, 29)
  assert.ok(feb.every((week) => week.length === 7))
})

test('December 9999 has an end: 31 days, though the day after has no four-digit year', () => {
  for (const date of ['9999-12-01', '9999-12-31']) {
    const days = monthWeeks(date).flat().filter(Boolean)
    assert.deepEqual([days.length, days[0], days.at(-1)], [31, '9999-12-01', '9999-12-31'])
  }
})

test('a name with control characters is rejected', () => {
  for (const name of ['Ce\u0000na', 'Ce\tna', 'Ce\nna', 'Cena\u007f', 'Ce\u0085na']) bad('name', /Valor no válido/, { name })
})
