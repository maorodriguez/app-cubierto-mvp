import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { freshDb, es, esFields, seatedAt } from './helpers.ts'
import { tr, type Msg } from '../src/i18n/core.ts'
import { DEFAULT_RULES, type RotationRule, type Rules } from '../src/lib/availability.ts'
import { clashes, rotationFor, rotationRuleInputSchema } from '../src/lib/rotation.ts'
import { buildTimeline } from '../src/lib/timeline.ts'
import { fieldErrors, overlaps } from '../src/lib/reservations.ts'
import { getRules, saveRules } from '../src/server/availability.ts'
import { deleteRotationRule, listRotationRules, saveRotationRule } from '../src/server/rotation-rules.ts'
import { createReservation, listReservations, moveBooking, seatReservation, updateReservation } from '../src/server/reservations.ts'
import { getPlan } from '../src/server/floor-plan.ts'
import { listConfigLog } from '../src/server/tracking.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 20, 0, 30) // Monday Oct 19, 2026 19:30 in Bogotá
const FRI = '2026-10-23'
const MAIN = 1
const TERRACE = 3

const WD = 3 // a Wednesday: rules without days apply every day
const rule = (o: Partial<RotationRule> = {}): RotationRule => ({ zoneId: null, paxMin: null, paxMax: null, weekdays: null, minutes: 150, ...o })
const rules = (list: RotationRule[], rotationMinutes = 120): Pick<Rules, 'rotationMinutes' | 'rotationRules'> => ({ rotationMinutes, rotationRules: list })
const save = (db: Db, over: Record<string, unknown> = {}) => saveRotationRule(db, { paxMin: 6, minutes: 150, ...over }, 1, NOW)
const saved = (db: Db, over: Record<string, unknown> = {}) => {
  const res = save(db, over)
  assert.ok(res.ok, JSON.stringify(res))
}
const create = (db: Db, over: Record<string, unknown> = {}) =>
  createReservation(db, { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' }, date: FRI, time: '20:00', pax: 2, tableId: '11S', origin: 'telefono', ...over }, 1, NOW, TZ)
const made = (db: Db, over: Record<string, unknown> = {}) => {
  const res = create(db, over)
  assert.ok(res.ok, JSON.stringify(res))
  return res.reservation.id
}
const edit = (db: Db, id: number, over: Record<string, unknown> = {}) =>
  updateReservation(db, id, { date: FRI, time: '20:00', pax: 2, tableId: '11S', origin: 'telefono', ...over }, 1, NOW, TZ)
const msg = (res: { ok: boolean; error?: Msg }) => (res.ok ? null : es(res.error))
const BUSY_2000 = 'La mesa ya tiene una reserva a las 20:00'

// --- migration ---


test('migration 016 creates the table over an existing database and enforces its checks', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort().filter((f) => f < '016')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec(readFileSync('migrations/016_rotation_rules.sql', 'utf8'))
  const ins = (cols: string, vals: string) => db.exec(`INSERT INTO rotation_rules (${cols}, updated_at, updated_by) VALUES (${vals}, 1, 1)`)
  ins('pax_min, minutes', '6, 150')
  assert.throws(() => ins('pax_min, minutes', '6, 90')) // same restriction: unique
  assert.throws(() => ins('minutes', '60')) // restricts nothing
  assert.throws(() => ins('pax_min, minutes', '6, 10')) // below 15
  assert.throws(() => ins('pax_min, minutes', '6, 500')) // above 480
  assert.throws(() => ins('pax_min, pax_max, minutes', '8, 4, 60')) // min above max
  assert.throws(() => ins('zone_id, minutes', '99, 60')) // zone must exist
  ins('zone_id, minutes', '3, 60')
})

// --- resolution ---

test('rotationFor: the general rotation without a matching rule', () => {
  assert.equal(rotationFor(rules([]), { pax: 4, zoneId: MAIN, weekday: WD }), 120)
  assert.equal(rotationFor(rules([rule({ paxMin: 6 })]), { pax: 4, zoneId: MAIN, weekday: WD }), 120)
  assert.equal(rotationFor(rules([rule({ zoneId: TERRACE })]), { pax: 4, zoneId: MAIN, weekday: WD }), 120)
})

test('rotationFor: range bounds are inclusive, either bound is optional', () => {
  const r = rules([rule({ paxMin: 6, paxMax: 12, minutes: 150 })])
  assert.deepEqual([5, 6, 12, 13].map((pax) => rotationFor(r, { pax, zoneId: MAIN, weekday: WD })), [120, 150, 150, 120])
  assert.equal(rotationFor(rules([rule({ paxMax: 2, minutes: 90 })]), { pax: 2, zoneId: MAIN, weekday: WD }), 90)
  assert.equal(rotationFor(rules([rule({ paxMax: 2, minutes: 90 })]), { pax: 3, zoneId: MAIN, weekday: WD }), 120)
})

test('rotationFor: the most specific rule wins and a tie goes to the longest', () => {
  const list = [rule({ paxMin: 6, minutes: 150 }), rule({ zoneId: TERRACE, minutes: 60 })]
  assert.equal(rotationFor(rules(list), { pax: 2, zoneId: TERRACE, weekday: WD }), 60)
  assert.equal(rotationFor(rules([...list, rule({ zoneId: TERRACE, paxMin: 1, paxMax: 2, minutes: 90 })]), { pax: 2, zoneId: TERRACE, weekday: WD }), 90) // two restrictions beat one
  assert.equal(rotationFor(rules(list), { pax: 8, zoneId: TERRACE, weekday: WD }), 150) // both match with one restriction each: the longest
})

// --- clash ---

test('clashes: the earlier booking holds the table for its own rotation, at the exact boundary too', () => {
  const r = rules([rule({ paxMin: 6, minutes: 150 })])
  const six = { time: '20:00', pax: 6 }
  assert.equal(clashes(six, { time: '22:29', pax: 2 }, MAIN, r, WD), true)
  assert.equal(clashes(six, { time: '22:30', pax: 2 }, MAIN, r, WD), false)
  const two = { time: '21:00', pax: 2 }
  assert.equal(clashes(two, { time: '19:00', pax: 6 }, MAIN, r, WD), true) // the party of 6 would hold the table until 21:30
  assert.equal(clashes(two, { time: '19:00', pax: 2 }, MAIN, r, WD), false) // 120 minutes end at 21:00
  assert.equal(clashes(six, { time: '20:00', pax: 2 }, MAIN, r, WD), true) // same time
})

test('clashes: with no rules it is exactly |difference| < rotation for any pair', () => {
  for (const rotation of [30, 90, 120, 180]) {
    for (const a of ['12:00', '20:00', '23:30']) {
      for (let d = -200; d <= 200; d += 10) {
        const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        const base = Number(a.slice(0, 2)) * 60 + Number(a.slice(3))
        const other = base + d
        if (other < 0 || other >= 1440) continue
        assert.equal(clashes({ time: a, pax: 3 }, { time: t(other), pax: 5 }, MAIN, rules([], rotation), WD), overlaps(a, t(other), rotation))
      }
    }
  }
})

// --- schema ---

test('schema: valid rules are normalized and every error comes on its field', () => {
  const ok = rotationRuleInputSchema.safeParse({ paxMin: 6, minutes: 150 })
  assert.deepEqual(ok.success && ok.data, { zoneId: null, paxMin: 6, paxMax: null, weekdays: null, minutes: 150 })
  const errs = (o: Record<string, unknown>) => {
    const r = rotationRuleInputSchema.safeParse({ paxMin: 6, minutes: 150, ...o })
    return r.success ? {} : esFields(fieldErrors(r.error))
  }
  assert.equal(errs({ minutes: 14 }).minutes, 'Mínimo 15 minutos')
  assert.equal(errs({ minutes: 481 }).minutes, 'Máximo 480 minutos')
  assert.equal(errs({ minutes: 90.5 }).minutes, 'Debe ser un número entero')
  assert.equal(errs({ minutes: undefined }).minutes, 'Indica los minutos de rotación')
  assert.equal(errs({ paxMin: undefined }).restriction, 'Elige una zona, un tamaño de grupo o días')
  assert.equal(errs({ paxMin: 0 }).paxMin, 'Entre 1 y 500 personas')
  assert.equal(errs({ paxMin: 9, paxMax: 4 }).paxMin, 'El mínimo no puede superar al máximo')
  assert.equal(errs({ zoneId: '3' }).zone, 'Elige una zona válida')
  assert.deepEqual(errs({ paxMin: undefined, zoneId: 3 }), {})
})

// --- saving ---

test('save: stores, lists, logs and the same restriction updates the minutes', () => {
  const db = freshDb()
  assert.deepEqual(save(db), { ok: true, changes: 1 })
  assert.deepEqual(save(db), { ok: true, changes: 0 })
  assert.deepEqual(save(db, { minutes: 180 }), { ok: true, changes: 1 })
  assert.deepEqual(listRotationRules(db).map((r) => [r.zoneId, r.paxMin, r.paxMax, r.minutes]), [[null, 6, null, 180]])
  assert.deepEqual(listConfigLog(db).map((e) => [e.kind, es(e.message)]).reverse(), [['regla', 'Rotación de 6 o más personas: sin regla → 150 min'], ['regla', 'Rotación de 6 o más personas: 150 min → 180 min']])
})

test('save: rules with different restrictions coexist and the log names zone and range', () => {
  const db = freshDb()
  saved(db, { paxMin: undefined, zoneId: TERRACE, minutes: 60 })
  saved(db, { paxMin: 1, paxMax: 2, zoneId: TERRACE, minutes: 90 })
  assert.equal(listRotationRules(db).length, 2)
  assert.deepEqual(listConfigLog(db).map((e) => es(e.message)).sort(), ['Rotación de 1 a 2 personas en Terraza: sin regla → 90 min', 'Rotación en Terraza: sin regla → 60 min'])
  assert.equal(tr('en', listConfigLog(db).map((e) => e.message!).find((m) => JSON.stringify(m).includes('"min"'))!).startsWith('Turnover'), true)
})

test('save: invalid input and a zone that does not exist store and log nothing', () => {
  const db = freshDb()
  const noZone = save(db, { paxMin: undefined, zoneId: 99 })
  assert.deepEqual(noZone.ok ? {} : esFields(noZone.fields), { zone: 'La zona no existe' })
  const bad = save(db, { paxMin: undefined, minutes: 10 })
  assert.deepEqual(bad.ok ? {} : Object.keys(bad.fields ?? {}).sort(), ['minutes', 'restriction'])
  assert.equal(listRotationRules(db).length, 0)
  assert.equal(listConfigLog(db).length, 0)
})

test('delete: removes the rule, logs it and a missing one is an error', () => {
  const db = freshDb()
  saved(db)
  const id = listRotationRules(db)[0].id
  assert.deepEqual(deleteRotationRule(db, id, 1, NOW), { ok: true, changes: 1 })
  assert.equal(listRotationRules(db).length, 0)
  assert.equal(es(listConfigLog(db)[0].message), 'Rotación de 6 o más personas: 150 min → sin regla')
  assert.equal(deleteRotationRule(db, id, 1, NOW).ok, false)
  assert.equal(listConfigLog(db).length, 2)
})

// --- bookings ---

test('creating: a party of 6 holds the table 150 minutes and the general rotation applies to the rest', () => {
  const db = freshDb()
  saved(db)
  made(db, { pax: 6, time: '20:00' })
  assert.equal(msg(create(db, { pax: 2, time: '22:00' })), BUSY_2000)
  assert.equal(create(db, { pax: 2, time: '22:30' }).ok, true)
  // a party of 2 holds it 120: another at 22:00 is fine
  made(db, { tableId: '12S', pax: 2, time: '20:00' })
  assert.equal(create(db, { tableId: '12S', pax: 2, time: '22:00' }).ok, true)
})

test('creating: a shorter rotation in a zone, down to the minute', () => {
  const db = freshDb()
  saved(db, { paxMin: undefined, zoneId: TERRACE, minutes: 60 })
  made(db, { tableId: '1J', time: '20:00' })
  assert.equal(msg(create(db, { tableId: '1J', time: '20:59' })), BUSY_2000)
  assert.equal(create(db, { tableId: '1J', time: '21:00' }).ok, true)
})

test('creating: the earlier booking decides when the new one is requested before', () => {
  const db = freshDb()
  saved(db)
  made(db, { pax: 2, time: '21:00' })
  assert.equal(msg(create(db, { pax: 6, time: '19:00' })), 'La mesa ya tiene una reserva a las 21:00') // would hold it until 21:30
  assert.equal(create(db, { pax: 2, time: '19:00' }).ok, true)
})

test('editing: table, time and people use the rules; moving a seated booking too', () => {
  const db = freshDb()
  saved(db)
  made(db, { pax: 6, time: '20:00', tableId: '11S' })
  const other = made(db, { pax: 2, time: '22:00', tableId: '12S' })
  assert.equal(msg(edit(db, other, { pax: 2, time: '22:00', tableId: '11S' })), BUSY_2000)
  assert.equal(edit(db, other, { pax: 2, time: '22:30', tableId: '11S' }).ok, true)
  const seatedId = made(db, { pax: 6, date: '2026-10-19', time: '20:00', tableId: '12S' })
  made(db, { pax: 2, date: '2026-10-19', time: '22:00', tableId: '1B' })
  assert.equal(seatReservation(db, { id: seatedId, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id: seatedId, seatedAt: seatedAt(db, seatedId), tableId: '1B', userId: 1 }, NOW).ok, false) // a party of 6 at 20:00 holds 1B until 22:30
})

test('rules do not rewrite bookings and getRules reads them', () => {
  const db = freshDb()
  const id = made(db, { pax: 6 })
  saved(db)
  assert.equal(listReservations(db, FRI, NOW, TZ).items.find((i) => i.id === id)!.time, '20:00')
  assert.deepEqual(getRules(db, '2026-10-19').rotationRules, [{ zoneId: null, paxMin: 6, paxMax: null, weekdays: null, minutes: 150 }])
  assert.deepEqual(DEFAULT_RULES.rotationRules, [])
})

test('the general rotation still applies when it is changed and a rule exists', () => {
  const db = freshDb()
  assert.ok(saveRules(db, { rotationMinutes: 90, anticipationMinutes: 0, maxAdvanceDays: null }, 1, NOW).ok)
  saved(db)
  made(db, { pax: 2, time: '20:00' })
  assert.equal(create(db, { pax: 2, time: '21:30' }).ok, true)
})

// --- timeline ---

test('timeline: each block lasts its own rotation', () => {
  const db = freshDb()
  saved(db)
  made(db, { pax: 6, time: '20:00', tableId: '11S' })
  made(db, { pax: 2, time: '20:00', tableId: '12S' })
  const day = listReservations(db, FRI, NOW, TZ)
  const plan = getPlan(db, NOW)
  const t = buildTimeline({ zones: plan.zones, tables: plan.tables, items: day.items, rotationMinutes: day.rotationMinutes, rotationRules: day.rotationRules, window: day.window, zoneName: null, showCancelled: false, date: FRI, today: day.today, nowMs: NOW, timezone: TZ })
  const blocks = t.zones.flatMap((z) => z.rows).flatMap((r) => r.blocks)
  const len = (tableId: string) => blocks.filter((b) => b.booking.tableId === tableId).map((b) => b.end - b.start)
  assert.deepEqual([len('11S'), len('12S')], [[150], [120]])
})

test('editing only the people re-checks the table when the rotation changes', () => {
  const db = freshDb()
  saved(db)
  const first = made(db, { pax: 2, time: '20:00' })
  made(db, { pax: 2, time: '22:00' }) // valid with 120 minutes
  assert.equal(msg(edit(db, first, { pax: 6, time: '20:00' })), 'La mesa ya tiene una reserva a las 22:00')
  assert.equal(edit(db, first, { pax: 3, time: '20:00' }).ok, true) // same rotation: not rechecked
})

test('timeline: a rotation shorter than the minimum block is a conflict exactly when the rule says so', () => {
  const db = freshDb()
  saved(db, { paxMin: undefined, zoneId: TERRACE, minutes: 15 })
  made(db, { tableId: '1J', time: '20:00' })
  made(db, { tableId: '1J', time: '20:15' }) // 15 minutes later: accepted by the rule
  const day = listReservations(db, FRI, NOW, TZ)
  const plan = getPlan(db, NOW)
  const t = buildTimeline({ zones: plan.zones, tables: plan.tables, items: day.items, rotationMinutes: day.rotationMinutes, rotationRules: day.rotationRules, window: day.window, zoneName: null, showCancelled: false, date: FRI, today: day.today, nowMs: NOW, timezone: TZ })
  const blocks = t.zones.flatMap((z) => z.rows).flatMap((r) => r.blocks).filter((b) => b.booking.tableId === '1J')
  assert.equal(blocks.length, 2)
  assert.deepEqual(blocks.map((b) => b.conflict), [false, false])
})

// --- weekdays (change rotation-weekdays) ---

const SAT = '2026-10-24'
const SUN = '2026-10-25'
const SAT_WD = 6
const saveDays = (db: Db, over: Record<string, unknown> = {}) => save(db, { paxMin: undefined, days: [6], minutes: 150, ...over })

test('migration 019 rebuilds the table over a database with rules: ids, data and foreign keys kept', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort().filter((f) => f < '019')) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec('INSERT INTO rotation_rules (id, zone_id, pax_min, pax_max, minutes, updated_at, updated_by) VALUES (5, NULL, 6, NULL, 150, 10, 1), (9, 3, 1, 2, 90, 20, 1), (12, 3, NULL, NULL, 60, 30, 1)')
  const before = db.prepare('SELECT * FROM rotation_rules ORDER BY id').all().map((r) => ({ ...r }))
  // the runner wraps each file in a transaction
  db.exec('BEGIN')
  db.exec(readFileSync('migrations/019_rotation_weekdays.sql', 'utf8'))
  db.exec('COMMIT')
  const after = db.prepare('SELECT * FROM rotation_rules ORDER BY id').all().map((r) => ({ ...r }))
  assert.deepEqual(after, before.map((r) => ({ ...r, weekdays: null })))
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  const ins = (cols: string, vals: string) => db.exec(`INSERT INTO rotation_rules (${cols}, updated_at, updated_by) VALUES (${vals}, 1, 1)`)
  ins('weekdays, minutes', "'6', 150") // days alone now restrict something
  assert.throws(() => ins('weekdays, minutes', "'6', 90")) // same restriction and days: unique
  ins('weekdays, minutes', "'0,6', 90") // differing only by days coexists
  ins('pax_min, weekdays, minutes', "6, '6', 180") // the same range on other days coexists with the older rule
  assert.throws(() => ins('minutes', '60')) // restricts nothing
  assert.throws(() => ins('weekdays, minutes', "'7', 60")) // not a weekday
  assert.throws(() => ins('weekdays, minutes', "'a,b', 60"))
  assert.throws(() => ins('zone_id, minutes', '99, 60')) // zone must exist
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rotation_rules').get()!.n, 6)
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'rotation_rules_new'").get(), undefined)
})

