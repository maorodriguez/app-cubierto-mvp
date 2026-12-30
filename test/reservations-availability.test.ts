import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields, seatedAt } from './helpers.ts'
import type { Msg } from '../src/i18n/core.ts'
import { deleteException, saveException, saveRules, saveSchedule } from '../src/server/availability.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import { saveLimit, deleteLimit } from '../src/server/capacity-limits.ts'
import { cancelReservation, createReservation, errTableBusy, moveBooking, seatReservation, updateReservation } from '../src/server/reservations.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'

type Db = ReturnType<typeof freshDb>
type Day = { mode: 'none' | 'closed' | 'open'; start?: string; end?: string }

const TZ = 'America/Bogota'
// Monday Oct 19, 2026 19:30 in Bogotá (UTC-5)
const NOW = Date.UTC(2026, 9, 20, 0, 30)
const ORDER = [1, 2, 3, 4, 5, 6, 0]
const open = (start: string, end: string): Day => ({ mode: 'open', start, end })
const days = (over: Record<number, Day>) => ORDER.map((weekday) => ({ weekday, ...(over[weekday] ?? { mode: 'none' }) }))
const sched = (db: Db, kind: 'atencion' | 'reservas', over: Record<number, Day>) => {
  const res = saveSchedule(db, { kind, days: days(over) }, 1, NOW)
  assert.ok(res.ok, JSON.stringify(res))
}
const rules = (db: Db, over: Record<string, unknown>) => {
  const res = saveRules(db, { rotationMinutes: 120, anticipationMinutes: 0, maxAdvanceDays: null, ...over }, 1, NOW)
  assert.ok(res.ok, JSON.stringify(res))
}

