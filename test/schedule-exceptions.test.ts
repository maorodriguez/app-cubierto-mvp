import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields } from './helpers.ts'
import { ERR_INVALID_EXCEPTION, ERR_NO_EXCEPTION, deleteException, getRules, listExceptions, saveException } from '../src/server/availability.ts'
import { listConfigLog } from '../src/server/tracking.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TODAY = '2026-10-19'
const NOW = 1_700_000_000_000

const save = (db: Db, over: Record<string, unknown> = {}, by = 1, now = NOW) => saveException(db, { date: '2026-12-24', mode: 'closed', reason: 'Nochebuena', ...over }, by, TODAY, now)
const rows = (db: Db) => db.prepare('SELECT date, open, start, end, reason, updated_by FROM schedule_exceptions ORDER BY date').all().map((r) => ({ ...r }))
const logCount = (db: Db) => (db.prepare('SELECT COUNT(*) AS n FROM config_log').get() as { n: number }).n

test('create: saves the exception with its user and records the change as schedule', () => {
  const db = freshDb()
  assert.deepEqual(save(db), { ok: true, changes: 1 })
  assert.deepEqual(rows(db), [{ date: '2026-12-24', open: 0, start: null, end: null, reason: 'Nochebuena', updated_by: 1 }])
  const [entry] = listConfigLog(db)
  assert.deepEqual([entry.kind, entry.action, entry.user, entry.at], ['horario', 'Excepción de horario · 24/12/2026: sin excepción → cerrado (Nochebuena)', 'a@x.co', NOW])
})

test('opening with another schedule and replacing the same date: a single row and the change recorded', () => {
  const db = freshDb()
  save(db)
  assert.deepEqual(save(db, { mode: 'open', start: '12:00', end: '16:00', reason: undefined }, 2, NOW + 1), { ok: true, changes: 1 })
  assert.deepEqual(rows(db), [{ date: '2026-12-24', open: 1, start: '12:00', end: '16:00', reason: null, updated_by: 2 }])
  assert.equal(listConfigLog(db)[0].action, 'Excepción de horario · 24/12/2026: cerrado (Nochebuena) → 12:00 - 16:00')
  assert.equal(logCount(db), 2)
})

test('saving the same thing neither writes nor records; changing only the reason does', () => {
  const db = freshDb()
  save(db)
  assert.deepEqual(save(db, {}, 2, NOW + 5), { ok: true, changes: 0 })
  assert.equal(logCount(db), 1)
  assert.equal((rows(db)[0] as { updated_by: number }).updated_by, 1) // did not touch the row
  assert.deepEqual(save(db, { reason: 'Navidad' }), { ok: true, changes: 1 })
  assert.equal(logCount(db), 2)
})

