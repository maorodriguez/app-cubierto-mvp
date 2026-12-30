import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields } from './helpers.ts'
import { ERR_INVALID_LIMIT, ERR_NO_LIMIT, checkCapacity as rawCheckCapacity, deleteLimit, listLimits, saveLimit } from '../src/server/capacity-limits.ts'
import { listConfigLog } from '../src/server/tracking.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TODAY = '2026-10-19'
const FRI = '2026-10-23'
const NOW = 1_700_000_000_000

const save = (db: Db, over: Record<string, unknown> = {}, by = 1, now = NOW) =>
  saveLimit(db, { kind: 'personas', days: [1, 2, 3, 4, 5], start: '20:00', end: '22:00', max: 40, ...over }, by, TODAY, now)
const rows = (db: Db) => db.prepare('SELECT id, kind, weekdays, date, start, end, max, updated_by FROM capacity_limits ORDER BY id').all().map((r) => ({ ...r }))
const logCount = (db: Db) => (db.prepare('SELECT COUNT(*) AS n FROM config_log').get() as { n: number }).n

test('create: stores the limit with its user and logs the change as a rule', () => {
  const db = freshDb()
  assert.deepEqual(save(db), { ok: true, changes: 1 })
  assert.deepEqual(rows(db), [{ id: 1, kind: 'personas', weekdays: '1,2,3,4,5', date: null, start: '20:00', end: '22:00', max: 40, updated_by: 1 }])
  const [entry] = listConfigLog(db)
  assert.deepEqual([entry.kind, entry.action, entry.user, entry.at], ['regla', 'Límite de personas · lunes a viernes · 20:00 - 22:00: sin límite → 40', 'a@x.co', NOW])
})

test('limit for a specific date', () => {
  const db = freshDb()
  save(db, { kind: 'reservas', days: undefined, date: '2026-12-24', start: '19:00', end: '23:00', max: 10 })
  assert.deepEqual(rows(db)[0], { id: 1, kind: 'reservas', weekdays: null, date: '2026-12-24', start: '19:00', end: '23:00', max: 10, updated_by: 1 })
  assert.equal(listConfigLog(db)[0].action, 'Límite de reservas · 24/12/2026 · 19:00 - 23:00: sin límite → 10')
})

test('days are stored sorted and the same limit updates its maximum without duplicating', () => {
  const db = freshDb()
  save(db, { days: [5, 1, 3] })
  assert.equal((rows(db)[0] as { weekdays: string }).weekdays, '1,3,5')
  assert.deepEqual(save(db, { days: [3, 5, 1], max: 50 }, 2, NOW + 1), { ok: true, changes: 1 })
  assert.deepEqual(rows(db).map((r) => [(r as { max: number }).max, (r as { updated_by: number }).updated_by]), [[50, 2]])
  assert.equal(listConfigLog(db)[0].action, 'Límite de personas · lunes, miércoles, viernes · 20:00 - 22:00: 40 → 50')
  assert.equal(logCount(db), 2)
})

test('saving the same maximum neither writes nor logs; another time slot or kind does create another', () => {
  const db = freshDb()
  save(db)
  assert.deepEqual(save(db, {}, 2, NOW + 5), { ok: true, changes: 0 })
  assert.equal(logCount(db), 1)
  assert.equal((rows(db)[0] as { updated_by: number }).updated_by, 1)
  save(db, { start: '19:00' })
  save(db, { kind: 'reservas' })
  assert.equal(rows(db).length, 3)
})

