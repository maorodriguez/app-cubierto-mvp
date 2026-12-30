import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb, es, esFields, seatedAt } from './helpers.ts'
import { tr, type Msg } from '../src/i18n/core.ts'
import { zoneHoursInputSchema, zoneRejection } from '../src/lib/zone-hours.ts'
import { fieldErrors } from '../src/lib/reservations.ts'
import { getRules, saveException, saveSchedule } from '../src/server/availability.ts'
import { deleteZoneHours, listZoneHours, saveZoneHours } from '../src/server/zone-hours.ts'
import { createReservation, moveBooking, seatReservation, updateReservation } from '../src/server/reservations.ts'
import { listConfigLog } from '../src/server/tracking.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 20, 0, 30) // Monday Oct 19, 2026 19:30 in Bogotá
const WED = '2026-10-21'
const FRI = '2026-10-23'
const SAT = '2026-10-24'
const MAIN = 1
const SECOND = 2
const TERRACE = 3

const save = (db: Db, over: Record<string, unknown> = {}) => saveZoneHours(db, { zoneId: TERRACE, days: [6, 0], start: '12:00', end: '16:00', ...over }, 1, NOW)
const saved = (db: Db, over: Record<string, unknown> = {}) => {
  const res = save(db, over)
  assert.ok(res.ok, JSON.stringify(res))
}
const create = (db: Db, over: Record<string, unknown> = {}) =>
  createReservation(db, { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: SAT, time: '14:00', pax: 2, tableId: '1J', origin: 'telefono', ...over }, 1, NOW, TZ)
const made = (db: Db, over: Record<string, unknown> = {}) => {
  const res = create(db, over)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}
const edit = (db: Db, id: number, over: Record<string, unknown> = {}) =>
  updateReservation(db, id, { date: SAT, time: '14:00', pax: 2, tableId: '1J', origin: 'telefono', ...over }, 1, NOW, TZ)
const msg = (res: { ok: boolean; error?: Msg }) => (res.ok ? null : es(res.error))
const field = (res: { ok: boolean; fields?: Record<string, Msg> }) => (res.ok ? [] : Object.keys(res.fields ?? {}))
const NOT_ON_TERRACE = 'La zona Terraza solo acepta reservas de 12:00 a 16:00'

// --- migration ---


test('migration 015 creates the table over an existing database and refuses an empty or reversed interval', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort().filter((f) => f < '015')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec(readFileSync('migrations/015_zone_hours.sql', 'utf8'))
  const ins = (start: string, end: string) => db.exec(`INSERT INTO zone_schedules (zone_id, weekdays, start, end, updated_at, updated_by) VALUES (3, '6,0', '${start}', '${end}', 1, 1)`)
  ins('12:00', '16:00')
  assert.throws(() => ins('12:00', '16:00')) // unique
  assert.throws(() => ins('16:00', '12:00'))
  assert.throws(() => db.exec("INSERT INTO zone_schedules (zone_id, weekdays, start, end, updated_at, updated_by) VALUES (99, '6', '10:00', '11:00', 1, 1)")) // zone must exist
})

// --- schema and saving ---

