import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freshDb, tenantDb } from './helpers.ts'
import './api-harness.ts'
import { load, reactFakes, text, type Element } from './load-component.ts'
import { ERR_FORBIDDEN } from '../src/server/access.ts'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { createUser } from '../src/server/tenant-users.ts'
import { msg, tr, type Locale } from '../src/i18n/core.ts'
import { formatDateTime } from '../src/i18n/format.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'
import { getRules, readStamps, saveRules, saveSchedule } from '../src/server/availability.ts'
import { listRotationRules, saveRotationRule } from '../src/server/rotation-rules.ts'
import { listZoneHours, saveZoneHours } from '../src/server/zone-hours.ts'

type Db = ReturnType<typeof freshDb>
const FIRST = Date.UTC(2026, 9, 20, 15, 0)
const LATER = Date.UTC(2026, 9, 21, 15, 0)
const EVEN_LATER = Date.UTC(2026, 9, 22, 15, 0)
const ONE = { at: FIRST, by: 'a@x.co' }
const TWO = { at: LATER, by: 'b@x.co' }
const MONDAY = 1
const TUESDAY = 2

const week = (tuesdayEnd: string | null) => ({
  kind: ScheduleKind.service,
  days: [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
    weekday === MONDAY ? { weekday, mode: 'open', start: '12:00', end: '22:00' }
    : weekday === TUESDAY && tuesdayEnd ? { weekday, mode: 'open', start: '12:00', end: tuesdayEnd }
    : { weekday, mode: 'none' },
  ),
})
const rules = (over: object = {}) => ({ rotationMinutes: 90, anticipationMinutes: 60, maxAdvanceDays: 30, ...over })
const rotation = (minutes: number) => ({ zoneId: null, paxMin: 6, paxMax: null, days: [], minutes })
const interval = { zoneId: 3, days: [6], start: '12:00', end: '16:00' }
const ok = (res: { ok: boolean }) => assert.ok(res.ok, JSON.stringify(res))

// One row of each of the five kinds, saved by user 1.
function full(): Db {
  const db = freshDb()
  ok(saveSchedule(db, week('22:00'), 1, FIRST))
  ok(saveSchedule(db, { ...week('22:00'), kind: ScheduleKind.bookings }, 1, FIRST))
  ok(saveRules(db, rules(), 1, FIRST))
  ok(saveRotationRule(db, rotation(150), 1, FIRST))
  ok(saveZoneHours(db, interval, 1, FIRST))
  return db
}

test('each stored row shows its own last save; saving the same again moves nothing', () => {
  const db = full()
  for (let i = 0; i < 2; i++) {
    const at = i === 0 ? LATER : EVEN_LATER // the second round repeats the values of the first
    ok(saveSchedule(db, week('23:00'), 2, at))
    ok(saveRules(db, rules({ rotationMinutes: 100 }), 2, at))
    ok(saveRotationRule(db, rotation(180), 2, at))
    ok(saveZoneHours(db, interval, 2, at))
    const stamps = readStamps(db)
    assert.deepEqual([stamps.service[MONDAY], stamps.service[TUESDAY], stamps.bookings[MONDAY]], [ONE, TWO, ONE])
    assert.deepEqual([stamps.rules.rotationMinutes, stamps.rules.anticipationMinutes, stamps.rules.maxAdvanceDays], [TWO, ONE, ONE])
    assert.deepEqual(listRotationRules(db).map((r) => r.stamp), [TWO])
    assert.deepEqual(listZoneHours(db).map((r) => r.stamp), [ONE]) // intervals are never updated: always the creation
  }
})

test('no stored row, no stamp: empty database, a day back to undefined, maximum days emptied', () => {
  const db = freshDb()
  assert.deepEqual(readStamps(db), { service: {}, bookings: {}, rules: {} })
  ok(saveSchedule(db, week('22:00'), 1, FIRST))
  ok(saveRules(db, rules(), 1, FIRST))
  ok(saveSchedule(db, week(null), 2, LATER))
  ok(saveRules(db, rules({ maxAdvanceDays: null }), 2, LATER))
  const stamps = readStamps(db)
  assert.deepEqual(Object.keys(stamps.service), [String(MONDAY)])
  assert.equal(stamps.rules.maxAdvanceDays, undefined)
})