test('rotationFor: weekdays restrict a rule and count as one restriction', () => {
  const list = [rule({ zoneId: TERRACE, minutes: 60 }), rule({ zoneId: TERRACE, weekdays: [5, 6], minutes: 150 }), rule({ weekdays: [6], minutes: 200 })]
  const at = (zoneId: number, weekday: number, pax = 2) => rotationFor(rules(list), { pax, zoneId, weekday })
  assert.equal(at(TERRACE, SAT_WD), 150) // zone + days (2) beats zone (1) and days (1)
  assert.equal(at(TERRACE, 2), 60) // Tuesday: only the zone rule matches
  assert.equal(at(MAIN, SAT_WD), 200) // days alone
  assert.equal(at(MAIN, 2), 120) // nothing matches: the general rotation
  // days alone ties with zone alone: the longest
  assert.equal(rotationFor(rules([rule({ zoneId: TERRACE, minutes: 60 }), rule({ weekdays: [6], minutes: 90 })]), { pax: 2, zoneId: TERRACE, weekday: SAT_WD }), 90)
  // three restrictions beat two
  const three = rule({ zoneId: TERRACE, paxMin: 1, paxMax: 2, weekdays: [6], minutes: 45 })
  assert.equal(rotationFor(rules([...list, three]), { pax: 2, zoneId: TERRACE, weekday: SAT_WD }), 45)
  assert.equal(rotationFor(rules([...list, three]), { pax: 2, zoneId: TERRACE, weekday: 5 }), 150) // Friday: the three-restriction rule does not match
  assert.equal(rotationFor(rules([rule({ weekdays: [0, 6], minutes: 90 })]), { pax: 2, zoneId: MAIN, weekday: 0 }), 90)
})