test('schema: valid interval is normalized and errors come per field', () => {
  const ok = zoneHoursInputSchema.safeParse({ zoneId: 3, days: [0, 6], start: '12:00', end: '16:00' })
  assert.deepEqual(ok.success && ok.data, { zoneId: 3, weekdays: [0, 6], start: '12:00', end: '16:00' })
  const errs = (o: Record<string, unknown>) => {
    const r = zoneHoursInputSchema.safeParse({ zoneId: 3, days: [6], start: '12:00', end: '16:00', ...o })
    return r.success ? {} : esFields(fieldErrors(r.error))
  }
  assert.equal(errs({ start: '16:00', end: '12:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(errs({ start: '25:00' }).start, 'Usa el formato HH:MM')
  assert.equal(errs({ days: [] }).days, 'Elige al menos un día')
  assert.equal(errs({ days: [6, 6] }).days, 'Días repetidos')
  assert.equal(errs({ zoneId: undefined }).zone, 'Elige una zona válida')
})

test('save: stores the interval, lists it by zone and records the creation; the same interval again changes nothing', () => {
  const db = freshDb()
  assert.deepEqual(save(db), { ok: true, changes: 1 })
  assert.deepEqual(save(db), { ok: true, changes: 0 })
  assert.deepEqual(save(db, { days: [0, 6] }), { ok: true, changes: 0 }) // days are normalized
  assert.deepEqual(listZoneHours(db).map((r) => [r.zoneName, r.weekdays, r.start, r.end]), [['Terraza', [0, 6], '12:00', '16:00']])
  assert.deepEqual(listConfigLog(db).map((e) => [e.kind, es(e.message)]), [['horario', 'Horario de zona · Terraza · sábado, domingo: sin horario → 12:00 - 16:00']])
})

test('save: several intervals for the same zone and day are kept, in zone and time order', () => {
  const db = freshDb()
  saved(db, { zoneId: TERRACE, days: [5], start: '19:00', end: '22:00' })
  saved(db, { zoneId: SECOND, days: [5], start: '12:00', end: '15:00' })
  saved(db, { zoneId: SECOND, days: [5], start: '19:00', end: '22:00' })
  assert.deepEqual(listZoneHours(db).map((r) => [r.zoneName, r.start]), [['Segundo Piso', '12:00'], ['Segundo Piso', '19:00'], ['Terraza', '19:00']])
})

test('save: a zone that does not exist and an invalid interval are rejected per field and store nothing', () => {
  const db = freshDb()
  const noZone = save(db, { zoneId: 99 })
  assert.deepEqual(noZone.ok ? {} : esFields(noZone.fields), { zone: 'La zona no existe' })
  const bad = save(db, { start: '17:00', end: '16:00', days: [] })
  assert.deepEqual(bad.ok ? {} : Object.keys(bad.fields ?? {}).sort(), ['days', 'start'])
  assert.equal(listZoneHours(db).length, 0)
  assert.equal(listConfigLog(db).length, 0)
})

test('delete: removes the interval, records it and a missing one is an error without a record', () => {
  const db = freshDb()
  saved(db)
  const id = listZoneHours(db)[0].id
  assert.deepEqual(deleteZoneHours(db, id, 1, NOW), { ok: true, changes: 1 })
  assert.equal(listZoneHours(db).length, 0)
  assert.equal(es(listConfigLog(db)[0].message), 'Horario de zona · Terraza · sábado, domingo: 12:00 - 16:00 → sin horario')
  assert.equal(deleteZoneHours(db, id, 1, NOW).ok, false)
  assert.equal(listConfigLog(db).length, 2) // creation and removal only
})

// --- rules ---

test('zoneRejection: inside, boundaries, outside, other zone and other day', () => {
  const db = freshDb()
  saved(db)
  const rules = getRules(db, '2026-10-19')
  const rej = (date: string, time: string, zoneId: number | null) => {
    const r = zoneRejection(rules, { date, time, zoneId })
    return r && es(r.error)
  }
  assert.equal(rej(SAT, '12:00', TERRACE), null)
  assert.equal(rej(SAT, '14:00', TERRACE), null)
  assert.equal(rej(SAT, '16:00', TERRACE), null)
  assert.equal(rej(SAT, '20:00', TERRACE), NOT_ON_TERRACE)
  assert.equal(rej(SAT, '11:59', TERRACE), NOT_ON_TERRACE)
  assert.equal(rej(SAT, '20:00', MAIN), null)
  assert.equal(rej(WED, '20:00', TERRACE), null) // no interval on Wednesdays
  assert.equal(rej(SAT, '20:00', null), null)
})

test('zoneRejection: several intervals name both and accept either', () => {
  const db = freshDb()
  saved(db, { zoneId: SECOND, days: [5], start: '12:00', end: '15:00' })
  saved(db, { zoneId: SECOND, days: [5], start: '19:00', end: '22:00' })
  const rules = getRules(db, '2026-10-19')
  assert.equal(es(zoneRejection(rules, { date: FRI, time: '17:00', zoneId: SECOND })!.error), 'La zona Segundo Piso solo acepta reservas de 12:00 a 15:00, de 19:00 a 22:00')
  assert.equal(zoneRejection(rules, { date: FRI, time: '13:00', zoneId: SECOND }), null)
  assert.equal(zoneRejection(rules, { date: FRI, time: '20:00', zoneId: SECOND }), null)
})

// --- bookings ---

test('creating: outside the zone hours is rejected on the time field; the other zone and the other day pass', () => {
  const db = freshDb()
  saved(db)
  const res = create(db, { time: '20:00' })
  assert.equal(msg(res), NOT_ON_TERRACE)
  assert.deepEqual(field(res), ['time'])
  for (const time of ['12:00', '14:00', '16:00']) assert.equal(create(db, { time, tableId: time === '12:00' ? '1J' : time === '14:00' ? '2J' : '3J' }).ok, true)
  assert.equal(create(db, { time: '20:00', tableId: '5S' }).ok, true) // Main room
  assert.equal(create(db, { date: WED, time: '20:00', tableId: '4J' }).ok, true) // Wednesday has no Terrace interval
})

test('creating: the restaurant booking hours still apply first', () => {
  const db = freshDb()
  const days = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, mode: 'open', start: '13:00', end: '15:00' }))
  assert.ok(saveSchedule(db, { kind: 'reservas', days }, 1, NOW).ok)
  saved(db)
  assert.equal(msg(create(db, { time: '12:30' })), 'Fuera del horario de reservas (13:00 - 15:00)') // inside the zone interval, outside the restaurant's
  assert.equal(msg(create(db, { time: '15:30' })), 'Fuera del horario de reservas (13:00 - 15:00)')
  assert.equal(create(db, { time: '14:00' }).ok, true)
})

test('creating: a date exception replaces the zone hours', () => {
  const db = freshDb()
  saved(db)
  assert.ok(saveException(db, { date: SAT, mode: 'open', start: '18:00', end: '23:00', reason: 'Evento' }, 1, '2026-10-19', NOW).ok)
  assert.equal(create(db, { time: '20:00' }).ok, true)
})