test('rejections: errors per field and nothing logged', () => {
  const db = freshDb()
  const fields = (over: Record<string, unknown>): Record<string, string> => {
    const res = save(db, over)
    assert.equal(res.ok, false)
    return res.ok ? {} : { error: es(res.error), ...esFields(res.fields) }
  }
  assert.equal(fields({ days: undefined }).scope, 'Elige días de la semana o una fecha, no ambos ni ninguno')
  assert.equal(fields({ date: '2026-12-24' }).scope, 'Elige días de la semana o una fecha, no ambos ni ninguno')
  assert.equal(fields({ days: undefined, date: '2026-10-18' }).date, 'La fecha ya pasó')
  assert.equal(fields({ start: '22:00', end: '20:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(fields({ max: 0 }).max, 'El máximo debe ser mayor que cero')
  assert.equal(fields({ max: 5001 }).max, 'Máximo 5000 personas')
  assert.equal(fields({ max: 1.5 }).error, es(ERR_INVALID_LIMIT))
  assert.deepEqual([rows(db).length, logCount(db)], [0, 0])
  assert.equal(saveLimit(db, null, 1, TODAY).ok, false)
})

test('delete: removes and logs; a nonexistent limit does not log', () => {
  const db = freshDb()
  save(db, { max: 50 })
  assert.deepEqual(deleteLimit(db, 1, 1, NOW + 9), { ok: true, changes: 1 })
  assert.deepEqual(rows(db), [])
  assert.equal(listConfigLog(db)[0].action, 'Límite de personas · lunes a viernes · 20:00 - 22:00: 50 → sin límite')
  assert.deepEqual(deleteLimit(db, 1, 1), { ok: false, error: ERR_NO_LIMIT })
  assert.deepEqual(deleteLimit(db, 'x' as unknown as number, 1), { ok: false, error: ERR_NO_LIMIT })
  assert.equal(logCount(db), 2)
})

test('list: weekly first, then by date, without past ones', () => {
  const db = freshDb()
  save(db, { days: undefined, date: '2026-12-31', start: '20:00', end: '23:00' })
  save(db, { days: undefined, date: '2026-12-24' })
  save(db, { days: [6, 0], start: '13:00', end: '15:00' })
  save(db)
  db.prepare("INSERT INTO capacity_limits (kind, weekdays, date, start, end, max, updated_at, updated_by) VALUES ('personas', NULL, '2026-01-01', '20:00', '22:00', 9, 1, 1)").run()
  const list = listLimits(db, TODAY)
  assert.deepEqual(list.map((l) => l.date ?? l.weekdays!.join(',')), ['0,6', '1,2,3,4,5', '2026-12-24', '2026-12-31'])
  assert.deepEqual(list[0], { id: 3, kind: 'personas', weekdays: [0, 6], date: null, start: '13:00', end: '15:00', max: 40, zoneId: null, zoneName: null, paxMin: null, paxMax: null })
  assert.equal(rows(db).length, 5) // the past one is kept
  assert.deepEqual(listLimits(freshDb(), TODAY), [])
})

// --- checkCapacity ---
const checkCapacity = (db: Db, r: Parameters<typeof rawCheckCapacity>[1]) => {
  const res = rawCheckCapacity(db, r)
  return res && { error: es(res.error) }
}
let seat = 0
const book = (db: Db, o: { type?: string; status?: string; date?: string; time?: string; pax?: number } = {}) => {
  const type = o.type ?? BookingType.reservation
  const status = o.status ?? BookingStatus.upcoming
  const table = status === BookingStatus.seated ? ['1S', '2S', '3S', '6S'][seat++] : '5S'
  return db
    .prepare(
      `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    )
    .run(type, table, o.pax ?? 2, status, o.date ?? FRI, o.time ?? '21:00', type === BookingType.walkIn ? null : 'telefono', type === BookingType.walkIn ? null : 1, status === BookingStatus.upcoming || status === BookingStatus.cancelled ? null : 1, status === BookingStatus.finished ? 2 : null).lastInsertRowid as number
}
const seedDb = () => {
  const db = freshDb()
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  return db
}

test('checkCapacity: sums people from active bookings, excluding cancelled ones and walk-ins', () => {
  const db = seedDb()
  save(db, { max: 10 })
  book(db, { pax: 4 })
  book(db, { pax: 3, status: BookingStatus.seated })
  book(db, { pax: 2, status: BookingStatus.finished })
  book(db, { pax: 50, status: BookingStatus.cancelled }) // not counted
  book(db, { type: BookingType.walkIn, status: BookingStatus.seated, pax: 20 }) // not counted
  book(db, { pax: 30, date: '2026-10-30' }) // another date
  book(db, { pax: 30, time: '23:00' }) // outside the time slot
  assert.equal(checkCapacity(db, { date: FRI, time: '21:00', pax: 1 }), null) // 9 + 1 = 10
  assert.deepEqual(checkCapacity(db, { date: FRI, time: '21:00', pax: 2 }), { error: 'Se alcanzó el límite de 10 personas entre 20:00 y 22:00' })
  assert.equal(checkCapacity(db, { date: FRI, time: '23:00', pax: 5 }), null) // outside the slot
})

test('checkCapacity: the excluded booking does not count against itself', () => {
  const db = seedDb()
  save(db, { max: 10 })
  const id = book(db, { pax: 8 })
  assert.notEqual(checkCapacity(db, { date: FRI, time: '21:00', pax: 5 }), null)
  assert.equal(checkCapacity(db, { date: FRI, time: '21:00', pax: 10, excludeId: id }), null)
  assert.notEqual(checkCapacity(db, { date: FRI, time: '21:00', pax: 11, excludeId: id }), null)
})

test('checkCapacity: bookings limit, specific date limit and several at once', () => {
  const db = seedDb()
  save(db, { kind: 'reservas', max: 2 })
  save(db, { days: undefined, date: FRI, max: 5 }) // people, only that Friday
  book(db, { pax: 2 })
  book(db, { pax: 2 })
  assert.deepEqual(checkCapacity(db, { date: FRI, time: '21:30', pax: 1 }), { error: 'Se alcanzó el límite de 2 reservas entre 20:00 y 22:00' })
  assert.equal(checkCapacity(db, { date: '2026-10-30', time: '21:30', pax: 1 }), null) // another Friday with no bookings
  const solo = seedDb()
  save(solo, { days: undefined, date: FRI, max: 5 })
  book(solo, { pax: 4 })
  assert.deepEqual(checkCapacity(solo, { date: FRI, time: '21:00', pax: 2 }), { error: 'Se alcanzó el límite de 5 personas entre 20:00 y 22:00' })
  assert.equal(checkCapacity(solo, { date: '2026-10-30', time: '21:00', pax: 2 }), null)
})

test('checkCapacity: with no applicable limits there is no rejection', () => {
  const db = seedDb()
  book(db, { pax: 100 })
  assert.equal(checkCapacity(db, { date: FRI, time: '21:00', pax: 100 }), null)
  save(db, { days: [0] }) // Sundays only
  assert.equal(checkCapacity(db, { date: FRI, time: '21:00', pax: 100 }), null)
})