test('rotationFor: a narrower party range beats a wider one with the same number of restrictions, before the longest', () => {
  const open = rule({ paxMin: 6, minutes: 150 })
  const bounded = rule({ paxMin: 6, paxMax: 12, minutes: 90 })
  const r = rules([open, bounded])
  assert.equal(rotationFor(r, { pax: 8, zoneId: MAIN, weekday: WD }), 90) // 6-12 beats 6+ although shorter
  assert.equal(rotationFor(r, { pax: 14, zoneId: MAIN, weekday: WD }), 150) // only 6+ matches
  assert.equal(rotationFor(rules([bounded, open]), { pax: 8, zoneId: MAIN, weekday: WD }), 90) // independent of order
  // spans: 6-8 (2) beats 6-12 (6)
  assert.equal(rotationFor(rules([bounded, rule({ paxMin: 6, paxMax: 8, minutes: 60 })]), { pax: 7, zoneId: MAIN, weekday: WD }), 60)
  // equal spans: the longest
  assert.equal(rotationFor(rules([rule({ paxMin: 1, paxMax: 4, minutes: 60 }), rule({ paxMin: 3, paxMax: 6, minutes: 100 })]), { pax: 4, zoneId: MAIN, weekday: WD }), 100)
  // two open ranges (6+ and up to 8) tie on span: the longest
  assert.equal(rotationFor(rules([rule({ paxMin: 6, minutes: 100 }), rule({ paxMax: 8, minutes: 70 })]), { pax: 7, zoneId: MAIN, weekday: WD }), 100)
  // the span only decides among equal restriction counts: a zone rule with an open range beats a bounded range alone
  assert.equal(rotationFor(rules([rule({ paxMin: 6, paxMax: 8, minutes: 60 }), rule({ zoneId: TERRACE, paxMin: 6, minutes: 80 })]), { pax: 7, zoneId: TERRACE, weekday: WD }), 80)
  // with days: same count, the narrower range wins
  assert.equal(rotationFor(rules([rule({ paxMin: 6, weekdays: [6], minutes: 150 }), rule({ paxMin: 6, paxMax: 12, weekdays: [6], minutes: 90 })]), { pax: 8, zoneId: MAIN, weekday: SAT_WD }), 90)
})

