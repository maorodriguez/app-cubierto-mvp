import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCalendarEvent, getCalendarEvents, updateCalendarEvent } from '../src/server/calendar-events.ts'
import { ERR_FORBIDDEN, authorizedContext } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { addDays } from '../src/lib/dates.ts'
import type { EventsCriteria } from '../src/lib/route-search.ts'
import { es, esFields, freshDb, tenantDb } from './helpers.ts'

const TODAY = '2026-10-19'
const form = (patch: object = {}) => ({ name: 'Cena', date: '2026-10-25', start: '19:00', end: '21:00', capacity: '', price: '', description: '', active: true, ...patch })
type Db = ReturnType<typeof freshDb>
const create = (db: Db, patch: object = {}, userId = 1, today = TODAY) => createCalendarEvent(db, form(patch), userId, today, 1000)
const made = (db: Db, patch: object = {}) => {
  const res = create(db, patch)
  assert.ok(res.ok, JSON.stringify(res))
  return res.event
}
const update = (db: Db, id: number, version: number, patch: object = {}, userId = 1, today = TODAY) => updateCalendarEvent(db, id, version, form(patch), userId, today, 2000)
const read = (db: Db, criteria: EventsCriteria = {}, today = TODAY, now = '12:00') => getCalendarEvents(db, criteria, today, now)
const names = (list: { name: string }[]) => list.map((e) => e.name)
const rows = (db: Db) => db.prepare('SELECT * FROM calendar_events ORDER BY id').all() as Record<string, unknown>[]
const error = (res: ReturnType<typeof create>) => (res.ok ? '' : es(res.error))

test('a valid create stores its author; an invalid one stores nothing', () => {
  const db = freshDb()
  made(db, { capacity: '40', price: ' Preventa ' })
  assert.deepEqual(
    rows(db).map((r) => [r.name, r.name_key, r.capacity, r.price, r.description, r.created_at, r.created_by, r.updated_at, r.updated_by, r.version]),
    [['Cena', 'cena', 40, 'Preventa', null, 1000, 1, null, null, 1]],
  )
  const bad = create(db, { name: '', date: '2026-10-01' })
  assert.ok(!bad.ok)
  assert.deepEqual(esFields(!bad.ok ? bad.fields : {}), { name: 'Escribe el nombre', date: 'La fecha ya pasó' })
  assert.equal(rows(db).length, 1)
})

test('the same name, date and start is rejected on the name, also when the first one is inactive', () => {
  const db = freshDb()
  made(db, { name: 'Cumpleaños', active: false })
  const again = create(db, { name: ' cumpleanos ' })
  assert.ok(!again.ok)
  assert.equal(es(!again.ok ? again.fields?.name : null), 'Ya existe un evento con ese nombre, fecha y hora de inicio')
  assert.equal(rows(db).length, 1)
  made(db, { name: 'Cumpleaños', start: '12:00' })
})

test('a retry from the same form never adds a second event, even when name, date or start changed in between', () => {
  const db = freshDb()
  const first = made(db, { requestKey: 'k1' })
  const same = made(db, { requestKey: 'k1' })
  assert.deepEqual(same, first)
  const changed = made(db, { requestKey: 'k1', name: 'Cena de gala', date: '2026-10-26', start: '20:00' })
  assert.equal(changed.id, first.id)
  assert.deepEqual(rows(db).map((r) => [r.name, r.date, r.start, r.version]), [['Cena de gala', '2026-10-26', '20:00', 2]])
  // someone changed it since: the retry is a conflict, not an overwrite
  assert.match(error(create(db, { requestKey: 'k1', name: 'Otra' })), /cambió mientras/)
  assert.equal(rows(db).length, 1)
  // another form, and another user's form with the same key, are different events
  made(db, { requestKey: 'k2' })
  assert.ok(create(db, { requestKey: 'k1', name: 'De B' }, 2).ok)
  assert.equal(rows(db).length, 3)
})

test('deactivating and activating are a normal save', () => {
  const db = freshDb()
  const e = made(db)
  assert.ok(update(db, e.id, 1, { active: false }).ok)
  assert.equal(read(db, { date: e.date }).events[0].active, false)
  assert.ok(update(db, e.id, 2, { active: true }).ok)
  assert.equal(read(db, { date: e.date }).events[0].active, true)
  assert.deepEqual(rows(db).map((r) => [r.version, r.updated_by, r.updated_at]), [[3, 1, 2000]])
})

