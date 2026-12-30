import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, isValidDate, minutesOfDay, timeIn, todayIn } from '../src/lib/dates.ts'

test('todayIn and timeIn follow the time zone, not UTC', () => {
  const instant = Date.UTC(2026, 9, 20, 3, 5) // Oct 20 03:05 UTC = Oct 19 22:05 in Bogotá (UTC-5)
  assert.equal(todayIn('America/Bogota', instant), '2026-10-19')
  assert.equal(timeIn('America/Bogota', instant), '22:05')
  assert.equal(todayIn('UTC', instant), '2026-10-20')
  assert.equal(timeIn('UTC', instant), '03:05')
})

test('timeIn uses 00:xx at midnight, not 24:xx', () => {
  assert.equal(timeIn('UTC', Date.UTC(2026, 9, 20, 0, 7)), '00:07')
})

test('isValidDate rejects formats and nonexistent dates', () => {
  assert.ok(isValidDate('2026-10-19'))
  assert.ok(isValidDate('2028-02-29')) // leap year
  assert.ok(!isValidDate('2026-02-30'))
  assert.ok(!isValidDate('2027-02-29'))
  assert.ok(!isValidDate('2026-13-01'))
  assert.ok(!isValidDate('2026-1-5'))
  assert.ok(!isValidDate('mañana'))
  assert.ok(!isValidDate(''))
})

test('addDays crosses month and year', () => {
  assert.equal(addDays('2026-10-31', 1), '2026-11-01')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
  assert.equal(addDays('2026-10-19', 0), '2026-10-19')
})

test('minutesOfDay', () => {
  assert.equal(minutesOfDay('00:00'), 0)
  assert.equal(minutesOfDay('20:30'), 1230)
})