test('clashes: the weekday decides which rotation the earlier booking holds', () => {
  const r = rules([rule({ weekdays: [6], minutes: 150 })])
  const first = { time: '20:00', pax: 2 }
  assert.equal(clashes(first, { time: '22:00', pax: 2 }, MAIN, r, SAT_WD), true)
  assert.equal(clashes(first, { time: '22:00', pax: 2 }, MAIN, r, 5), false) // Friday: general 120
  assert.equal(clashes(first, { time: '22:30', pax: 2 }, MAIN, r, SAT_WD), false)
  assert.equal(clashes({ time: '21:00', pax: 2 }, { time: '19:00', pax: 2 }, MAIN, r, SAT_WD), true) // candidate first, holds 150
  assert.equal(clashes({ time: '21:00', pax: 2 }, { time: '19:00', pax: 2 }, MAIN, r, 5), false)
})

test('schema: days are validated per field and normalized', () => {
  const parse = (o: Record<string, unknown>) => rotationRuleInputSchema.safeParse({ minutes: 150, ...o })
  const ok = parse({ days: [6, 5] })
  assert.deepEqual(ok.success && ok.data, { zoneId: null, paxMin: null, paxMax: null, weekdays: [5, 6], minutes: 150 })
  const errs = (o: Record<string, unknown>) => {
    const r = parse(o)
    return r.success ? {} : esFields(fieldErrors(r.error))
  }
  assert.equal(errs({ days: [6, 6] }).days, 'Días repetidos')
  assert.equal(errs({ days: [7] }).days, 'Elige días válidos')
  assert.equal(errs({ days: ['6'] }).days, 'Elige días válidos')
  assert.equal(errs({ days: 6 }).days, 'Elige días válidos')
  assert.equal(errs({ days: [] }).restriction, 'Elige una zona, un tamaño de grupo o días') // an empty list restricts nothing
  assert.equal(errs({ days: [0, 1, 2, 3, 4, 5, 6] }).restriction, 'Elige una zona, un tamaño de grupo o días') // all seven neither
  assert.deepEqual(errs({ days: [0, 1, 2, 3, 4, 5, 6], paxMin: 6 }), {})
  const all = parse({ days: [0, 1, 2, 3, 4, 5, 6], paxMin: 6 })
  assert.equal(all.success && all.data.weekdays, null)
  assert.equal(errs({ days: [7] }).restriction, undefined)
})

