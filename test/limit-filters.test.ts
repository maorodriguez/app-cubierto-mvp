import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb, es, esFields } from './helpers.ts'
import type { Msg } from '../src/i18n/core.ts'
import { checkLimits, describeLimit, limitInputSchema, matches, type CapacityLimit } from '../src/lib/capacity-limits.ts'
import { fieldErrors } from '../src/lib/reservations.ts'
import { deleteLimit, listLimits, saveLimit } from '../src/server/capacity-limits.ts'
import { createReservation, updateReservation } from '../src/server/reservations.ts'
import { listConfigLog } from '../src/server/tracking.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const TODAY = '2026-10-19'
const FRI = '2026-10-23'
const NOW = Date.UTC(2026, 9, 20, 0, 30) // Monday Oct 19, 2026 19:30 in Bogotá
const TERRACE = 3 // zones: 1 Salón Principal, 2 Segundo Piso, 3 Terraza

const save = (db: Db, over: Record<string, unknown> = {}) => saveLimit(db, { kind: 'personas', days: [5], start: '20:00', end: '22:00', max: 10, ...over }, 1, TODAY, NOW)
const saved = (db: Db, over: Record<string, unknown> = {}) => {
  const res = save(db, over)
  assert.ok(res.ok, JSON.stringify(res))
}
const create = (db: Db, over: Record<string, unknown> = {}) =>
  createReservation(db, { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: FRI, time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
const made = (db: Db, over: Record<string, unknown> = {}) => {
  const res = create(db, over)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}
const edit = (db: Db, id: number, over: Record<string, unknown> = {}) =>
  updateReservation(db, id, { date: FRI, time: '20:00', pax: 2, tableId: '5S', origin: 'telefono', ...over }, 1, NOW, TZ)
const msg = (res: { ok: boolean; error?: Msg }) => (res.ok ? null : es(res.error))

// --- migration ---

test('migration 014 keeps the existing limits unrestricted and the same limit still updates its maximum', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const files = readdirSync('migrations').sort()
  for (const f of files.filter((f) => f < '014')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO capacity_limits (kind, weekdays, start, end, max, updated_at, updated_by) VALUES ('personas', '5', '20:00', '22:00', 40, 1, 1)")
  db.exec(readFileSync('migrations/014_limit_filters.sql', 'utf8'))
  assert.deepEqual({ ...db.prepare('SELECT zone_id, pax_min, pax_max FROM capacity_limits').get() }, { zone_id: null, pax_min: null, pax_max: null })
  assert.throws(() => db.exec("INSERT INTO capacity_limits (kind, weekdays, start, end, max, updated_at, updated_by) VALUES ('personas', '5', '20:00', '22:00', 5, 1, 1)")) // same unrestricted limit: unique
  db.exec("INSERT INTO capacity_limits (kind, weekdays, start, end, max, pax_min, updated_at, updated_by) VALUES ('personas', '5', '20:00', '22:00', 5, 6, 1, 1)") // differs by restriction: coexists
  assert.throws(() => db.exec("INSERT INTO capacity_limits (kind, weekdays, start, end, max, pax_min, pax_max, updated_at, updated_by) VALUES ('personas', '5', '20:00', '22:00', 5, 8, 4, 1, 1)")) // min above max
})

// --- pure rules ---

const lim = (o: Partial<CapacityLimit> = {}): CapacityLimit => ({ id: 1, kind: 'personas', weekdays: [5], date: null, start: '20:00', end: '22:00', max: 10, ...o })

test('matches: no restriction matches everything; zone and range are inclusive', () => {
  assert.equal(matches({}, { pax: 3, zoneId: 1 }), true)
  assert.equal(matches({ zoneId: 3 }, { pax: 3, zoneId: 3 }), true)
  assert.equal(matches({ zoneId: 3 }, { pax: 3, zoneId: 1 }), false)
  assert.equal(matches({ paxMin: 6, paxMax: 12 }, { pax: 6 }), true)
  assert.equal(matches({ paxMin: 6, paxMax: 12 }, { pax: 12 }), true)
  assert.equal(matches({ paxMin: 6, paxMax: 12 }, { pax: 5 }), false)
  assert.equal(matches({ paxMin: 6, paxMax: 12 }, { pax: 13 }), false)
  assert.equal(matches({ paxMin: 6 }, { pax: 40 }), true) // only a minimum
  assert.equal(matches({ paxMax: 2 }, { pax: 3 }), false) // only a maximum
})

test('checkLimits: a restricted limit neither counts nor rejects the bookings that do not match', () => {
  const limits = [lim({ kind: 'reservas', max: 3, paxMin: 6, paxMax: 12 })]
  const three = [{ time: '20:00', pax: 8 }, { time: '21:00', pax: 6 }, { time: '21:30', pax: 12 }]
  const err = (pax: number, existing = three) => {
    const r = checkLimits(limits, { date: FRI, time: '21:00', pax }, existing)
    return r && es(r.error)
  }
  assert.equal(err(8), 'Se alcanzó el límite de 3 reservas de 6 a 12 personas entre 20:00 y 22:00')
  assert.equal(err(4), null) // does not match the range
  assert.equal(err(8, [...three.slice(0, 2), { time: '21:00', pax: 4 }, { time: '21:00', pax: 2 }]), null) // those of 4 and 2 do not count
})

test('checkLimits: zone limit counts only its zone and names it', () => {
  const limits = [lim({ max: 30, zoneId: TERRACE, zoneName: 'Terraza' })]
  const booked = [{ time: '21:00', pax: 28, zoneId: TERRACE }, { time: '21:00', pax: 20, zoneId: 1 }]
  const r = checkLimits(limits, { date: FRI, time: '20:30', pax: 4, zoneId: TERRACE }, booked)
  assert.equal(es(r!.error), 'Se alcanzó el límite de 30 personas en Terraza entre 20:00 y 22:00')
  assert.equal(checkLimits(limits, { date: FRI, time: '20:30', pax: 4, zoneId: 1 }, booked), null)
})

test('texts: only a minimum, only a maximum, range with zone', () => {
  const d = (o: Partial<CapacityLimit>) => es(describeLimit(lim(o)))
  assert.equal(d({ paxMin: 6 }), 'Límite de personas de 6 o más personas · viernes · 20:00 - 22:00')
  assert.equal(d({ paxMax: 2 }), 'Límite de personas de hasta 2 personas · viernes · 20:00 - 22:00')
  assert.equal(d({ paxMin: 6, paxMax: 12, zoneId: TERRACE, zoneName: 'Terraza' }), 'Límite de personas de 6 a 12 personas en Terraza · viernes · 20:00 - 22:00')
  assert.equal(d({}), 'Límite de personas · viernes · 20:00 - 22:00')
})

test('schema: restriction validation per field', () => {
  const errs = (o: Record<string, unknown>) => {
    const r = limitInputSchema(TODAY).safeParse({ kind: 'personas', days: [5], start: '20:00', end: '22:00', max: 10, ...o })
    return r.success ? {} : esFields(fieldErrors(r.error))
  }
  assert.deepEqual(errs({ zoneId: 3, paxMin: 6, paxMax: 12 }), {})
  assert.deepEqual(errs({ zoneId: null, paxMin: null, paxMax: null }), {})
  assert.equal(errs({ paxMin: 0 }).paxMin, 'Entre 1 y 500 personas')
  assert.equal(errs({ paxMax: 501 }).paxMax, 'Entre 1 y 500 personas')
  assert.equal(errs({ paxMin: 2.5 }).paxMin, 'Debe ser un número entero')
  assert.equal(errs({ paxMin: 8, paxMax: 4 }).paxMin, 'El mínimo no puede superar al máximo')
  assert.equal(errs({ zoneId: 0 }).zone, 'Elige una zona válida')
})

// --- server: save, list, delete, tracking ---

test('save: zone and range are stored, listed with the zone name and logged', () => {
  const db = freshDb()
  saved(db, { max: 30, zoneId: TERRACE })
  saved(db, { kind: 'reservas', max: 3, paxMin: 6, paxMax: 12 })
  const list = listLimits(db, TODAY)
  assert.deepEqual(list.map((l) => [l.kind, l.zoneId, l.zoneName, l.paxMin, l.paxMax]), [['personas', 3, 'Terraza', null, null], ['reservas', null, null, 6, 12]])
  assert.deepEqual(listConfigLog(db).map((e) => es(e.message)).sort(), ['Límite de personas en Terraza · viernes · 20:00 - 22:00: sin límite → 30', 'Límite de reservas de 6 a 12 personas · viernes · 20:00 - 22:00: sin límite → 3'].sort())
})

test('save: the same restriction updates the maximum; different restrictions coexist with the unrestricted one', () => {
  const db = freshDb()
  saved(db, { max: 40 })
  saved(db, { max: 30, zoneId: TERRACE })
  assert.deepEqual(save(db, { max: 35, zoneId: TERRACE }), { ok: true, changes: 1 })
  assert.deepEqual(save(db, { max: 35, zoneId: TERRACE }), { ok: true, changes: 0 })
  assert.deepEqual(listLimits(db, TODAY).map((l) => [l.zoneId, l.max]), [[null, 40], [3, 35]])
})

test('save: a zone that does not exist and invalid ranges are rejected with the field and nothing stored', () => {
  const db = freshDb()
  const r = save(db, { zoneId: 99 })
  assert.equal(r.ok, false)
  assert.deepEqual(r.ok ? {} : esFields(r.fields), { zone: 'La zona no existe' })
  const r2 = save(db, { paxMin: 9, paxMax: 3 })
  assert.deepEqual(r2.ok ? {} : esFields(r2.fields), { paxMin: 'El mínimo no puede superar al máximo' })
  assert.equal(listLimits(db, TODAY).length, 0)
})

test('delete: the log names the restriction', () => {
  const db = freshDb()
  saved(db, { zoneId: TERRACE })
  assert.ok(deleteLimit(db, listLimits(db, TODAY)[0].id, 1, NOW).ok)
  assert.match(es(listConfigLog(db)[0].message), /en Terraza .*10 → sin límite/)
})

// --- bookings ---

test('creating: zone limit is reached on its zone and does not affect the others', () => {
  const db = freshDb()
  saved(db, { max: 4, zoneId: TERRACE })
  made(db, { tableId: '1J', pax: 2 })
  made(db, { tableId: '2J', pax: 2 })
  assert.equal(msg(create(db, { tableId: '3J', pax: 1 })), 'Se alcanzó el límite de 4 personas en Terraza entre 20:00 y 22:00')
  assert.equal(create(db, { tableId: '11S', pax: 4 }).ok, true) // main room: not limited
})

test('creating: party size limit counts only parties of the range and rejects only those', () => {
  const db = freshDb()
  saved(db, { kind: 'reservas', max: 2, paxMin: 4, paxMax: 6 })
  made(db, { tableId: '11S', pax: 5, time: '20:00' })
  made(db, { tableId: '12S', pax: 4, time: '21:00' })
  made(db, { tableId: '1S', pax: 2, time: '21:00' }) // small party: does not count
  assert.equal(msg(create(db, { tableId: '2B', pax: 6, time: '21:30' })), 'Se alcanzó el límite de 2 reservas de 4 a 6 personas entre 20:00 y 22:00')
  assert.equal(create(db, { tableId: '2S', pax: 2, time: '21:30' }).ok, true) // does not match the range
})

test('editing: moving to a table of a limited zone is rejected, notes and same-zone moves keep working', () => {
  const db = freshDb()
  saved(db, { max: 4, zoneId: TERRACE })
  made(db, { tableId: '1J', pax: 2 })
  made(db, { tableId: '3J', pax: 2 })
  const id = made(db, { tableId: '5S', pax: 2 }) // main room
  const toTerrace = edit(db, id, { tableId: '2J' })
  assert.equal(msg(toTerrace), 'Se alcanzó el límite de 4 personas en Terraza entre 20:00 y 22:00')
  assert.deepEqual(toTerrace.ok ? {} : esFields(toTerrace.fields), { tableId: 'Se alcanzó el límite de 4 personas en Terraza entre 20:00 y 22:00' })
  assert.equal(edit(db, id, { notes: 'sin cambios de mesa' }).ok, true)
  assert.equal(edit(db, id, { tableId: '6S' }).ok, true) // same zone
})

test('editing: moving between zones is not blocked by an unrestricted limit already exceeded', () => {
  const db = freshDb()
  const id = made(db, { tableId: '11S', pax: 6 })
  made(db, { tableId: '12S', pax: 4 })
  saved(db, { max: 5 }) // arrives later, 10 people already
  assert.equal(edit(db, id, { tableId: '1B', pax: 6 }).ok, true)
})

test('editing: the booking is not counted against itself when its zone limit is checked', () => {
  const db = freshDb()
  saved(db, { max: 2, zoneId: TERRACE })
  const id = made(db, { tableId: '1J', pax: 1 })
  assert.equal(edit(db, id, { tableId: '1J', pax: 2 }).ok, true) // 1 -> 2, exactly the maximum
})

test('editing: a move inside the zone is not rechecked even if the zone limit is already exceeded', () => {
  const db = freshDb()
  made(db, { tableId: '1J', pax: 2 })
  const id = made(db, { tableId: '2J', pax: 2 })
  saved(db, { max: 2, zoneId: TERRACE }) // arrives later: 4 people already on the terrace
  assert.equal(edit(db, id, { tableId: '3J', pax: 2 }).ok, true) // same zone: nothing is consulted
  assert.equal(edit(db, id, { tableId: '3J', pax: 2, time: '21:00' }).ok, false) // changing the time does consult it
})

test('editing: a zone change together with a time change runs the full check, unrestricted limits included', () => {
  const db = freshDb()
  const id = made(db, { tableId: '11S', pax: 6, time: '19:00' })
  made(db, { tableId: '12S', pax: 4, time: '21:00' })
  saved(db, { max: 5 }) // 4 people already in the slot
  const res = edit(db, id, { tableId: '1B', pax: 6, time: '21:00' })
  assert.equal(msg(res), 'Se alcanzó el límite de 5 personas entre 20:00 y 22:00')
  assert.deepEqual(res.ok ? {} : Object.keys(res.fields ?? {}), ['time'])
})

test('limits restricted to a zone ignore cancelled bookings and walk-ins in that zone', () => {
  const db = freshDb()
  saved(db, { max: 2, zoneId: TERRACE })
  const id = made(db, { tableId: '1J', pax: 2 })
  assert.equal(msg(create(db, { tableId: '2J', pax: 1 })), 'Se alcanzó el límite de 2 personas en Terraza entre 20:00 y 22:00')
  db.prepare("UPDATE bookings SET status = 'cancelada' WHERE id = ?").run(id)
  db.prepare("INSERT INTO bookings (type, table_id, pax, status, seated_at, created_by, created_at) VALUES ('walkin', '3J', 2, 'sentada', 1, 1, 1)").run()
  assert.equal(create(db, { tableId: '2J', pax: 2 }).ok, true) // neither the cancelled booking nor the walk-in count
})