const input = (over: Record<string, unknown> = {}) => ({
  customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' },
  date: '2026-10-23', // Friday
  time: '20:00',
  pax: 2,
  tableId: '5S',
  origin: 'telefono',
  ...over,
})
const esr = (r: { ok: boolean; error?: Msg; fields?: Record<string, Msg> }) => (r.ok ? r : { ...r, error: es(r.error), fields: esFields(r.fields) })
const create = (db: Db, over: Record<string, unknown> = {}) => createReservation(db, input(over), 1, NOW, TZ)
const count = (db: Db, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
const other = { customer: { name: 'Luis', phone: '3109876543' } }


test('closed day: rejected with its message, tied to the date', () => {
  const db = freshDb()
  sched(db, 'reservas', { 0: { mode: 'closed' } })
  assert.deepEqual(esr(create(db, { date: '2026-10-25' })), { ok: false, error: 'No se aceptan reservas ese día', fields: { date: 'No se aceptan reservas ese día' } })
})

test('outside hours: message with the hours, tied to the time; the limits are valid', () => {
  const db = freshDb()
  sched(db, 'reservas', { 5: open('12:00', '22:00') })
  const bad = create(db, { time: '22:30' })
  assert.deepEqual(esr(bad), { ok: false, error: 'Fuera del horario de reservas (12:00 - 22:00)', fields: { time: 'Fuera del horario de reservas (12:00 - 22:00)' } })
  assert.equal(create(db, { time: '12:00' }).ok, true)
  assert.equal(create(db, { time: '22:00', tableId: '6S', ...other }).ok, true)
})

test('lead time: rejects today within the minimum and accepts today outside the minimum and a future day', () => {
  const db = freshDb()
  rules(db, { anticipationMinutes: 60 })
  const today = { date: '2026-10-19', tableId: '6S' }
  assert.deepEqual(esr(create(db, { ...today, time: '20:00' })), {
    ok: false,
    error: 'La reserva necesita al menos 1 hora de anticipación',
    fields: { time: 'La reserva necesita al menos 1 hora de anticipación' },
  })
  assert.equal(create(db, { ...today, time: '20:30' }).ok, true)
  assert.equal(create(db, { date: '2026-10-20', time: '12:00', tableId: '7S' }).ok, true)
})

test('maximum days: 30 yes, 31 no', () => {
  const db = freshDb()
  rules(db, { maxAdvanceDays: 30 })
  assert.equal(create(db, { date: '2026-11-18' }).ok, true)
  const bad = create(db, { date: '2026-11-19', tableId: '6S' })
  assert.ok(!bad.ok && es(bad.error) === 'No se aceptan reservas con más de 30 días de anticipación' && bad.fields?.date)
})

test('with no schedules or rules defined everything is accepted, as before', () => {
  const db = freshDb()
  assert.equal(create(db, { time: '03:00' }).ok, true)
  assert.equal(create(db, { date: '2030-01-01', time: '23:59', tableId: '6S', ...other }).ok, true)
})

test('opening hours act as booking hours if there are none of its own', () => {
  const db = freshDb()
  sched(db, 'atencion', { 5: open('12:00', '22:00') })
  assert.equal(create(db, { time: '23:00' }).ok, false)
  assert.equal(create(db, { time: '13:00' }).ok, true)
})

test('configurable rotation in the overlap: 90 accepts at 90 minutes and 180 rejects at 150', () => {
  const db = freshDb()
  assert.equal(create(db, { time: '20:00' }).ok, true)
  assert.deepEqual(create(db, { time: '21:30', ...other }), { ok: false, error: errTableBusy('20:00') }) // default 120
  rules(db, { rotationMinutes: 90 })
  assert.equal(create(db, { time: '21:30', ...other }).ok, true)
  rules(db, { rotationMinutes: 180 })
  assert.deepEqual(create(db, { time: '23:59', customer: { name: 'Marta', phone: '3205550000' } }), { ok: false, error: errTableBusy('21:30') })
})

test('a rejection by rules leaves no customer or notification', () => {
  const db = freshDb()
  sched(db, 'reservas', { 5: open('12:00', '22:00') })
  const notifs = count(db, 'notifications')
  create(db, { time: '23:00', customer: { name: 'Nuevo', phone: '3999999999' } })
  assert.equal(count(db, 'customers'), 0)
  assert.equal(count(db, 'bookings'), 0)
  assert.equal(count(db, 'notifications'), notifs)
  assert.equal(listNotifications(db).length, 0)
})

// --- edit and move ---
const edit = (db: Db, id: number, over: Record<string, unknown> = {}) =>
  updateReservation(db, id, { date: '2026-10-23', time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
const made = (db: Db, over: Record<string, unknown> = {}) => {
  const res = create(db, over)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}

test('editing the time outside hours is rejected and the booking does not change', () => {
  const db = freshDb()
  const id = made(db)
  sched(db, 'reservas', { 5: open('12:00', '22:00') })
  const bad = edit(db, id, { time: '23:00' })
  assert.deepEqual(esr(bad), { ok: false, error: 'Fuera del horario de reservas (12:00 - 22:00)', fields: { time: 'Fuera del horario de reservas (12:00 - 22:00)' } })
  assert.equal((db.prepare('SELECT time FROM bookings WHERE id = ?').get(id) as { time: string }).time, '20:00')
  assert.equal(edit(db, id, { time: '21:00' }).ok, true)
})

test('editing to a closed day or beyond the maximum is rejected', () => {
  const db = freshDb()
  const id = made(db)
  sched(db, 'reservas', { 0: { mode: 'closed' } })
  assert.equal(edit(db, id, { date: '2026-10-25' }).ok, false)
  rules(db, { maxAdvanceDays: 10 })
  assert.equal(edit(db, id, { date: '2026-11-20' }).ok, false)
})

test('editing notes, people or table of a booking that no longer meets the rules is not rejected (no retroactive effect)', () => {
  const db = freshDb()
  const id = made(db, { time: '23:00' })
  sched(db, 'reservas', { 5: open('12:00', '22:00') })
  rules(db, { anticipationMinutes: 600, maxAdvanceDays: 1 })
  assert.equal(edit(db, id, { time: '23:00', notes: 'sigue siendo válida' }).ok, true)
  assert.equal(edit(db, id, { time: '23:00', pax: 3 }).ok, true)
  assert.equal(edit(db, id, { time: '23:00', pax: 3, tableId: '6S' }).ok, true)
})

test('seating, moving and walk-ins do not consult the schedules', () => {
  const db = freshDb()
  const id = made(db, { date: '2026-10-19', time: '20:00' })
  sched(db, 'reservas', { 1: { mode: 'closed' } }) // today is Monday: closed for bookings
  rules(db, { anticipationMinutes: 600, maxAdvanceDays: 1 })
  assert.equal(seatReservation(db, { id, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW).ok, true)
  assert.equal(seatWalkIn(db, { tableId: '7S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
})

test('moving uses the configured rotation', () => {
  const db = freshDb()
  const id = made(db, { date: '2026-10-19', time: '20:00' })
  made(db, { date: '2026-10-19', time: '21:30', tableId: '6S', ...other })
  seatReservation(db, { id, userId: 1 }, NOW, TZ)
  assert.deepEqual(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW), { ok: false, error: errTableBusy('21:30') })
  rules(db, { rotationMinutes: 90 })
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW).ok, true)
})

test('editing uses the configured rotation', () => {
  const db = freshDb()
  made(db, { time: '20:00', tableId: '6S' })
  const id = made(db, { time: '23:00', ...other })
  assert.equal(edit(db, id, { time: '21:30', tableId: '6S' }).ok, false)
  rules(db, { rotationMinutes: 90 })
  assert.equal(edit(db, id, { time: '21:30', tableId: '6S' }).ok, true)
})

// --- date exceptions ---
const TODAY = '2026-10-19'
const exception = (db: Db, date: string, over: Record<string, unknown> = {}) => {
  const res = saveException(db, { date, mode: 'closed', ...over }, 1, TODAY, NOW)
  assert.ok(res.ok, JSON.stringify(res))
}

test('creating on a day closed by exception: rejected with the reason and saves nothing', () => {
  const db = freshDb()
  exception(db, '2026-10-23', { reason: 'Fumigación' }) // Friday
  const res = create(db)
  assert.equal(res.ok, false)
  if (!res.ok) assert.deepEqual([es(res.error), esFields(res.fields)], ['No se aceptan reservas ese día (Fumigación)', { date: 'No se aceptan reservas ese día (Fumigación)' }])
  assert.equal(count(db, 'bookings'), 0)
  exception(db, '2026-10-30') // no reason
  const without = create(db, { date: '2026-10-30' })
  assert.equal(!without.ok && es(without.error), 'No se aceptan reservas ese día')
  assert.equal(create(db, { date: '2026-10-24' }).ok, true) // Saturday without exception
})

test('exceptional schedule: respected and takes precedence over the weekly one', () => {
  const db = freshDb()
  sched(db, 'reservas', { 5: open('12:00', '22:00') })
  exception(db, '2026-10-23', { mode: 'open', start: '12:00', end: '16:00' })
  assert.equal(create(db, { time: '12:00' }).ok, true)
  assert.equal(create(db, { time: '16:00', tableId: '6S' }).ok, true)
  const outside = create(db, { time: '20:00', tableId: '7S' })
  assert.equal(!outside.ok && es(outside.error), 'Fuera del horario de reservas (12:00 - 16:00)')
})

test('open a weekly-closed day by exception', () => {
  const db = freshDb()
  sched(db, 'reservas', { 0: { mode: 'closed' } }) // Sundays closed
  exception(db, '2026-10-25', { mode: 'open', start: '12:00', end: '18:00' })
  assert.equal(create(db, { date: '2026-10-25', time: '13:00' }).ok, true)
  const another = create(db, { date: '2026-11-01', time: '13:00' })
  assert.equal(!another.ok && es(another.error), 'No se aceptan reservas ese día')
})

test('editing the date or time to a day closed by exception is rejected; editing only notes is accepted', () => {
  const db = freshDb()
  const id = made(db)
  const otherBooking = made(db, { date: '2026-10-24', time: '20:00', tableId: '6S' })
  exception(db, '2026-10-23', { reason: 'Evento privado' })
  exception(db, '2026-10-24', { mode: 'open', start: '12:00', end: '16:00' })
  const moved = edit(db, id, { date: '2026-10-23' })
  assert.equal(moved.ok, true) // the booking was already on that day: no change of date or time, so it is not checked
  const toAnotherDay = edit(db, otherBooking, { date: '2026-10-23', tableId: '6S' })
  assert.equal(!toAnotherDay.ok && es(toAnotherDay.error), 'No se aceptan reservas ese día (Evento privado)')
  const editedTime = edit(db, otherBooking, { date: '2026-10-24', time: '21:00', tableId: '6S' })
  assert.equal(!editedTime.ok && es(editedTime.error), 'Fuera del horario de reservas (12:00 - 16:00)')
  assert.equal(edit(db, id, { date: '2026-10-23', notes: 'solo notas' }).ok, true)
})

test('lead time and maximum days still apply with an exception', () => {
  const db = freshDb()
  rules(db, { maxAdvanceDays: 10 })
  exception(db, '2026-12-24', { mode: 'open', start: '12:00', end: '16:00' })
  const far = create(db, { date: '2026-12-24', time: '12:00' })
  assert.equal(!far.ok && es(far.error), 'No se aceptan reservas con más de 10 días de anticipación')
})

test('seating, moving and walk-ins do not consult the exceptions; deleting returns to the weekly schedule', () => {
  const db = freshDb()
  const id = made(db, { date: '2026-10-19', time: '20:00' })
  exception(db, '2026-10-19', { reason: 'Cierre' }) // closed today
  assert.equal(seatReservation(db, { id, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW).ok, true)
  assert.equal(seatWalkIn(db, { tableId: '7S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
  exception(db, '2026-10-23', { reason: 'Cierre' })
  assert.equal(create(db).ok, false)
  assert.deepEqual(deleteException(db, '2026-10-23', 1, NOW), { ok: true, changes: 1 })
  assert.equal(create(db).ok, true)
})

// --- capacity limits ---
const limit = (db: Db, over: Record<string, unknown> = {}) => {
  const res = saveLimit(db, { kind: 'personas', days: [5], start: '20:00', end: '22:00', max: 10, ...over }, 1, TODAY, NOW)
  assert.ok(res.ok, JSON.stringify(res))
}
const msg = (res: { ok: boolean; error?: Msg }) => (res.ok ? null : es(res.error))

test('creating over a people limit: exactly at the maximum passes and exceeding it is rejected with the message', () => {
  const db = freshDb()
  limit(db)
  made(db, { time: '20:00', pax: 4, tableId: '11S' })
  made(db, { time: '21:00', pax: 4, tableId: '12S' })
  assert.equal(create(db, { time: '21:30', pax: 2, tableId: '1B' }).ok, true) // 8 + 2 = 10
  const res = create(db, { time: '20:30', pax: 1, tableId: '2B' })
  assert.equal(msg(res), 'Se alcanzó el límite de 10 personas entre 20:00 y 22:00')
  if (!res.ok) assert.deepEqual(esFields(res.fields), { time: 'Se alcanzó el límite de 10 personas entre 20:00 y 22:00' })
  assert.equal(count(db, 'bookings'), 3)
  assert.equal(create(db, { time: '19:59', pax: 6, tableId: '3B' }).ok, true) // outside the time slot
  assert.equal(create(db, { date: '2026-10-24', time: '21:00', pax: 6, tableId: '1B' }).ok, true) // Saturday: no limit
})

test('creating over a bookings limit', () => {
  const db = freshDb()
  limit(db, { kind: 'reservas', max: 2 })
  made(db, { time: '20:00', tableId: '5S' })
  made(db, { time: '22:00', tableId: '6S' })
  assert.equal(msg(create(db, { time: '21:00', tableId: '7S' })), 'Se alcanzó el límite de 2 reservas entre 20:00 y 22:00')
})

test('cancelled ones free up capacity and walk-ins do not count', () => {
  const db = freshDb()
  limit(db)
  const a = made(db, { time: '20:00', pax: 6, tableId: '11S' })
  made(db, { time: '21:00', pax: 4, tableId: '12S' })
  assert.notEqual(msg(create(db, { time: '21:30', pax: 2, tableId: '1B' })), null) // 12 > 10
  assert.equal(cancelReservation(db, { id: a, userId: 1 }, NOW).ok, true)
  assert.equal(create(db, { time: '21:30', pax: 2, tableId: '1B' }).ok, true) // 4 + 2
  assert.equal(seatWalkIn(db, { tableId: '1S', pax: 4, userId: 1 }, NOW, TZ).ok, true) // walk-ins neither count nor are limited
  assert.equal(create(db, { time: '21:45', pax: 4, tableId: '2B' }).ok, true) // 4 + 2 + 4 = 10
})

test('editing the time to a full time slot is rejected and the booking does not change', () => {
  const db = freshDb()
  limit(db)
  made(db, { time: '21:00', pax: 6, tableId: '11S' })
  made(db, { time: '21:00', pax: 3, tableId: '12S' }) // 9 in the time slot
  const id = made(db, { time: '18:00', pax: 4, tableId: '1B' })
  const res = edit(db, id, { time: '20:30', pax: 4, tableId: '1B' })
  assert.equal(msg(res), 'Se alcanzó el límite de 10 personas entre 20:00 y 22:00')
  assert.equal((db.prepare('SELECT time FROM bookings WHERE id = ?').get(id) as { time: string }).time, '18:00')
})

test('raising the people respects the limit without counting the booking against itself', () => {
  const db = freshDb()
  limit(db, { max: 9 })
  made(db, { time: '20:00', pax: 4, tableId: '11S' })
  const id = made(db, { time: '21:00', pax: 3, tableId: '12S' })
  assert.equal(edit(db, id, { time: '21:00', pax: 5, tableId: '12S' }).ok, true) // 4 + 5 = 9
  const res = edit(db, id, { time: '21:00', pax: 6, tableId: '12S' }) // 4 + 6 = 10 > 9
  assert.equal(msg(res), 'Se alcanzó el límite de 9 personas entre 20:00 y 22:00')
  if (!res.ok) assert.deepEqual(esFields(res.fields), { pax: 'Se alcanzó el límite de 9 personas entre 20:00 y 22:00' }) // only the people changed
})

test('editing only notes, table or origin in a time slot that has already passed is accepted', () => {
  const db = freshDb()
  const id = made(db, { time: '21:00', pax: 6, tableId: '11S' })
  made(db, { time: '21:00', pax: 4, tableId: '12S' })
  limit(db, { max: 5 }) // the limit arrives later: there are already 10 people
  assert.equal(edit(db, id, { time: '21:00', pax: 6, tableId: '11S', notes: 'sigue válida' }).ok, true)
  assert.equal(edit(db, id, { time: '21:00', pax: 6, tableId: '1B' }).ok, true)
  assert.equal(edit(db, id, { time: '21:00', pax: 6, tableId: '1B', origin: 'web' }).ok, true)
})

test('seating, moving and cancelling do not consult the limits; deleting the limit accepts again', () => {
  const db = freshDb()
  limit(db, { days: [1], start: '19:00', end: '21:00', max: 6 }) // Monday
  const id = made(db, { date: '2026-10-19', time: '20:00', pax: 2, tableId: '5S' })
  const otherBooking = made(db, { date: '2026-10-19', time: '20:30', pax: 2, tableId: '7S' })
  assert.equal(seatReservation(db, { id, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '6S', userId: 1 }, NOW).ok, true)
  assert.equal(cancelReservation(db, { id: otherBooking, userId: 1 }, NOW).ok, true)
  limit(db) // Friday, 10 people
  made(db, { time: '21:00', pax: 6, tableId: '11S' })
  made(db, { time: '21:00', pax: 4, tableId: '12S' })
  assert.notEqual(msg(create(db, { time: '21:30', pax: 1, tableId: '1B' })), null)
  const limits = db.prepare('SELECT id FROM capacity_limits WHERE weekdays = ?').get('5') as { id: number }
  assert.deepEqual(deleteLimit(db, limits.id, 1, NOW), { ok: true, changes: 1 })
  assert.equal(create(db, { time: '21:30', pax: 1, tableId: '1B' }).ok, true)
})

test('limits and schedule exceptions coexist', () => {
  const db = freshDb()
  limit(db, { days: undefined, date: '2026-10-23', max: 4 })
  exception(db, '2026-10-24', { reason: 'Cierre' })
  assert.equal(msg(create(db, { time: '21:00', pax: 6, tableId: '11S' })), 'Se alcanzó el límite de 4 personas entre 20:00 y 22:00')
  assert.equal(msg(create(db, { date: '2026-10-24', time: '21:00' })), 'No se aceptan reservas ese día (Cierre)')
  assert.equal(create(db, { time: '21:00', pax: 4 }).ok, true)
})