test('a deleted or deactivated author keeps showing their email on the five kinds of row', () => {
  for (const change of ['deleted_at = 1', 'active = 0']) {
    const db = full()
    db.exec(`UPDATE users SET ${change} WHERE id = 1`)
    const stamps = readStamps(db)
    const five = [stamps.service[MONDAY], stamps.bookings[MONDAY], stamps.rules.rotationMinutes, listRotationRules(db)[0]?.stamp, listZoneHours(db)[0]?.stamp]
    assert.deepEqual(five, [ONE, ONE, ONE, ONE, ONE], change)
  }
})

// ---- Component ----

const render = async (name: 'LastChange' | 'LastChangeHeading', props: object, locale: Locale = 'en') => {
  const useT = () => ({ t: (key: any) => tr(locale, msg(key)), fmt: { dateTime: (ms: number, tz: string) => formatDateTime(locale, ms, tz) } })
  const mod = await load<Record<string, (p: object) => any>>('src/components/last-change.tsx', [name], { useT })
  return mod[name](props)
}
const parts = (e: Element) => (e.props.children as Element[]).map(text)

test('a stamp is three separate elements, dated in the restaurant\'s time zone, in both languages', async () => {
  // 03:30 UTC on the 22nd is still 22:30 on the 21st in Bogota.
  const stamp = { at: Date.UTC(2026, 9, 22, 3, 30), by: 'ana@example.com' }
  const props = { stamp, timezone: 'America/Bogota' }
  assert.deepEqual(parts(await render('LastChange', props, 'es')), ['Creación/Modificación', '21/10/2026 22:30', 'ana@example.com'])
  assert.deepEqual(parts(await render('LastChange', props, 'en')), ['Created/Modified', '10/21/2026 22:30', 'ana@example.com'])
})

test('a row without a stamp renders nothing', async () => {
  assert.equal(await render('LastChange', { stamp: undefined, timezone: 'America/Bogota' }), null)
})

test('the column heading names the stamps once: the label of each row is screen-reader only there, the heading is hidden from it', async () => {
  const props = { stamp: ONE, timezone: 'America/Bogota' }
  const label = async (column: boolean) => (await render('LastChange', { ...props, column })).props.children[0].props.className
  assert.equal(await label(true), 'lg:sr-only')
  assert.equal(await label(false), undefined)
  assert.equal((await render('LastChangeHeading', {})).props['aria-hidden'], 'true')
})

test('the column heading is as wide as the stamps\' column, shows from lg on and takes the list\'s margin', async () => {
  const classes = (await render('LastChangeHeading', { className: 'mr-4' })).props.className.split(' ')
  // w-60 is the 15rem column of the rows; below lg each row names its own stamp.
  for (const c of ['ml-auto', 'hidden', 'w-60', 'lg:block', 'mr-4']) assert.ok(classes.includes(c), c)
  // In the lists with a delete button, the margin is that 6rem column and the 0.5rem gap.
  for (const file of ['rotation-rules-editor', 'zone-hours-editor']) {
    const source = readFileSync(`src/components/config/${file}.tsx`, 'utf8')
    assert.match(source, /<LastChangeHeading className="mr-\[6\.5rem\]" \/>/, file)
    assert.match(source, /gap-2 py-[23] lg:grid-cols-\[minmax\(0,1fr\)_15rem_6rem\]/, file)
  }
})

test('the schedule column exists only once something was saved', async () => {
  const { LastChangeHeading } = await load<any>('src/components/last-change.tsx', ['LastChangeHeading'], {})
  const mod = await load<any>('src/components/config/schedule-editor.tsx', ['ScheduleEditor'], {
    LastChangeHeading,
    useT: () => ({ t: String, tr: String, trFields: () => ({}), weekday: String }),
    useRouter: () => ({}),
    useState: (init: unknown) => [typeof init === 'function' ? init() : init, () => {}],
  })
  const tree = (stamps: object) => JSON.stringify(mod.ScheduleEditor({ kind: ScheduleKind.service, title: '', description: '', week: {}, stamps, timezone: 'UTC' }), (_k, v) => (typeof v === 'function' ? v.name : v))
  assert.doesNotMatch(tree({}), /LastChangeHeading|15rem/)
  assert.match(tree({ [MONDAY]: ONE }), /LastChangeHeading/)
  assert.match(tree({ [MONDAY]: ONE }), /15rem/)
})