test('two edits from the same version: the second is refused without blaming another person', () => {
  const db = freshDb()
  const e = made(db)
  assert.ok(update(db, e.id, 1, { name: 'De A' }).ok)
  for (const user of [1, 2]) {
    const second = update(db, e.id, 1, { name: 'De B' }, user)
    assert.match(error(second), /^Este evento cambió/)
    assert.doesNotMatch(error(second), /persona/)
  }
  assert.equal(rows(db)[0].name, 'De A')
})

test('the same edit sent twice succeeds and writes nothing, also once its date has passed', () => {
  const db = freshDb()
  const e = made(db)
  assert.ok(update(db, e.id, 1, { name: 'Nuevo' }).ok)
  const again = update(db, e.id, 1, { name: 'Nuevo' }, 2, '2027-01-01')
  assert.ok(again.ok)
  assert.deepEqual(rows(db).map((r) => [r.version, r.updated_by]), [[2, 1]])
})

test('the order of the checks', () => {
  const db = freshDb()
  const e = made(db)
  made(db, { name: 'Otro' })
  // 1. fields before existence; 2. existence
  assert.match(error(update(db, 999, 1, { name: '' })), /Revisa/)
  assert.equal(error(update(db, 999, 1, { date: '2020-01-01' })), 'El evento no existe')
  // 4. version before the past date: B moved a past event while A edits it with the old date
  const moved = update(db, e.id, 1, { date: '2026-11-30' }, 2, '2026-10-30')
  assert.ok(moved.ok)
  assert.match(error(update(db, e.id, 1, { description: 'x' }, 1, '2026-10-30')), /cambió/)
  // 5. past date before 6. repeated event
  const past = update(db, e.id, 2, { name: 'Otro' }, 1, '2026-10-30')
  assert.equal(es(!past.ok ? past.fields?.date : null), 'La fecha ya pasó')
  const dup = update(db, e.id, 2, { name: 'Otro' })
  assert.match(es(!dup.ok ? dup.fields?.name : null), /Ya existe/)
  // a past event can be edited while its date stays
  assert.ok(update(db, e.id, 2, { date: '2026-11-30', price: 'x' }, 1, '2027-06-01').ok)
})

test('month counts, the day list in order and the events the filter hides', () => {
  const db = freshDb()
  made(db, { name: 'Zeta', start: '12:00', end: '13:00' })
  made(db, { name: 'Beta' })
  made(db, { name: 'Alfa', active: false })
  made(db, { name: 'Solo', date: '2026-10-28', active: false })
  made(db, { name: 'Otro mes', date: '2026-11-02' })
  const all = read(db, { date: '2026-10-25' })
  assert.deepEqual(all.counts, { '2026-10-25': 3, '2026-10-28': 1 })
  assert.deepEqual(names(all.events), ['Zeta', 'Alfa', 'Beta'])
  assert.equal(all.hidden, 0)
  const active = read(db, { date: '2026-10-25', status: 'active' })
  assert.deepEqual([active.counts, names(active.events), active.hidden], [{ '2026-10-25': 2 }, ['Zeta', 'Beta'], 1])
  const inactive = read(db, { date: '2026-10-25', status: 'inactive' })
  assert.deepEqual([inactive.counts, names(inactive.events), inactive.hidden], [{ '2026-10-25': 1, '2026-10-28': 1 }, ['Alfa'], 2])
  assert.equal(read(db, { date: '2026-10-28', status: 'inactive' }).hidden, 0)
  assert.deepEqual([read(db, { status: 'active' }).hidden, read(db).date], [0, TODAY]) // a day without events
})

