import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { saveException, saveRules, saveSchedule } from '../src/server/availability.ts'
import { listReservations } from '../src/server/reservations.ts'

type Day = { mode: 'none' | 'closed' | 'open'; start?: string; end?: string }
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TODAY = '2026-10-19'
const ORDER = [1, 2, 3, 4, 5, 6, 0]
const days = (over: Record<number, Day>) => ORDER.map((weekday) => ({ weekday, ...(over[weekday] ?? { mode: 'none' }) }))
const sched = (db: ReturnType<typeof freshDb>, kind: 'atencion' | 'reservas', over: Record<number, Day>) => assert.ok(saveSchedule(db, { kind, days: days(over) }, 1, NOW).ok)

test('no configuration: default rotation, no schedule and the time zone', () => {
  const day = listReservations(freshDb(), TODAY, NOW, TZ)
  assert.deepEqual([day.rotationMinutes, day.window, day.timezone], [120, null, TZ])
})

test('configured rotation', () => {
  const db = freshDb()
  assert.ok(saveRules(db, { rotationMinutes: 90, anticipationMinutes: 0, maxAdvanceDays: null }, 1, NOW).ok)
  assert.equal(listReservations(db, TODAY, NOW, TZ).rotationMinutes, 90)
})

test('window: the weekday\'s booking window, otherwise the opening hours', () => {
  const db = freshDb()
  sched(db, 'atencion', { 1: { mode: 'open', start: '11:00', end: '23:00' }, 2: { mode: 'open', start: '11:00', end: '23:00' } })
  sched(db, 'reservas', { 1: { mode: 'open', start: '12:00', end: '22:00' } })
  assert.deepEqual(listReservations(db, '2026-10-19', NOW, TZ).window, { start: '12:00', end: '22:00' }) // Monday: bookings
  assert.deepEqual(listReservations(db, '2026-10-20', NOW, TZ).window, { start: '11:00', end: '23:00' }) // Tuesday: opening hours
  assert.equal(listReservations(db, '2026-10-21', NOW, TZ).window, null) // Wednesday undefined
})

test('window with an exception: open with another schedule, closed and for a future date', () => {
  const db = freshDb()
  sched(db, 'reservas', { 1: { mode: 'open', start: '12:00', end: '22:00' }, 5: { mode: 'open', start: '12:00', end: '22:00' } })
  assert.ok(saveException(db, { date: '2026-10-26', mode: 'open', start: '13:00', end: '16:00' }, 1, TODAY, NOW).ok) // Monday
  assert.ok(saveException(db, { date: '2026-10-23', mode: 'closed', reason: 'Cierre' }, 1, TODAY, NOW).ok) // Friday
  assert.deepEqual(listReservations(db, '2026-10-26', NOW, TZ).window, { start: '13:00', end: '16:00' })
  assert.equal(listReservations(db, '2026-10-23', NOW, TZ).window, null) // closed: no window
  assert.deepEqual(listReservations(db, '2026-10-19', NOW, TZ).window, { start: '12:00', end: '22:00' }) // no exception
})

test('a past date uses its weekly schedule and an invalid one falls back to today', () => {
  const db = freshDb()
  sched(db, 'reservas', { 0: { mode: 'open', start: '12:00', end: '18:00' }, 1: { mode: 'open', start: '12:00', end: '22:00' } })
  assert.deepEqual(listReservations(db, '2026-10-18', NOW, TZ).window, { start: '12:00', end: '18:00' }) // past Sunday
  const bad = listReservations(db, '2026-02-30', NOW, TZ)
  assert.deepEqual([bad.date, bad.window], [TODAY, { start: '12:00', end: '22:00' }])
})