test('the email is cut to one line from lg on, whole in its title, and wraps below', async () => {
  const line = await render('LastChange', { stamp: ONE, timezone: 'UTC', column: true })
  const email = line.props.children[2]
  assert.equal(email.props.title, ONE.by)
  for (const c of ['min-w-0', 'wrap-anywhere', 'lg:truncate']) assert.ok(email.props.className.split(' ').includes(c), c)
})

// ---- Editors and route: each row gets its own stamp ----

const LastChange = () => null
const LastChangeHeading = () => null
const Field = () => null
const all = (node: unknown, type: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, type))
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const e = node as Element
  return [...(e.type === type ? [e] : []), ...all(e.props.children, type)]
}
const stampsOf = (page: unknown) => all(page, LastChange).map((e) => e.props.stamp)

// Mounts one editor; calling the result again with new props re-renders it keeping its state, as after router.invalidate().
async function editor(file: string, name: string) {
  const react = reactFakes()
  const mod = await load<any>(`src/components/config/${file}.tsx`, [name], {
    ...react.fakes,
    LastChange,
    LastChangeHeading,
    Field,
    useT: () => ({ t: String, tr: String, trFields: () => ({}), weekday: String }),
    useRouter: () => ({}),
  })
  return (props: object) => react.mount<any>(() => mod[name]({ timezone: 'America/Bogota', ...props })).current
}
const zones = [{ id: 3, name: 'Salón' }]

test('schedules: each day gets its own stamp, read again from the props after a save', async () => {
  const page = await editor('schedule-editor', 'ScheduleEditor')
  const props = { kind: ScheduleKind.service, title: '', description: '', week: {} }
  const monFirst = (stamps: object) => stampsOf(page({ ...props, stamps }))
  assert.deepEqual(monFirst({ [MONDAY]: ONE, 0: TWO }), [ONE, undefined, undefined, undefined, undefined, undefined, TWO])
  assert.deepEqual(monFirst({ [MONDAY]: TWO }).slice(0, 2), [TWO, undefined])
  assert.ok(all(page({ ...props, stamps: {} }), LastChange).every((e) => e.props.timezone === 'America/Bogota'))
})

test('turnover values: each gets its own stamp outside the field label, read again after a save', async () => {
  const page = await editor('rules-editor', 'RulesEditor')
  const values = { rotationMinutes: 90, anticipationMinutes: 60, maxAdvanceDays: 30 }
  const first = page({ rules: values, stamps: { rotationMinutes: ONE, maxAdvanceDays: TWO } })
  assert.deepEqual(stampsOf(first), [ONE, undefined, TWO])
  assert.ok(all(first, LastChange).every((e) => e.props.timezone === 'America/Bogota'))
  assert.equal(all(first, Field).length, 3)
  assert.equal(all(all(first, Field), LastChange).length, 0)
  assert.deepEqual(stampsOf(page({ rules: values, stamps: { anticipationMinutes: TWO } })), [undefined, TWO, undefined])
})

test('rotation rules and zone intervals: a stamp per row under one heading, neither on an empty list', async () => {
  const row = (id: number, stamp: object) => ({ id, zoneId: 3, zoneName: 'Salón', paxMin: id + 1, paxMax: null, weekdays: [1], minutes: 90, start: '12:00', end: '16:00', stamp })
  const items = [row(1, ONE), row(2, TWO)]
  const weekdaysNull = items.map((r) => ({ ...r, weekdays: null }))
  for (const [file, name, rows] of [['rotation-rules-editor', 'RotationRulesEditor', weekdaysNull], ['zone-hours-editor', 'ZoneHoursEditor', items]] as const) {
    const page = await editor(file, name)
    const full = page({ items: rows, zones })
    assert.deepEqual(stampsOf(full), [ONE, TWO], name)
    assert.ok(all(full, LastChange).every((e) => e.props.timezone === 'America/Bogota' && e.props.column), name)
    assert.equal(all(full, LastChangeHeading).length, 1, name)
    const empty = page({ items: [], zones })
    assert.equal(all(empty, LastChangeHeading).length + all(empty, LastChange).length, 0, name)
  }
})