test('rejections: errors per field and nothing recorded', () => {
  const db = freshDb()
  const fields = (over: Record<string, unknown>): Record<string, string> => {
    const res = save(db, over)
    assert.equal(res.ok, false)
    return res.ok ? {} : { error: es(res.error), ...esFields(res.fields) }
  }
  assert.deepEqual(fields({ date: '2026-10-18' }), { error: es(ERR_INVALID_EXCEPTION), date: 'La fecha ya pasó' })
  assert.deepEqual(fields({ date: '2026-02-30' }), { error: es(ERR_INVALID_EXCEPTION), date: 'Elige una fecha válida' })
  assert.deepEqual(fields({ date: '2029-01-01' }), { error: es(ERR_INVALID_EXCEPTION), date: 'Máximo dos años de anticipación' })
  assert.equal(fields({ mode: 'open', start: '16:00', end: '12:00' }).start, 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(fields({ mode: 'open', start: 'x', end: '12:00' }).start, 'Usa el formato HH:MM')
  assert.equal(fields({ reason: 'a'.repeat(101) }).reason, 'Máximo 100 caracteres')
  assert.equal(fields({ mode: 'raro' }).error, es(ERR_INVALID_EXCEPTION))
  assert.deepEqual([rows(db).length, logCount(db)], [0, 0])
  assert.equal(saveException(db, null, 1, TODAY).ok, false)
})

test('today is a valid date', () => {
  const db = freshDb()
  assert.equal(save(db, { date: TODAY }).ok, true)
})

test('delete: removes, records and returns to the weekly schedule; a nonexistent date does not record', () => {
  const db = freshDb()
  save(db, { mode: 'open', start: '12:00', end: '16:00', reason: undefined })
  assert.deepEqual(deleteException(db, '2026-12-24', 1, NOW + 9), { ok: true, changes: 1 })
  assert.deepEqual(rows(db), [])
  assert.equal(listConfigLog(db)[0].action, 'Excepción de horario · 24/12/2026: 12:00 - 16:00 → sin excepción')
  assert.deepEqual(deleteException(db, '2026-12-24', 1), { ok: false, error: ERR_NO_EXCEPTION })
  assert.deepEqual(deleteException(db, 'basura', 1), { ok: false, error: ERR_NO_EXCEPTION })
  assert.equal(logCount(db), 2)
  assert.deepEqual(getRules(db, TODAY).exceptions, {})
})

test('list: from today onward, sorted and without past ones', () => {
  const db = freshDb()
  save(db, { date: '2026-12-31', reason: 'Fin de año' })
  save(db, { date: '2026-12-24' })
  save(db, { date: TODAY, mode: 'open', start: '12:00', end: '15:00', reason: undefined })
  // a past one: inserted directly because the server does not allow creating them
  db.prepare("INSERT INTO schedule_exceptions (date, open, start, end, reason, updated_at, updated_by) VALUES ('2026-01-01', 0, NULL, NULL, 'Año nuevo', 1, 1)").run()
  const list = listExceptions(db, TODAY)
  assert.deepEqual(list.map((e) => e.date), [TODAY, '2026-12-24', '2026-12-31'])
  assert.deepEqual(list[0], { date: TODAY, open: true, start: '12:00', end: '15:00', reason: null, upcoming: 0 })
  assert.deepEqual([list[1].open, list[1].reason], [false, 'Nochebuena'])
  assert.equal(rows(db).length, 4) // the past one is kept
  assert.deepEqual(listExceptions(freshDb(), TODAY), [])
})

test('list: counts only upcoming bookings for that date', () => {
  const db = freshDb()
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (1, 'Ana', '3001', 'ana 3001', 0)")
  save(db)
  let seat = 0 // a single active occupancy per table
  const book = (type: string, status: string, date: string) =>
    db
      .prepare(
        `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, created_by, created_at)
         VALUES (?, ?, 2, ?, ?, '20:00', ?, ?, ?, ?, 1, 1)`,
      )
      .run(type, status === BookingStatus.seated ? ['1S', '2S', '3S'][seat++] : '5S', status, date, type === BookingType.walkIn ? null : 'telefono', type === BookingType.walkIn ? null : 1, status === BookingStatus.upcoming || status === BookingStatus.cancelled ? null : 1, status === BookingStatus.finished ? 2 : null)
  for (let i = 0; i < 3; i++) book('reserva', BookingStatus.upcoming, '2026-12-24')
  book('reserva', BookingStatus.cancelled, '2026-12-24')
  book('reserva', BookingStatus.seated, '2026-12-24')
  book('reserva', BookingStatus.finished, '2026-12-24')
  book('walkin', BookingStatus.seated, '2026-12-24')
  book('reserva', BookingStatus.upcoming, '2026-12-25')
  assert.equal(listExceptions(db, TODAY)[0].upcoming, 3)
})

test('getRules: only loads exceptions from today onward', () => {
  const db = freshDb()
  save(db)
  db.prepare("INSERT INTO schedule_exceptions (date, open, start, end, reason, updated_at, updated_by) VALUES ('2026-01-01', 0, NULL, NULL, NULL, 1, 1)").run()
  assert.deepEqual(Object.keys(getRules(db, TODAY).exceptions), ['2026-12-24'])
  assert.deepEqual(getRules(db, TODAY).exceptions['2026-12-24'], { open: false, reason: 'Nochebuena' })
  assert.deepEqual(getRules(db, '2027-01-01').exceptions, {})
  assert.deepEqual(getRules(db).exceptions, {}) // without a date they are not loaded
})