test('save: days alone, same days update the minutes, other days coexist; tracking names the days in both languages', () => {
  const db = freshDb()
  assert.deepEqual(saveDays(db), { ok: true, changes: 1 })
  assert.deepEqual(saveDays(db), { ok: true, changes: 0 })
  assert.deepEqual(saveDays(db, { minutes: 180 }), { ok: true, changes: 1 })
  assert.deepEqual(saveDays(db, { days: [0], minutes: 100 }), { ok: true, changes: 1 })
  saved(db, { paxMin: 6, paxMax: 12, zoneId: TERRACE, days: [5, 6], minutes: 150 })
  saved(db, { paxMin: 6, paxMax: 12, zoneId: TERRACE, minutes: 120 }) // same restriction without days is another rule
  assert.deepEqual(listRotationRules(db).map((r) => [r.zoneId, r.paxMin, r.paxMax, r.weekdays, r.minutes]), [
    [null, null, null, [0], 100],
    [null, null, null, [6], 180],
    [TERRACE, 6, 12, null, 120],
    [TERRACE, 6, 12, [5, 6], 150],
  ])
  assert.deepEqual(
    listConfigLog(db).map((e) => es(e.message)).reverse(),
    [
      'Rotación sábado: sin regla → 150 min',
      'Rotación sábado: 150 min → 180 min',
      'Rotación domingo: sin regla → 100 min',
      'Rotación de 6 a 12 personas en Terraza · viernes, sábado: sin regla → 150 min',
      'Rotación de 6 a 12 personas en Terraza: sin regla → 120 min',
    ],
  )
  assert.ok(listConfigLog(db).map((e) => tr('en', e.message!)).includes('Turnover Saturday: no rule → 150 min'))
  assert.ok(listConfigLog(db).map((e) => tr('en', e.message!)).includes('Turnover for parties of 6 to 12 in Terraza · Friday, Saturday: no rule → 150 min'))
  const id = listRotationRules(db).find((r) => r.weekdays?.[0] === 6 && r.zoneId === null)!.id
  assert.deepEqual(deleteRotationRule(db, id, 1, NOW), { ok: true, changes: 1 })
  assert.equal(es(listConfigLog(db)[0].message), 'Rotación sábado: 180 min → sin regla')
})