test('the settings page hands each editor its own stamps and the restaurant\'s time zone', async () => {
  const ScheduleEditor = () => null
  const RulesEditor = () => null
  const RotationRulesEditor = () => null
  const ZoneHoursEditor = () => null
  const ExceptionsEditor = () => null
  const LimitsEditor = () => null
  const stamps = { service: { 1: ONE }, bookings: { 2: TWO }, rules: { rotationMinutes: ONE } }
  const data = { tab: 'information', rules: { stamps, timezone: 'America/Lima' }, exceptions: { version: 'exceptions-1' }, limits: { version: 'limits-1' }, zoneHours: {}, rotation: {} }
  const { Route } = await load<any>('src/routes/_app.settings.tsx', ['Route'], {
    createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => data }),
    guard: () => null,
    useNavigate: () => () => {},
    useT: () => ({ t: String }),
    ScheduleEditor,
    RulesEditor,
    RotationRulesEditor,
    ZoneHoursEditor,
    ExceptionsEditor,
    LimitsEditor,
  })
  const page = Route.component()
  assert.deepEqual(all(page, ScheduleEditor).map((e) => [e.props.kind, e.props.stamps]), [[ScheduleKind.service, stamps.service], [ScheduleKind.bookings, stamps.bookings]])
  assert.equal(all(page, RulesEditor)[0].props.stamps, stamps.rules)
  assert.deepEqual([ExceptionsEditor, LimitsEditor].map((type) => all(page, type)[0].props.version), ['exceptions-1', 'limits-1'])
  for (const type of [ScheduleEditor, RulesEditor, RotationRulesEditor, ZoneHoursEditor]) {
    assert.ok(all(page, type).every((e) => e.props.timezone === 'America/Lima'))
  }
})

// ---- Server functions ----

test('the rules bookings and the floor plan read carry no stamps or emails', () => {
  const rules = getRules(full(), '2026-10-19')
  assert.deepEqual([rules.rotationRules.length, Object.keys(rules.zoneHours).length], [1, 1]) // the rows are there, without their authors
  assert.doesNotMatch(JSON.stringify(rules), /@|stamp|updated/)
})

test('getConfig, getRotationRules and getZoneHours return the stamps to an administrator only', async () => {
  const api = (await import('../src/server/api.ts')) as unknown as Record<'getConfig' | 'getRotationRules' | 'getZoneHours', () => Promise<any>>
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const platform = openPlatform(':memory:')
  const g = globalThis as unknown as { __platform?: unknown; __session?: string }
  g.__platform = platform
  const t = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@example.com', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Lima' }, FIRST)
  assert.ok(t.ok)
  const db = tenantDb(platform, t.tenant.id)!
  const adminId = (db.prepare('SELECT id FROM users').get() as { id: number }).id
  const host = createUser(platform, t.tenant.id, db, { email: 'host@example.com', password: 'clave12345', role: 'host' })
  assert.ok(host.ok)
  const admin = { at: FIRST, by: 'admin@example.com' }

  g.__session = createSessionToken(adminId, t.tenant.id)
  // A new restaurant has one stored value from day one: the minimum lead time, by its first administrator.
  const fresh = await api.getConfig()
  assert.deepEqual([fresh.stamps, fresh.timezone], [{ service: {}, bookings: {}, rules: { anticipationMinutes: admin } }, 'America/Lima'])

  const zoneId = Number(db.prepare("INSERT INTO zones (name, position) VALUES ('Zona de prueba', 9)").run().lastInsertRowid)
  ok(saveRotationRule(db, rotation(150), adminId, FIRST))
  ok(saveZoneHours(db, { ...interval, zoneId }, adminId, FIRST))
  assert.deepEqual((await api.getRotationRules()).items.map((r: any) => r.stamp), [admin])
  assert.deepEqual((await api.getZoneHours()).items.map((r: any) => r.stamp), [admin])

  for (const [token, error] of [[createSessionToken(host.user.id, t.tenant.id), ERR_FORBIDDEN], [undefined, ERR_UNAUTHENTICATED]] as const) {
    g.__session = token
    for (const name of ['getConfig', 'getRotationRules', 'getZoneHours'] as const) await assert.rejects(async () => api[name](), new RegExp(error), name)
  }
})