test('editing: the time and the move to another zone are checked; notes, people and a table of the same zone are not', () => {
  const db = freshDb()
  const id = made(db, { time: '14:00', tableId: '1J' })
  const main = made(db, { time: '20:00', tableId: '5S' })
  saved(db)
  assert.equal(msg(edit(db, id, { time: '20:00' })), NOT_ON_TERRACE)
  assert.equal(msg(edit(db, main, { time: '20:00', tableId: '2J' })), NOT_ON_TERRACE) // to the Terrace at 20:00
  assert.equal(edit(db, main, { time: '20:00', tableId: '6S' }).ok, true) // same zone
  assert.equal(edit(db, id, { time: '14:00', notes: 'sigue', pax: 1 }).ok, true)
  assert.equal(edit(db, id, { time: '14:00', tableId: '2J' }).ok, true) // same zone
  assert.equal(edit(db, main, { time: '15:00', tableId: '3J' }).ok, true) // to the Terrace inside its hours
})

test('editing: a booking already outside the hours keeps working while time and zone do not change', () => {
  const db = freshDb()
  const id = made(db, { time: '20:00' })
  saved(db) // arrives later
  assert.equal(edit(db, id, { time: '20:00', notes: 'sin cambios de hora' }).ok, true)
})

test('no retroactive effect and no effect on seating, moving or walk-ins', () => {
  const db = freshDb()
  const TODAY = '2026-10-19' // Monday
  const id = made(db, { date: TODAY, time: '20:00', tableId: '1J' })
  saved(db, { days: [1], start: '12:00', end: '16:00' }) // Monday lunch only; the booking at 20:00 stays
  assert.equal(db.prepare('SELECT time FROM bookings WHERE id = ?').get(id)!.time, '20:00')
  assert.equal(seatReservation(db, { id, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '2J', userId: 1 }, NOW).ok, true)
  assert.equal(moveBooking(db, { id, seatedAt: seatedAt(db, id), tableId: '5S', userId: 1 }, NOW).ok, true) // to another zone too
  assert.equal(msg(create(db, { date: TODAY, time: '20:00', tableId: '3J' })), 'La zona Terraza solo acepta reservas de 12:00 a 16:00')
  assert.equal(deleteZoneHours(db, listZoneHours(db)[0].id, 1, NOW).ok, true)
  assert.equal(create(db, { date: TODAY, time: '20:30', tableId: '3J' }).ok, true) // with the interval deleted the zone is free again
})

test('schema: a non-numeric zone is reported on the zone field', () => {
  const r = zoneHoursInputSchema.safeParse({ zoneId: '3', days: [6], start: '12:00', end: '16:00' })
  assert.equal(r.success ? '' : esFields(fieldErrors(r.error)).zone, 'Elige una zona válida')
})

test('editing: changing only the date to one with zone hours is checked', () => {
  const db = freshDb()
  saved(db) // Terrace Saturday and Sunday 12:00-16:00
  const id = made(db, { date: WED, time: '20:00', tableId: '1J' }) // Wednesday: no Terrace interval
  assert.equal(msg(edit(db, id, { date: SAT, time: '20:00' })), NOT_ON_TERRACE)
  assert.equal(edit(db, id, { date: FRI, time: '20:00' }).ok, true) // Friday: no interval either
})

test('tracking text: a single day, all seven days and Monday to Friday, in both languages', () => {
  const db = freshDb()
  saved(db, { zoneId: SECOND, days: [1], start: '10:00', end: '11:00' })
  saved(db, { zoneId: SECOND, days: [0, 1, 2, 3, 4, 5, 6], start: '12:00', end: '13:00' })
  saved(db, { zoneId: SECOND, days: [1, 2, 3, 4, 5], start: '14:00', end: '15:00' })
  const messages = listConfigLog(db).map((e) => e.message)
  const render = (locale: 'es' | 'en') => messages.map((m) => tr(locale, m!)).sort()
  assert.deepEqual(render('es'), [
    'Horario de zona · Segundo Piso · lunes a viernes: sin horario → 14:00 - 15:00',
    'Horario de zona · Segundo Piso · lunes: sin horario → 10:00 - 11:00',
    'Horario de zona · Segundo Piso · todos los días: sin horario → 12:00 - 13:00',
  ])
  assert.deepEqual(render('en'), [
    'Zone hours · Segundo Piso · Monday to Friday: no hours → 14:00 - 15:00',
    'Zone hours · Segundo Piso · Monday: no hours → 10:00 - 11:00',
    'Zone hours · Segundo Piso · every day: no hours → 12:00 - 13:00',
  ])
})

test('schema: a missing zone is reported on the zone field', () => {
  const r = zoneHoursInputSchema.safeParse({ days: [6], start: '12:00', end: '16:00' })
  assert.equal(r.success ? '' : esFields(fieldErrors(r.error)).zone, 'Elige una zona válida')
})