test('save: days must be valid and all seven days alone store nothing', () => {
  const db = freshDb()
  const bad = saveDays(db, { days: [9] })
  assert.deepEqual(bad.ok ? {} : Object.keys(bad.fields ?? {}), ['days']) // invalid days do not also report a missing restriction
  const none = saveDays(db, { days: [0, 1, 2, 3, 4, 5, 6] })
  assert.deepEqual(none.ok ? {} : Object.keys(none.fields ?? {}), ['restriction'])
  assert.equal(listRotationRules(db).length, 0)
})

test('bookings: the Saturday rule holds the table longer only on Saturdays (create, edit date, move)', () => {
  const db = freshDb()
  saveDays(db) // every booking holds its table 150 minutes on Saturdays
  made(db, { date: SAT, time: '20:00' })
  assert.equal(msg(create(db, { date: SAT, time: '22:00' })), BUSY_2000)
  assert.equal(create(db, { date: SAT, time: '22:30' }).ok, true)
  // the same pair on a Friday uses the general rotation
  made(db, { date: FRI, time: '20:00' })
  assert.equal(create(db, { date: FRI, time: '22:00' }).ok, true)
  // editing the date of a booking onto a Saturday re-checks with the Saturday rotation
  const friLate = made(db, { date: FRI, time: '21:30', tableId: '12S' })
  made(db, { date: SAT, time: '19:30', tableId: '12S' })
  assert.equal(edit(db, friLate, { date: SAT, time: '21:30', tableId: '12S' }).ok, false) // 19:30 + 150 min holds until 22:00
  assert.equal(edit(db, friLate, { date: SUN, time: '21:30', tableId: '12S' }).ok, true)
})