test('search: accents, a literal %, only spaces, order and pages', () => {
  const db = freshDb()
  made(db, { name: 'Cumpleaños de Ana', date: '2026-10-19' })
  made(db, { name: 'Descuento 20%', date: '2026-10-20' })
  made(db, { name: 'Descuento 200', date: '2026-10-21' })
  assert.deepEqual(names(read(db, { q: 'CUMPLEANOS' }).results!.items), ['Cumpleaños de Ana'])
  assert.deepEqual(names(read(db, { q: '20%' }).results!.items), ['Descuento 20%'])
  assert.equal(read(db, { q: '   ' }).results, null)
  assert.deepEqual(read(db, { q: 'cumple' }).events, [])
  for (let i = 0; i < 30; i++) create(db, { name: `Ciclo ${i}`, date: addDays(TODAY, i - 10) }, 1, '2026-01-01')
  const first = read(db, { q: 'ciclo' }).results!
  assert.deepEqual([first.total, first.pages, first.items.length], [30, 2, 25])
  assert.deepEqual(first.items.slice(0, 2).map((e) => e.date), [TODAY, addDays(TODAY, 1)])
  assert.deepEqual(first.items.slice(19, 22).map((e) => e.date), [addDays(TODAY, 19), addDays(TODAY, -1), addDays(TODAY, -2)])
  const last = read(db, { q: 'ciclo', page: 9 }).results!
  assert.deepEqual([last.page, last.items.length, last.items.at(-1)!.date], [2, 5, addDays(TODAY, -10)])
})

test('"Próximos": active events that have not ended, at most 10, whatever the search, filter or day', () => {
  const db = freshDb()
  made(db, { name: 'Terminado', date: TODAY, start: '09:00', end: '12:00' })
  made(db, { name: 'En curso', date: TODAY, start: '11:00', end: '12:01' })
  made(db, { name: 'Inactivo', date: TODAY, start: '18:00', end: '19:00', active: false })
  for (let i = 1; i <= 12; i++) made(db, { name: `Dia ${i}`, date: addDays(TODAY, i) })
  const upcoming = names(read(db, { q: 'dia', status: 'inactive', date: '2026-12-01' }).upcoming)
  assert.deepEqual(upcoming, ['En curso', 'Dia 1', 'Dia 2', 'Dia 3', 'Dia 4', 'Dia 5', 'Dia 6', 'Dia 7', 'Dia 8', 'Dia 9'])
})

test('"Próximos": nearest first, by date and then start, whatever the order they were created in', () => {
  const db = freshDb()
  made(db, { name: 'Pasado mañana', date: addDays(TODAY, 2) })
  made(db, { name: 'Mañana noche', date: addDays(TODAY, 1), start: '20:00', end: '22:00' })
  made(db, { name: 'Hoy', date: TODAY })
  made(db, { name: 'Mañana tarde', date: addDays(TODAY, 1), start: '15:00', end: '16:00' })
  assert.deepEqual(names(read(db).upcoming), ['Hoy', 'Mañana tarde', 'Mañana noche', 'Pasado mañana'])
})

test('a host and a missing session are rejected for the three operations, and two restaurants do not share events', () => {
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }
  const tenant = (name: string) => {
    const t = createTenant(platform, { name, adminEmail: `admin@${name}.co`, adminPassword: 'secreto123' }, cfg)
    assert.ok(t.ok)
    return { id: t.ok ? t.tenant.id : 0, db: tenantDb(platform, t.ok ? t.tenant.id : 0)! }
  }
  const [a, b] = [tenant('alfa'), tenant('beta')]
  const host = createUser(platform, a.id, a.db, { email: 'host@alfa.co', password: 'clave12345', role: 'host' })
  assert.ok(host.ok)
  const token = createSessionToken(host.ok ? host.user.id : 0, a.id)
  for (const op of ['getCalendarEvents', 'createCalendarEvent', 'updateCalendarEvent'] as const) {
    assert.throws(() => authorizedContext(platform, token, op), new RegExp(ERR_FORBIDDEN))
    assert.throws(() => authorizedContext(platform, undefined, op), new RegExp(ERR_UNAUTHENTICATED))
  }
  assert.equal(rows(a.db).length, 0)
  made(a.db, { date: TODAY })
  assert.equal(read(a.db).events.length, 1)
  assert.deepEqual([read(b.db).events.length, read(b.db).upcoming.length, read(b.db).counts], [0, 0, {}])
})

test('a request key that is not a short text is ignored, not stored', () => {
  const db = freshDb()
  made(db, { requestKey: 'k'.repeat(65) })
  made(db, { requestKey: 5, name: 'Otra' })
  assert.deepEqual(rows(db).map((r) => r.request_key), [null, null])
})
