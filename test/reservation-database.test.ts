import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { DEFAULT_RECORD_FILTERS, RECORD_PAGE_SIZE, type RecordFilters } from '../src/lib/reservation-database.ts'
import { getRecordOptions, listReservationRecords } from '../src/server/reservation-database.ts'
import { BookingStatus, BookingType, Origin } from '../src/lib/stored-values.ts'

type Db = ReturnType<typeof freshDb>
const TODAY = '2026-10-19'

const customer = (db: Db, id: number, name: string, phone: string, extra: { email?: string; birthday?: string } = {}) =>
  db
    .prepare('INSERT INTO customers (id, name, phone, email, birthday, search, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .run(id, name, phone, extra.email ?? null, extra.birthday ?? null, `${name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()} ${phone}${extra.email ? ` ${extra.email}` : ''}`)

let n = 0
type Book = { customer?: number; status?: string; date?: string; time?: string; table?: string; pax?: number; origin?: string; by?: number; type?: string; at?: number }
const book = (db: Db, o: Book = {}) => {
  n++
  const status = o.status ?? BookingStatus.finished
  db.prepare(
    `INSERT INTO bookings (type, table_id, pax, status, date, time, origin, customer_id, seated_at, finished_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    o.type ?? BookingType.reservation,
    o.table ?? '5S',
    o.pax ?? 2,
    status,
    o.date ?? '2026-10-10',
    o.time ?? '20:00',
    o.type === BookingType.walkIn ? null : (o.origin ?? 'telefono'),
    o.type === BookingType.walkIn ? null : (o.customer ?? 1),
    ([BookingStatus.seated, BookingStatus.finished] as BookingStatus[]).includes(status as BookingStatus) ? 1 : null,
    status === BookingStatus.finished ? 2 : null,
    o.by ?? 1,
    o.at ?? 1000 + n,
  )
}
const seed = () => {
  const db = freshDb()
  customer(db, 1, 'Ana Pétest', '3001111111', { email: 'ana@x.co', birthday: '10-25' })
  customer(db, 2, 'Luis Mótest', '3002222222', { birthday: '03-02' })
  return db
}
const list = (db: Db, over: Partial<RecordFilters> = {}) => listReservationRecords(db, { ...DEFAULT_RECORD_FILTERS, ...over }, TODAY)
const ids = (db: Db, over: Partial<RecordFilters> = {}) => list(db, over).items.map((r) => r.id)

test('bookings only: no walk-ins, with cancelled and future ones', () => {
  const db = seed()
  book(db)
  book(db, { status: BookingStatus.cancelled })
  book(db, { status: BookingStatus.upcoming, date: '2026-12-01' })
  book(db, { type: BookingType.walkIn, status: BookingStatus.seated })
  const r = list(db)
  assert.equal(r.total, 3)
  assert.deepEqual(r.items.map((x) => x.status).sort(), [BookingStatus.cancelled, BookingStatus.finished, BookingStatus.upcoming])
})

test('full row of a booking', () => {
  const db = seed()
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (3, 'admin@example.com', 'x')")
  book(db, { date: '2026-10-19', time: '20:00', pax: 4, table: '1J', origin: 'instagram', by: 3, at: 5555 })
  const [row] = list(db).items
  assert.deepEqual(row, {
    id: row.id,
    date: '2026-10-19',
    time: '20:00',
    status: BookingStatus.finished,
    pax: 4,
    zoneName: 'Terraza',
    tableId: '1J',
    origin: 'instagram',
    createdAt: 5555,
    createdBy: 'admin@example.com',
    notes: null,
    customer: { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001111111', email: 'ana@x.co', birthday: '10-25', vip: false, blocked: false },
  })
})

test('null email and birthday arrive as null', () => {
  const db = seed()
  db.exec("INSERT INTO customers (id, name, phone, search, created_at) VALUES (3, 'Sin Datos', '3003333333', 'sin datos', 0)")
  book(db, { customer: 3 })
  const c = list(db).items[0].customer
  assert.deepEqual([c.email, c.birthday], [null, null])
})

test('order: most recent date and time first', () => {
  const db = seed()
  book(db, { date: '2026-10-10', time: '20:00' })
  book(db, { date: '2026-10-12', time: '13:00' })
  book(db, { date: '2026-10-12', time: '21:00' })
  assert.deepEqual(list(db).items.map((r) => `${r.date} ${r.time}`), ['2026-10-12 21:00', '2026-10-12 13:00', '2026-10-10 20:00'])
})

test('pagination of 25 and out-of-range page', () => {
  const db = seed()
  for (let i = 0; i < 60; i++) book(db, { date: `2026-09-${String(1 + (i % 28)).padStart(2, '0')}`, time: `${String(10 + (i % 12)).padStart(2, '0')}:00` })
  const p1 = list(db)
  assert.deepEqual([p1.items.length, p1.total, p1.pages, p1.page, p1.pageSize], [RECORD_PAGE_SIZE, 60, 3, 1, 25])
  assert.equal(list(db, { page: 3 }).items.length, 10)
  assert.equal(list(db, { page: 99 }).page, 3)
  assert.equal(list(db, { page: 2 }).items[0].id !== p1.items[0].id, true)
  const empty = list(freshDb())
  assert.deepEqual([empty.items, empty.total, empty.pages, empty.page], [[], 0, 1, 1])
})

test('search by name without accents, phone and email', () => {
  const db = seed()
  book(db, { customer: 1 })
  book(db, { customer: 2 })
  const names = (q: string) => list(db, { q }).items.map((r) => r.customer.name)
  assert.deepEqual(names('petest'), ['Ana Pétest'])
  assert.deepEqual(names('MOTEST'), ['Luis Mótest'])
  assert.deepEqual(names('300 222'), ['Luis Mótest'])
  assert.deepEqual(names('ana@'), ['Ana Pétest'])
  assert.deepEqual(names('zzz'), [])
  assert.equal(list(db, { q: '%' }).total, 0) // the wildcard is escaped
})

test('date filter includes the ends', () => {
  const db = seed()
  for (const d of ['2026-09-30', '2026-10-01', '2026-10-15', '2026-10-16']) book(db, { date: d })
  const dates = (o: Partial<RecordFilters>) => list(db, o).items.map((r) => r.date).sort()
  assert.deepEqual(dates({ from: '2026-10-01', to: '2026-10-15' }), ['2026-10-01', '2026-10-15'])
  assert.deepEqual(dates({ from: '2026-10-15' }), ['2026-10-15', '2026-10-16'])
  assert.deepEqual(dates({ to: '2026-09-30' }), ['2026-09-30'])
})

test('status, zone, table, origin and people', () => {
  const db = seed()
  book(db, { status: BookingStatus.cancelled, table: '1S', origin: 'web', pax: 2 }) // 1: Salón Principal
  book(db, { status: BookingStatus.upcoming, table: '1B', origin: 'instagram', pax: 4 }) // 2: Segundo Piso
  book(db, { table: '1J', origin: 'instagram', pax: 6 }) // 3: Terraza
  book(db, { table: '2J', origin: 'google', pax: 8 }) // 4: Terraza
  const f = (o: Partial<RecordFilters>) => ids(db, o).sort()
  const first = ids(db).sort()[0]
  const at = (i: number) => first + i
  assert.deepEqual(f({ status: 'cancelled' }), [at(0)])
  assert.deepEqual(f({ status: 'upcoming' }), [at(1)])
  assert.deepEqual(f({ zone: 3 }), [at(2), at(3)])
  assert.deepEqual(f({ table: '2J' }), [at(3)])
  assert.deepEqual(f({ origin: 'instagram' }), [at(1), at(2)])
  assert.deepEqual(f({ min: 4, max: 6 }), [at(1), at(2)])
  assert.deepEqual(f({ min: 8 }), [at(3)])
  assert.deepEqual(f({ max: 2 }), [at(0)])
})

test('customer\'s birthday in the current month', () => {
  const db = seed()
  book(db, { customer: 1 }) // October
  book(db, { customer: 2 }) // March
  assert.deepEqual(list(db, { birthday: true }).items.map((r) => r.customer.name), ['Ana Pétest'])
})

test('combination of criteria', () => {
  const db = seed()
  book(db, { customer: 1, status: BookingStatus.finished, origin: 'web' })
  book(db, { customer: 1, status: BookingStatus.cancelled, origin: 'web' })
  book(db, { customer: 1, status: BookingStatus.finished, origin: Origin.phone })
  book(db, { customer: 2, status: BookingStatus.finished, origin: 'web' })
  const r = list(db, { q: 'ana', status: 'finished', origin: 'web' })
  assert.equal(r.total, 1)
  assert.equal(r.items[0].customer.name, 'Ana Pétest')
})

test('table from another zone gives no results', () => {
  const db = seed()
  book(db, { table: '1J' }) // Terraza
  assert.equal(list(db, { zone: 1, table: '1J' }).total, 0)
  assert.equal(list(db, { zone: 3, table: '1J' }).total, 1)
})

test('selector options: zones and tables with their zone', () => {
  const o = getRecordOptions(freshDb())
  assert.deepEqual(o.zones.map((z) => z.name), ['Salón Principal', 'Segundo Piso', 'Terraza'])
  assert.deepEqual(o.tables.find((t) => t.id === '1J'), { id: '1J', zoneId: 3 })
  assert.ok(o.tables.length >= 30)
})