test('bookings: moving a seated booking uses the weekday of its date', () => {
  const db = freshDb()
  saveDays(db, { days: [1] }) // Mondays: NOW is Monday Oct 19 in Bogotá
  const seatedId = made(db, { date: '2026-10-19', time: '20:00', tableId: '12S' })
  made(db, { date: '2026-10-19', time: '22:00', tableId: '1B' })
  assert.equal(seatReservation(db, { id: seatedId, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db, { id: seatedId, seatedAt: seatedAt(db, seatedId), tableId: '1B', userId: 1 }, NOW).ok, false) // Monday: holds 150 minutes, until 22:30
  const db2 = freshDb()
  saveDays(db2, { days: [2] }) // the rule is for Tuesdays: today is Monday
  const s2 = made(db2, { date: '2026-10-19', time: '20:00', tableId: '12S' })
  made(db2, { date: '2026-10-19', time: '22:00', tableId: '1B' })
  assert.equal(seatReservation(db2, { id: s2, userId: 1 }, NOW, TZ).ok, true)
  assert.equal(moveBooking(db2, { id: s2, seatedAt: seatedAt(db2, s2), tableId: '1B', userId: 1 }, NOW).ok, true)
})

test('getRules reads the days of each rule', () => {
  const db = freshDb()
  saveDays(db)
  saved(db, { paxMin: 6, minutes: 100 })
  assert.deepEqual(getRules(db, '2026-10-19').rotationRules.map((r) => [r.paxMin, r.weekdays]).sort((a, b) => (a[0] === null ? 1 : -1) - (b[0] === null ? 1 : -1)), [[6, null], [null, [6]]])
})

test('timeline: blocks use the rotation of the day shown and agree with the server', () => {
  const db = freshDb()
  saveDays(db) // Saturdays hold 150 minutes
  made(db, { date: SAT, time: '20:00', tableId: '11S' })
  made(db, { date: FRI, time: '20:00', tableId: '11S' })
  const plan = getPlan(db, NOW)
  const lens = (date: string) => {
    const day = listReservations(db, date, NOW, TZ)
    const t = buildTimeline({ zones: plan.zones, tables: plan.tables, items: day.items, rotationMinutes: day.rotationMinutes, rotationRules: day.rotationRules, window: day.window, zoneName: null, showCancelled: false, date, today: day.today, nowMs: NOW, timezone: TZ })
    return t.zones.flatMap((z) => z.rows).flatMap((r) => r.blocks).filter((b) => b.booking.tableId === '11S').map((b) => b.end - b.start)
  }
  assert.deepEqual([lens(SAT), lens(FRI)], [[150], [120]])
})

test('timeline: a conflict is shown exactly when the server would reject the pair, on each weekday', () => {
  const db = freshDb()
  saveDays(db)
  // two bookings 2 hours apart: the server accepts them on Friday (120) and rejects them on Saturday (150), so only on Saturday is it a conflict
  const insert = (date: string, time: string) =>
    db.prepare("INSERT INTO bookings (customer_id, table_id, date, time, pax, origin, type, status, created_at, created_by, updated_at, updated_by) VALUES (NULL, '11S', ?, ?, 2, 'telefono', 'reserva', 'proxima', 1, 1, 1, 1)").run(date, time)
  const plan = getPlan(db, NOW)
  const conflict = (date: string) => {
    const day = listReservations(db, date, NOW, TZ)
    const t = buildTimeline({ zones: plan.zones, tables: plan.tables, items: day.items, rotationMinutes: day.rotationMinutes, rotationRules: day.rotationRules, window: day.window, zoneName: null, showCancelled: false, date, today: day.today, nowMs: NOW, timezone: TZ })
    return t.zones.flatMap((z) => z.rows).flatMap((r) => r.blocks).filter((b) => b.booking.tableId === '11S').map((b) => b.conflict)
  }
  try {
    insert(FRI, '20:00')
    insert(FRI, '22:00')
    insert(SAT, '20:00')
    insert(SAT, '22:00')
  } catch {
    assert.fail('could not seed bookings')
  }
  assert.deepEqual(conflict(FRI), [false, false])
  assert.deepEqual(conflict(SAT), [true, true])
})

test('rotationFor: a bounded range beats a rule without range at the same number of restrictions', () => {
  const bounded = rule({ paxMin: 6, paxMax: 12, minutes: 90 })
  const terrace = rule({ zoneId: TERRACE, minutes: 200 })
  assert.equal(rotationFor(rules([bounded, terrace]), { pax: 8, zoneId: TERRACE, weekday: WD }), 90) // a bounded range beats a rule without range, although shorter
  assert.equal(rotationFor(rules([terrace, bounded]), { pax: 8, zoneId: TERRACE, weekday: WD }), 90)
  assert.equal(rotationFor(rules([bounded, rule({ zoneId: TERRACE, minutes: 60 })]), { pax: 8, zoneId: TERRACE, weekday: WD }), 90)
  assert.equal(rotationFor(rules([bounded, rule({ paxMin: 6, paxMax: 8, minutes: 60 })]), { pax: 7, zoneId: MAIN, weekday: WD }), 60) // range vs range: the narrower
  // same count with days: a days rule vs a range rule is not compared by range; two ranges with days are
  assert.equal(rotationFor(rules([rule({ weekdays: [6], minutes: 200 }), bounded]), { pax: 8, zoneId: MAIN, weekday: SAT_WD }), 90) // the bounded range beats days alone
  assert.equal(rotationFor(rules([rule({ paxMin: 6, weekdays: [6], minutes: 200 }), rule({ paxMin: 6, paxMax: 8, weekdays: [6], minutes: 80 })]), { pax: 7, zoneId: MAIN, weekday: SAT_WD }), 80)
})

// --- rotation-order ---

const permutations = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])))

test('rotationFor: the result does not depend on the order of the rules', () => {
  // intransitive under a pairwise guard: A (4-6) narrower than C (1-10), C longer than B (zone), B longer than A
  const a = rule({ paxMin: 4, paxMax: 6, minutes: 60 })
  const b = rule({ zoneId: TERRACE, minutes: 75 })
  const c = rule({ paxMin: 1, paxMax: 10, minutes: 90 })
  for (const order of permutations([a, b, c])) assert.equal(rotationFor(rules(order), { pax: 5, zoneId: TERRACE, weekday: 2 }), 60)
  // four mixed rules with days, on a Saturday: every order gives the same rotation for several parties and zones
  const four = [
    rule({ weekdays: [6], minutes: 200 }),
    rule({ zoneId: TERRACE, weekdays: [5, 6], minutes: 70 }),
    rule({ paxMin: 2, paxMax: 4, weekdays: [6], minutes: 100 }),
    rule({ paxMin: 1, minutes: 130 }),
  ]
  for (const [pax, zoneId, weekday] of [[3, TERRACE, SAT_WD], [3, MAIN, SAT_WD], [8, TERRACE, SAT_WD], [3, TERRACE, 2], [1, MAIN, 5]] as const) {
    const results = new Set(permutations(four).map((order) => rotationFor(rules(order), { pax, zoneId, weekday })))
    assert.equal(results.size, 1, `pax ${pax} zone ${zoneId} weekday ${weekday}: ${[...results]}`)
  }
  assert.equal(rotationFor(rules(four), { pax: 3, zoneId: TERRACE, weekday: SAT_WD }), 100)
})

test('getRules returns the rotation rules in id order', () => {
  const db = freshDb()
  saved(db, { paxMin: 6, minutes: 100 })
  saved(db, { paxMin: undefined, zoneId: TERRACE, minutes: 60 })
  saved(db, { paxMin: 2, paxMax: 4, minutes: 90 })
  assert.deepEqual(getRules(db, '2026-10-19').rotationRules.map((r) => r.minutes), [100, 60, 90])
})
