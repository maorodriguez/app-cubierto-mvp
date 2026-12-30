import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import './api-harness.ts'
import { load, find, text, reactFakes, clearOfTheStickyRows, type Element } from './load-component.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createSessionToken } from '../src/server/session.ts'
import { createTenant } from '../src/server/tenants.ts'
import { msg, tr, type Msg } from '../src/i18n/core.ts'
import { rowVersion, stampVersion } from '../src/lib/config-version.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'
import { tenantDb } from './helpers.ts'

const CHANGED = 'error.config.changed'
const SOON = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) // the handlers judge dates against the real today

// ---- Server functions ----

async function restaurant() {
  const api = (await import('../src/server/api.ts')) as unknown as Record<string, (o?: { data: unknown }) => Promise<any>>
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.SESSION_SECRET = 'a'.repeat(32)
  const platform = openPlatform(':memory:')
  const g = globalThis as unknown as { __platform?: unknown; __session?: string }
  g.__platform = platform
  const t = createTenant(platform, { name: 'Alfa', adminEmail: 'ana@example.com', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Lima' }, Date.now())
  assert.ok(t.ok)
  const db = tenantDb(platform, t.tenant.id)!
  db.exec("INSERT INTO zones (id, name, position) VALUES (90, 'Zona de prueba', 9)")
  g.__session = createSessionToken((db.prepare("SELECT id FROM users WHERE email = 'ana@example.com'").get() as { id: number }).id, t.tenant.id)
  const call = (name: string, data?: unknown) => api[name](data === undefined ? undefined : { data })
  const logged = () => (db.prepare('SELECT COUNT(*) AS n FROM config_log').get() as { n: number }).n
  // Something was saved after `data.seen` was read.
  const refused = async (name: string, data: unknown) => {
    const before = logged()
    const res = await call(name, data)
    assert.deepEqual([res.ok, res.stale, res.error?.key], [false, true, CHANGED], `${name}: ${JSON.stringify(res)}`)
    assert.equal(logged(), before, `${name} wrote something`)
  }
  const saved = async (name: string, data: unknown) => {
    const res = await call(name, data)
    assert.ok(res.ok, `${name}: ${JSON.stringify(res)}`)
    return res
  }
  return { call, refused, saved, db }
}

const week = (kind: ScheduleKind, end: string | null) => ({
  kind,
  days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => (weekday === 1 && end ? { weekday, mode: 'open', start: '12:00', end } : { weekday, mode: 'none' })),
})

test('the weekly schedules refuse a save made over a newer day, also a day removed meanwhile', async () => {
  const { call, refused, saved } = await restaurant()
  for (const kind of [ScheduleKind.service, ScheduleKind.bookings]) {
    const set = kind === ScheduleKind.service ? 'service' : 'bookings'
    const seen = async () => stampVersion((await call('getConfig')).stamps[set])
    const empty = await seen()
    await saved('saveSchedule', { seen: empty, form: week(kind, '22:00') })
    await refused('saveSchedule', { seen: empty, form: week(kind, '21:00') })
    const loaded = await seen()
    await saved('saveSchedule', { seen: loaded, form: week(kind, null) })
    await refused('saveSchedule', { seen: loaded, form: week(kind, '23:00') })
    assert.deepEqual((await call('getConfig'))[set], {})
  }
})

test('the turnover values refuse a save made over a newer value', async () => {
  const { call, refused, saved } = await restaurant()
  const rules = (rotationMinutes: number, maxAdvanceDays: number | null) => ({ rotationMinutes, anticipationMinutes: 60, maxAdvanceDays })
  const seen = async () => stampVersion((await call('getConfig')).stamps.rules)
  const loaded = await seen()
  await saved('saveRules', { seen: loaded, form: rules(100, 30) })
  await refused('saveRules', { seen: loaded, form: rules(90, null) })
  assert.equal((await call('getConfig')).rotationMinutes, 100)
  await saved('saveRules', { seen: await seen(), form: rules(90, 30) })
  // Someone empties the maximum: its row is gone and no remaining stamp is newer. It must not come back.
  const withMax = await seen()
  await saved('saveRules', { seen: withMax, form: rules(90, null) })
  await refused('saveRules', { seen: withMax, form: rules(90, 30) })
  assert.equal((await call('getConfig')).maxAdvanceDays, null)
})

test('rotation rules and zone hours refuse saves and deletes over a newer list, even with a reused id', async () => {
  const { call, refused, saved } = await restaurant()
  const rule = (minutes: number) => ({ zoneId: null, paxMin: 6, paxMax: null, days: [], minutes })
  const interval = (start: string) => ({ zoneId: 90, days: [6], start, end: '23:00' })
  for (const [get, save, remove, one, two] of [
    ['getRotationRules', 'saveRotationRule', 'deleteRotationRule', rule(150), rule(180)],
    ['getZoneHours', 'saveZoneHours', 'deleteZoneHours', interval('12:00'), interval('19:00')],
  ] as const) {
    const items = async () => (await call(get)).items as { id: number }[]
    const empty = rowVersion(await items())
    await saved(save, { seen: empty, form: one })
    await refused(save, { seen: empty, form: two })
    const loaded = await items()
    // Someone deletes the row and adds another: SQLite gives it the same id.
    await saved(remove, { id: loaded[0].id, seen: rowVersion(loaded) })
    await new Promise((r) => setTimeout(r, 2))
    await saved(save, { seen: rowVersion(await items()), form: two })
    assert.equal((await items())[0].id, loaded[0].id)
    await refused(remove, { id: loaded[0].id, seen: rowVersion(loaded) })
    await refused(save, { seen: rowVersion(loaded), form: one })
    assert.equal((await items()).length, 1)
  }
})

test('limits and exceptions refuse saves and deletes over a newer list', async () => {
  const { call, refused, saved } = await restaurant()
  const limit = (max: number) => ({ kind: 'personas', date: SOON, start: '20:00', end: '22:00', max, zoneId: null, paxMin: null, paxMax: null })
  const exception = (reason: string) => ({ date: SOON, mode: 'closed', reason })
  for (const [get, save, remove, one, two, key] of [
    ['getLimits', 'saveLimit', 'deleteLimit', limit(40), limit(30), 'id'],
    ['getExceptions', 'saveException', 'deleteException', exception('Feriado'), exception('Obras'), 'date'],
  ] as const) {
    const empty = (await call(get)).version as string
    await saved(save, { seen: empty, form: one })
    await refused(save, { seen: empty, form: two })
    const loaded = await call(get)
    await new Promise((r) => setTimeout(r, 2))
    await saved(save, { seen: loaded.version, form: two })
    await refused(remove, { [key]: loaded.items[0][key], seen: loaded.version })
    const fresh = await call(get)
    assert.equal(fresh.items.length, 1)
    await saved(remove, { [key]: fresh.items[0][key], seen: fresh.version })
    // Already removed: the answer is still the conflict, not "does not exist".
    await refused(remove, { [key]: fresh.items[0][key], seen: fresh.version })
  }
})

test('a weekday limit refuses a save made over a newer maximum', async () => {
  const { call, refused, saved } = await restaurant()
  const limit = (max: number) => ({ kind: 'personas', days: [5, 6], start: '20:00', end: '22:00', max, zoneId: null, paxMin: null, paxMax: null })
  await saved('saveLimit', { seen: (await call('getLimits')).version, form: limit(40) })
  const loaded = await call('getLimits')
  await new Promise((r) => setTimeout(r, 2))
  await saved('saveLimit', { seen: loaded.version, form: limit(50) })
  await refused('saveLimit', { seen: loaded.version, form: limit(30) })
  assert.deepEqual((await call('getLimits')).items.map((l: { max: number }) => l.max), [50])
})

test('midnight alone refuses nothing in limits and exceptions, a real change across it does', async () => {
  const at = (iso: string) => (mock.timers.reset(), mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) }))
  try {
    at('2027-01-15T23:58:00-05:00')
    const { call, refused, saved } = await restaurant()
    const limit = (date: string, max = 40) => ({ kind: 'personas', date, start: '20:00', end: '22:00', max, zoneId: null, paxMin: null, paxMax: null })
    const exception = (date: string, reason = 'Inventario') => ({ date, mode: 'closed', reason })
    for (const [get, save, form] of [['getLimits', 'saveLimit', limit], ['getExceptions', 'saveException', exception]] as const) {
      at('2027-01-15T23:58:00-05:00')
      await saved(save, { seen: (await call(get)).version, form: form('2027-01-15') })
      const { version } = await call(get)
      at('2027-01-16T00:02:00-05:00')
      await saved(save, { seen: version, form: form('2027-01-20') })
      await refused(save, { seen: version, form: form('2027-01-21') })
      assert.deepEqual((await call(get)).items.map((i: { date: string }) => i.date), ['2027-01-20'])
    }
  } finally {
    mock.timers.reset()
  }
})

test('midnight alone does not refuse the delete of a limit or an exception', async () => {
  const at = (iso: string) => (mock.timers.reset(), mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) }))
  try {
    at('2027-01-15T23:58:00-05:00')
    const { call, saved } = await restaurant()
    const limit = (date: string) => ({ kind: 'personas', date, start: '20:00', end: '22:00', max: 40, zoneId: null, paxMin: null, paxMax: null })
    const exception = (date: string) => ({ date, mode: 'closed', reason: 'Inventario' })
    for (const [get, save, remove, key, form] of [
      ['getLimits', 'saveLimit', 'deleteLimit', 'id', limit],
      ['getExceptions', 'saveException', 'deleteException', 'date', exception],
    ] as const) {
      at('2027-01-15T23:58:00-05:00')
      // One row of today, which drops off the list at midnight, and one that stays.
      for (const date of ['2027-01-15', '2027-01-20']) await saved(save, { seen: (await call(get)).version, form: form(date) })
      const { version, items } = await call(get)
      const later = items.find((i: { date: string }) => i.date === '2027-01-20')
      at('2027-01-16T00:02:00-05:00')
      await saved(remove, { [key]: later[key], seen: version })
      assert.deepEqual((await call(get)).items, [])
    }
  } finally {
    mock.timers.reset()
  }
})

test('a write in one section does not refuse the save of another', async () => {
  const { call, saved } = await restaurant()
  const versions = async () => {
    const { stamps } = await call('getConfig')
    return {
      service: stampVersion(stamps.service),
      bookings: stampVersion(stamps.bookings),
      rules: stampVersion(stamps.rules),
      rotation: rowVersion((await call('getRotationRules')).items),
      zones: rowVersion((await call('getZoneHours')).items),
      exceptions: (await call('getExceptions')).version as string,
      limits: (await call('getLimits')).version as string,
    }
  }
  const writes = (n: number) => [
    ['saveSchedule', 'service', week(ScheduleKind.service, `2${n}:00`)],
    ['saveSchedule', 'bookings', week(ScheduleKind.bookings, `1${n + 3}:00`)],
    ['saveRules', 'rules', { rotationMinutes: 90 + n, anticipationMinutes: 60, maxAdvanceDays: null }],
    ['saveRotationRule', 'rotation', { zoneId: null, paxMin: 6, paxMax: null, days: [], minutes: 150 + n }],
    ['saveZoneHours', 'zones', { zoneId: 90, days: [n], start: '12:00', end: '23:00' }],
    ['saveException', 'exceptions', { date: SOON, mode: 'closed', reason: `Obras ${n}` }],
    ['saveLimit', 'limits', { kind: 'personas', date: SOON, start: '20:00', end: '22:00', max: 40 + n, zoneId: null, paxMin: null, paxMax: null }],
  ] as const
  // Each version is read before the other six write; the second round runs in the opposite order.
  for (const round of [writes(1), [...writes(2)].reverse()]) {
    const seen = await versions()
    for (const [save, section, form] of round) assert.equal((await saved(save, { seen: seen[section], form })).changes, 1, section)
  }
})

test('the refusal reads in both languages', () => {
  assert.equal(tr('es', msg(CHANGED)), 'Esta sección cambió mientras la editabas. Ya muestra lo guardado: revísalo y vuelve a intentarlo.')
  assert.equal(tr('en', msg(CHANGED)), 'This section changed while you were editing it. It now shows what is saved: check it and try again.')
})

// ---- Editors ----

const STALE = { ok: false, stale: true, error: msg(CHANGED) }
const LastChange = () => null
const Field = () => null
const all = (node: unknown, match: (e: Element) => boolean): Element[] => {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, match))
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const e = node as Element
  return [...(match(e) ? [e] : []), ...all(e.props.children, match)]
}
const testId = (page: unknown, id: string) => find(page, (e) => e.props['data-testid'] === id)!
const submit = (page: unknown) => find(page, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })

// Mounts one editor with fake server functions. `update` hands it new props, as router.invalidate() does.
async function editor(file: string, name: string, initial: object, server: Record<string, unknown>) {
  const react = reactFakes()
  let props: any = { timezone: 'America/Lima', ...initial }
  let reloaded: object | undefined
  let invalidated = 0
  const mod = await load<any>(`src/components/config/${file}.tsx`, [name], {
    ...react.fakes,
    ...server,
    LastChange,
    Field,
    msg,
    useT: () => ({ t: String, tr: (m: Msg) => m.key, trFields: (fields: object = {}) => fields, weekday: String, fmt: { date: String } }),
    useRouter: () => ({
      // Like the real one: without `sync` it resolves before the new data is in.
      invalidate: async (options?: { sync?: boolean }) => {
        invalidated++
        const next = reloaded
        if (!next) return
        if (!options?.sync) return void setTimeout(() => update(next))
        await new Promise((done) => setTimeout(done))
        update(next)
      },
    }),
  })
  const view = react.mount<any>(() => mod[name](props))
  const update = (next: object) => {
    props = { ...props, ...next }
    view.rerender()
  }
  return { page: () => view.current, update, onReload: (next: object) => (reloaded = next), invalidated: () => invalidated }
}

const stamp = (at: number) => ({ at, by: 'ana@example.com' })
const day = (end: string) => ({ open: true, start: '12:00', end })
const schedule = (end: string, at: number) => ({ week: { 1: day(end) }, stamps: { 1: stamp(at) } })
const endOfMonday = (page: unknown) => testId(page, 'end-atencion-1').props.value
const stampOfMonday = (page: unknown) => all(page, (e) => e.type === LastChange)[0].props.stamp.at

test('schedule editor: untouched it takes the newer values with their stamps; with edits it keeps both old until the refused save', async () => {
  const sent: any[] = []
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...schedule('20:00', 1) }, {
    saveSchedule: async ({ data }: any) => (sent.push(data), STALE),
  })
  form.update(schedule('21:00', 2))
  assert.deepEqual([endOfMonday(form.page()), stampOfMonday(form.page())], ['21:00', 2])

  testId(form.page(), 'end-atencion-1').props.onChange({ target: { value: '23:00' } })
  form.update(schedule('22:00', 3))
  assert.deepEqual([endOfMonday(form.page()), stampOfMonday(form.page())], ['23:00', 2])

  await submit(form.page())
  assert.equal(sent[0].seen, stampVersion({ 1: stamp(2) }))
  assert.equal(form.invalidated(), 1)
  assert.deepEqual([endOfMonday(form.page()), stampOfMonday(form.page())], ['22:00', 3])
  assert.equal(text(testId(form.page(), 'form-error-atencion')), CHANGED)
})

test('turnover editor: a refused save puts the stored values and stamps back, and the next one sends the new version', async () => {
  const sent: any[] = []
  const values = (rotationMinutes: number, at: number) => ({ rules: { rotationMinutes, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: { rotationMinutes: stamp(at) } })
  let answer: object = STALE
  const form = await editor('rules-editor', 'RulesEditor', values(100, 1), { saveRules: async ({ data }: any) => (sent.push(data), answer) })
  testId(form.page(), 'max-days').props.onChange({ target: { value: '15' } })
  form.onReload(values(120, 2))
  await submit(form.page())
  const shown = () => [testId(form.page(), 'rotation').props.value, testId(form.page(), 'anticipation').props.value, testId(form.page(), 'max-days').props.value]
  assert.deepEqual(shown(), ['120', '1.5', ''])
  assert.equal(all(form.page(), (e) => e.type === LastChange)[0].props.stamp.at, 2)

  answer = { ok: true, changes: 1 }
  testId(form.page(), 'rotation').props.onChange({ target: { value: '130' } })
  form.onReload(values(130, 3))
  await submit(form.page())
  assert.deepEqual(sent.map((d) => d.seen), [stampVersion({ rotationMinutes: stamp(1) }), stampVersion({ rotationMinutes: stamp(2) })])
  assert.equal(all(form.page(), (e) => e.type === LastChange)[0].props.stamp.at, 3)
})

test('list editors send the version they show with each delete, and reload after a refusal', async () => {
  const row = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: null, minutes: 90, start: '12:00', end: '16:00', stamp: stamp(5), kind: 'personas', date: null, max: 4 }
  const zones = [{ id: 90, name: 'Salón' }]
  for (const [file, name, remove, id, errorId, props, seen] of [
    ['rotation-rules-editor', 'RotationRulesEditor', 'deleteRotationRule', 'rotation-delete-7', 'rotation-form-error', { items: [row], zones }, rowVersion([row])],
    ['zone-hours-editor', 'ZoneHoursEditor', 'deleteZoneHours', 'zone-hours-delete-7', 'zone-hours-form-error', { items: [row], zones }, rowVersion([row])],
    ['limits-editor', 'LimitsEditor', 'deleteLimit', 'limit-delete-7', 'limit-form-error', { items: [{ ...row, weekdays: [1] }], zones, today: '2026-10-19', version: '7:5' }, '7:5'],
  ] as const) {
    const sent: any[] = []
    const list = await editor(file, name, props, { [remove]: async ({ data }: any) => (sent.push(data), STALE) })
    await testId(list.page(), id).props.onClick()
    assert.deepEqual(sent, [{ id: 7, seen }], name)
    assert.equal(list.invalidated(), 1, name)
    assert.equal(text(testId(list.page(), errorId)), CHANGED, name)
  }
})

test('exception editor: a row that changed under the open form is not written over', async () => {
  const sent: any[] = []
  const item = (reason: string) => ({ date: '2026-11-02', open: false, reason, upcoming: 0 })
  const form = await editor('exceptions-editor', 'ExceptionsEditor', { today: '2026-10-19', items: [item('Feriado')], version: 'a' }, {
    saveException: async ({ data }: any) => (sent.push(data), { ok: true, changes: 1 }),
  })
  testId(form.page(), 'exception-edit-2026-11-02').props.onClick()
  // Another section's save re-reads this list with what someone else wrote.
  form.update({ items: [item('Obras')], version: 'b' })
  await submit(form.page())
  assert.equal(sent.length, 0)
  assert.equal(text(testId(form.page(), 'exception-form-error')), CHANGED)
  assert.equal(testId(form.page(), 'exception-reason').props.value, '')

  testId(form.page(), 'exception-edit-2026-11-02').props.onClick()
  await submit(form.page())
  assert.deepEqual(sent.map((d) => [d.seen, d.form.reason]), [['b', 'Obras']])
})

const type = (page: unknown, id: string, value: string) => testId(page, id).props.onChange({ target: { value }, currentTarget: { blur() {} } })
const click = (page: unknown, id: string) => testId(page, id).props.onClick()

test('schedule editor: after its own save it takes what was stored, and the next save sends that version', async () => {
  const sent: any[] = []
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...schedule('20:00', 1) }, {
    saveSchedule: async ({ data }: any) => (sent.push(data), { ok: true, changes: 1 }),
  })
  type(form.page(), 'end-atencion-1', '23:00')
  form.onReload(schedule('23:00', 2))
  await submit(form.page())
  assert.deepEqual([endOfMonday(form.page()), stampOfMonday(form.page())], ['23:00', 2])
  await submit(form.page())
  assert.deepEqual(sent.map((d) => d.seen), [stampVersion({ 1: stamp(1) }), stampVersion({ 1: stamp(2) })])
})

test('schedule and turnover editors: a save that changed nothing does not give up later unsaved edits', async () => {
  const noChanges = async () => ({ ok: true, changes: 0 })
  const week = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...schedule('20:00', 1) }, { saveSchedule: noChanges })
  await submit(week.page())
  type(week.page(), 'end-atencion-1', '23:00')
  week.update(schedule('22:00', 2))
  assert.deepEqual([endOfMonday(week.page()), stampOfMonday(week.page())], ['23:00', 1])

  const values = (rotationMinutes: number, at: number) => ({ rules: { rotationMinutes, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: { rotationMinutes: stamp(at) } })
  const rules = await editor('rules-editor', 'RulesEditor', values(100, 1), { saveRules: noChanges })
  await submit(rules.page())
  type(rules.page(), 'rotation', '130')
  rules.update(values(120, 2))
  assert.equal(testId(rules.page(), 'rotation').props.value, '130')
})

test('turnover editor: an unsaved edit in any field survives another section reload, and its save sends the old version', async () => {
  const values = (rotationMinutes: number, at: number) => ({ rules: { rotationMinutes, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: { rotationMinutes: stamp(at) } })
  for (const [field, typed] of [['rotation', '130'], ['anticipation', '3'], ['max-days', '15']]) {
    const sent: any[] = []
    const form = await editor('rules-editor', 'RulesEditor', values(100, 1), { saveRules: async ({ data }: any) => (sent.push(data), STALE) })
    type(form.page(), field, typed)
    form.update(values(120, 2))
    assert.equal(testId(form.page(), field).props.value, typed, field)
    assert.equal(all(form.page(), (e) => e.type === LastChange)[0].props.stamp.at, 1, field)
    await submit(form.page())
    assert.equal(sent[0].seen, stampVersion({ rotationMinutes: stamp(1) }), field)
  }
})

test('add forms: a refused save reloads, keeps what was typed and then sends the new version', async () => {
  const row = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: [1], minutes: 90, start: '12:00', end: '16:00', stamp: stamp(5), kind: 'personas', date: null, max: 4 }
  const newer = { ...row, stamp: stamp(9) }
  const zones = [{ id: 90, name: 'Salón' }]
  const listed = { items: [row], zones }
  const versioned = (version: string) => ({ today: '2026-10-19', version })
  for (const [file, name, save, errorId, typed, fill, props, reload, seen] of [
    ['rotation-rules-editor', 'RotationRulesEditor', 'saveRotationRule', 'rotation-form-error', 'rotation-minutes',
      (p: unknown) => (type(p, 'rotation-pax-min', '6'), 'rotation-minutes'), listed, { items: [newer] }, [rowVersion([row]), rowVersion([newer])]],
    ['zone-hours-editor', 'ZoneHoursEditor', 'saveZoneHours', 'zone-hours-form-error', 'zone-hours-start',
      (p: unknown) => (type(p, 'zone-hours-zone', '90'), 'zone-hours-day-6'), listed, { items: [newer] }, [rowVersion([row]), rowVersion([newer])]],
    ['limits-editor', 'LimitsEditor', 'saveLimit', 'limit-form-error', 'limit-max',
      (p: unknown) => (type(p, 'limit-max', '40'), 'limit-day-1'), { ...listed, ...versioned('7:5') }, { version: '7:9' }, ['7:5', '7:9']],
    ['exceptions-editor', 'ExceptionsEditor', 'saveException', 'exception-form-error', 'exception-reason',
      (p: unknown) => (type(p, 'exception-reason', 'Obras'), 'exception-date'), { items: [], ...versioned('a') }, { version: 'b' }, ['a', 'b']],
  ] as const) {
    const sent: any[] = []
    const list = await editor(file, name, props, { [save]: async ({ data }: any) => (sent.push(data), STALE) })
    const last = fill(list.page())
    if (last === 'rotation-minutes') type(list.page(), last, '150')
    else if (last === 'exception-date') type(list.page(), last, '2026-11-05')
    else click(list.page(), last)
    if (file === 'zone-hours-editor') {
      type(list.page(), 'zone-hours-start', '12:00')
      type(list.page(), 'zone-hours-end', '16:00')
    }
    const before = testId(list.page(), typed).props.value
    assert.ok(before, name)
    list.onReload(reload)
    await submit(list.page())
    assert.equal(list.invalidated(), 1, name)
    assert.equal(text(testId(list.page(), errorId)), CHANGED, name)
    assert.equal(testId(list.page(), typed).props.value, before, name)
    await submit(list.page())
    assert.deepEqual(sent.map((d) => d.seen), [...seen], name)
    assert.deepEqual(sent[1].form, sent[0].form, name)
  }
})

test('a refused delete shows its message even after the add form got a field error from the server', async () => {
  const row = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: null, minutes: 90, start: '12:00', end: '16:00', stamp: stamp(5) }
  const props = { items: [row], zones: [{ id: 90, name: 'Salón' }] }
  const invalid = async () => ({ ok: false, error: msg('error.zoneHours.invalid'), fields: { zone: msg('error.zoneHours.invalid') } })
  for (const [file, name, save, remove, fill, id, errorId] of [
    ['rotation-rules-editor', 'RotationRulesEditor', 'saveRotationRule', 'deleteRotationRule',
      (p: () => unknown) => (type(p(), 'rotation-pax-min', '6'), type(p(), 'rotation-minutes', '150')), 'rotation-delete-7', 'rotation-form-error'],
    ['zone-hours-editor', 'ZoneHoursEditor', 'saveZoneHours', 'deleteZoneHours',
      (p: () => unknown) => (type(p(), 'zone-hours-zone', '90'), click(p(), 'zone-hours-day-6'), type(p(), 'zone-hours-start', '12:00'), type(p(), 'zone-hours-end', '16:00')), 'zone-hours-delete-7', 'zone-hours-form-error'],
  ] as const) {
    const list = await editor(file, name, props, { [save]: invalid, [remove]: async () => STALE })
    fill(list.page)
    await submit(list.page())
    assert.equal(find(list.page(), (e) => e.props['data-testid'] === errorId), undefined, name) // the field error stands for it
    await click(list.page(), id)
    assert.equal(text(testId(list.page(), errorId)), CHANGED, name)
  }
})

test('exception editor: a delete sends the shown version and a refusal reloads with the message', async () => {
  const sent: any[] = []
  const form = await editor('exceptions-editor', 'ExceptionsEditor', { today: '2026-10-19', items: [{ date: '2026-11-02', open: false, reason: 'Feriado', upcoming: 0 }], version: 'a' }, {
    deleteException: async ({ data }: any) => (sent.push(data), STALE),
  })
  await click(form.page(), 'exception-delete-2026-11-02')
  assert.deepEqual(sent, [{ date: '2026-11-02', seen: 'a' }])
  assert.equal(form.invalidated(), 1)
  assert.equal(text(testId(form.page(), 'exception-form-error')), CHANGED)
})

test('exception editor: an open edit is closed when the server refuses or the row is gone, not when only its bookings count moved', async () => {
  const sent: any[] = []
  const item = (upcoming: number) => ({ date: '2026-11-02', open: false, reason: 'Feriado', upcoming })
  let answer: object = STALE
  const form = await editor('exceptions-editor', 'ExceptionsEditor', { today: '2026-10-19', items: [item(0)], version: 'a' }, {
    saveException: async ({ data }: any) => (sent.push(data), answer),
  })
  const openEdit = () => click(form.page(), 'exception-edit-2026-11-02')
  const editing = () => !!find(form.page(), (e) => e.props['data-testid'] === 'exception-editing')

  openEdit()
  await submit(form.page())
  assert.equal(editing(), false)
  assert.equal(form.invalidated(), 1)
  assert.equal(text(testId(form.page(), 'exception-form-error')), CHANGED)

  openEdit()
  form.update({ items: [], version: 'b' })
  await submit(form.page())
  assert.equal(sent.length, 1) // nothing sent: saving would create the removed exception again
  assert.equal(editing(), false)

  answer = { ok: true, changes: 0 }
  form.update({ items: [item(0)], version: 'c' })
  openEdit()
  form.update({ items: [item(3)] })
  await submit(form.page())
  assert.equal(sent.length, 2)
})

test('every editor brings its refusal into view', async () => {
  const { reveal } = await load<{ reveal: (el: any) => void }>('src/components/config-conflict.ts', ['reveal'], {})
  const scrolled: unknown[] = []
  const g = globalThis as unknown as { requestAnimationFrame?: (run: () => void) => void }
  const original = g.requestAnimationFrame
  g.requestAnimationFrame = (run) => run()
  try {
    reveal(null)
    reveal({ scrollIntoView: (o: unknown) => scrolled.push(o) })
    assert.deepEqual([...scrolled], [{ block: 'nearest' }])

    // Too tall for what the scroll margins leave of the window (very large text): "nearest" would put its first lines under the bars.
    // 312px is under half the window, and still does not fit with 244px above and 192px below.
    Object.assign(globalThis, { innerHeight: 727, getComputedStyle: (el: { margins: string[] }) => ({ scrollMarginTop: el.margins[0], scrollMarginBottom: el.margins[1] }) })
    for (const [offsetHeight, margins, block] of [[312, ['244px', '192px'], 'start'], [312, ['244px', '96px'], 'nearest'], [800, ['0px', '0px'], 'start']] as const) {
      scrolled.length = 0
      reveal({ offsetHeight, margins, scrollIntoView: (o: unknown) => scrolled.push(o) })
      assert.deepEqual([...scrolled], [{ block }], `${offsetHeight}px tall, margins ${margins}`)
    }
    delete (globalThis as { innerHeight?: number }).innerHeight
    delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle
    scrolled.length = 0

    const row = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: [1], minutes: 90, start: '12:00', end: '16:00', stamp: stamp(5), kind: 'personas', date: '2026-11-02', max: 4, open: false, reason: null, upcoming: 0 }
    const props = { items: [row], zones: [{ id: 90, name: 'Salón' }], today: '2026-10-19', version: 'a' }
    for (const [file, name, remove, id, errorId] of [
      ['rotation-rules-editor', 'RotationRulesEditor', 'deleteRotationRule', 'rotation-delete-7', 'rotation-form-error'],
      ['zone-hours-editor', 'ZoneHoursEditor', 'deleteZoneHours', 'zone-hours-delete-7', 'zone-hours-form-error'],
      ['limits-editor', 'LimitsEditor', 'deleteLimit', 'limit-delete-7', 'limit-form-error'],
      ['exceptions-editor', 'ExceptionsEditor', 'deleteException', 'exception-delete-2026-11-02', 'exception-form-error'],
    ]) {
      const list = await editor(file, name, props, { [remove]: async () => STALE })
      list.onReload({ version: 'b' })
      const removing = click(list.page(), id)
      for (let i = 0; i < 9; i++) await Promise.resolve() // answered, still reloading: the router would scroll back afterwards
      assert.deepEqual([list.invalidated(), find(list.page(), (e) => e.props['data-testid'] === errorId)], [1, undefined], name)
      await removing
      scrolled.length = 0
      testId(list.page(), errorId).props.ref({ scrollIntoView: (o: unknown) => scrolled.push(o) })
      assert.equal(scrolled.length, 1, name)
      clearOfTheStickyRows(testId(list.page(), errorId).props.className, name)
    }

    for (const [file, name, save, errorId, props, reload] of [
      ['rules-editor', 'RulesEditor', 'saveRules', 'form-error-rules', turnover(100, 1), turnover(120, 2)],
      ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'form-error-atencion', { ...weekly, ...schedule('20:00', 1) }, schedule('21:00', 2)],
    ] as const) {
      const form = await editor(file, name, props, { [save]: async () => STALE })
      form.onReload(reload)
      const saving = submit(form.page())
      for (let i = 0; i < 9; i++) await Promise.resolve()
      assert.deepEqual([form.invalidated(), find(form.page(), (e) => e.props['data-testid'] === errorId)], [1, undefined], name)
      await saving
      scrolled.length = 0
      const message = testId(form.page(), errorId).props
      message.ref({ scrollIntoView: (o: unknown) => scrolled.push(o) })
      assert.equal(scrolled.length, 1, name)
      clearOfTheStickyRows(message.className, name)
    }
  } finally {
    g.requestAnimationFrame = original
  }
})

// What a person can do to a control: nothing while it is locked.
// The browser gives a disabled field no change; any other one reports it, and the editor decides.
const typeIfOpen = (page: unknown, id: string, value: string) => {
  if (!testId(page, id).props.disabled) type(page, id, value)
}
const shownIn = (page: unknown, ids: readonly string[]) => ids.map((id) => testId(page, id).props.value)
const turnover = (rotationMinutes: number, at: number) => ({ rules: { rotationMinutes, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: { rotationMinutes: stamp(at) } })
const weekly = { kind: ScheduleKind.service, title: '', description: '' }

test('schedule and turnover editors: nothing typed during a save is lost, also while the stored values are being read', async () => {
  for (const [file, name, save, first, other, props, reload] of [
    ['rules-editor', 'RulesEditor', 'saveRules', ['rotation', '130'], [['max-days', '45'], ['rotation', '999']], turnover(100, 1), turnover(130, 2)],
    ['schedule-editor', 'ScheduleEditor', 'saveSchedule', ['end-atencion-1', '23:00'], [['mode-atencion-2', 'closed'], ['end-atencion-1', '09:00'], ['start-atencion-1', '08:00']], { ...weekly, ...schedule('20:00', 1) }, schedule('23:00', 2)],
  ] as const) {
    let answer = (_: object) => {}
    const sent: any[] = []
    const form = await editor(file, name, props, { [save]: ({ data }: any) => (sent.push(data), new Promise((done) => (answer = done))) })
    const ids = [first[0], ...other.map(([id]) => id)]
    type(form.page(), first[0], first[1])
    form.onReload(reload)
    const saving = submit(form.page())
    const typing = () => (other.forEach(([id, value]) => typeIfOpen(form.page(), id, value)), shownIn(form.page(), ids))
    const during = typing()
    answer({ ok: true, changes: 1 })
    await Promise.resolve() // answered, the reload is on its way
    assert.deepEqual(typing(), during, name)
    await saving
    assert.deepEqual(shownIn(form.page(), ids), during, name)

    // Open again, and the next save sends the stored version.
    typeIfOpen(form.page(), other[0][0], other[0][1])
    assert.equal(testId(form.page(), other[0][0]).props.value, other[0][1], name)
    void submit(form.page())
    assert.deepEqual(sent.map((d) => d.seen), [stampVersion(props.stamps), stampVersion(reload.stamps)], name)
  }
})

test('schedule and turnover editors: a new edit after a stored or a refused save survives a later reload', async () => {
  for (const answer of [{ ok: true, changes: 1 }, STALE]) {
    const week = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: async () => answer })
    type(week.page(), 'end-atencion-1', '21:00')
    week.onReload(schedule('21:00', 2))
    await submit(week.page())
    type(week.page(), 'end-atencion-1', '23:00')
    week.update(schedule('22:00', 3))
    assert.deepEqual([endOfMonday(week.page()), stampOfMonday(week.page())], ['23:00', 2])

    const rules = await editor('rules-editor', 'RulesEditor', turnover(100, 1), { saveRules: async () => answer })
    type(rules.page(), 'rotation', '110')
    rules.onReload(turnover(110, 2))
    await submit(rules.page())
    type(rules.page(), 'rotation', '130')
    rules.update(turnover(120, 3))
    assert.equal(testId(rules.page(), 'rotation').props.value, '130')
    assert.equal(all(rules.page(), (e) => e.type === LastChange)[0].props.stamp.at, 2)
  }
})

test('turnover editor: its inputs are locked during a save without being disabled, which would drop the keyboard focus', async () => {
  let answer = (_: object) => {}
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, 1), { saveRules: () => new Promise((done) => (answer = done)) })
  const locks = () => ['rotation', 'anticipation', 'max-days'].map((id) => [!!testId(form.page(), id).props['aria-readonly'], !!testId(form.page(), id).props.disabled])
  const saving = submit(form.page())
  assert.deepEqual(locks(), [[true, false], [true, false], [true, false]])
  answer({ ok: true, changes: 0 })
  await saving
  assert.deepEqual(locks(), [[false, false], [false, false], [false, false]])
})

// The field or button with the focus, as the form hears of it.
function focusOn(page: unknown, tagName = 'INPUT') {
  const field = { tagName, blurred: 0, blur: () => void field.blurred++ }
  find(page, (e) => e.type === 'form')!.props.onFocus({ target: field })
  return field
}

test('schedule editor: saving with Enter from a field keeps the focus there, locks without disabling and sends once', async () => {
  for (const [typed, stored] of [
    [[['end-atencion-1', '23:00']], schedule('23:00', 2)],
    [[['end-atencion-1', '23:00'], ['mode-atencion-1', 'closed']], { week: { 1: { open: false } }, stamps: { 1: stamp(2) } }], // the hidden hours are not stored
  ] as const) {
    let answer = (_: object) => {}
    let sent = 0
    const form = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: () => (sent++, new Promise((done) => (answer = done))) })
    const field = focusOn(form.page())
    typed.forEach(([id, value]) => type(form.page(), id, value))
    form.onReload(stored)
    const saving = submit(form.page())
    const locked = (id: string) => [!!testId(form.page(), id).props['aria-readonly'], !!testId(form.page(), id).props.disabled]
    assert.deepEqual(locked('mode-atencion-1'), [true, false])
    // The hours of a closed day are disabled anyway.
    if (testId(form.page(), 'mode-atencion-1').props.value === 'open') assert.deepEqual([locked('start-atencion-1'), locked('end-atencion-1')], [[true, false], [true, false]])
    assert.deepEqual([!!testId(form.page(), 'save-atencion').props['aria-disabled'], !!testId(form.page(), 'save-atencion').props.disabled], [true, false])
    // Not awaited: a second request would never be answered, and the test would hang instead of failing.
    void submit(form.page()) // Enter again
    assert.equal(sent, 1)
    answer({ ok: true, changes: 1 })
    await saving
    assert.deepEqual(locked('mode-atencion-1'), [false, false])
    assert.equal(field.blurred, 0)
  }
})

test('schedule editor: an edit tried during a save is announced and takes the focus away', async () => {
  let answer = (_: object) => {}
  let blurred = 0
  const form = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: () => new Promise((done) => (answer = done)) })
  const saving = submit(form.page())
  testId(form.page(), 'end-atencion-1').props.onChange({ target: { value: '23:00' }, currentTarget: { blur: () => blurred++ } })
  assert.deepEqual([endOfMonday(form.page()), blurred, !!testId(form.page(), 'dropped-atencion')], ['20:00', 1, true])
  answer({ ok: true, changes: 0 })
  await saving
  type(form.page(), 'end-atencion-1', '23:00')
  assert.equal(find(form.page(), (e) => e.props['data-testid'] === 'dropped-atencion'), undefined)
})

test('schedule editor: a refused save from a field takes the focus away once the stored values replace what it shows', async () => {
  const form = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: async () => STALE })
  const field = focusOn(form.page())
  type(form.page(), 'end-atencion-1', '23:00')
  form.onReload(schedule('22:00', 2))
  await submit(form.page())
  assert.deepEqual([endOfMonday(form.page()), field.blurred], ['22:00', 1])
})

test('schedule editor: a refused save from the Save button leaves the focus on it', async () => {
  const form = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: async () => STALE })
  const button = focusOn(form.page(), 'BUTTON')
  type(form.page(), 'end-atencion-1', '23:00')
  form.onReload(schedule('22:00', 2))
  await submit(form.page())
  assert.deepEqual([endOfMonday(form.page()), button.blurred], ['22:00', 0])
})

test('turnover editor: newer values refill the notice as short hours, which save back as the stored minutes', async () => {
  const sent: any[] = []
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, 1), { saveRules: async ({ data }: any) => (sent.push(data), { ok: true, changes: 0 }) })
  form.update({ rules: { rotationMinutes: 100, anticipationMinutes: 10, maxAdvanceDays: null }, stamps: { rotationMinutes: stamp(2) } })
  assert.equal(testId(form.page(), 'anticipation').props.value, '0.17')
  await submit(form.page())
  assert.equal(sent[0].form.anticipationMinutes, 10)
})

test('schedule and turnover editors: "Guardado" goes away when a reload brings in the values of someone else', async () => {
  for (const [file, name, save, notice, props, own, others] of [
    ['rules-editor', 'RulesEditor', 'saveRules', 'saved-rules', turnover(100, 1), turnover(100, 2), turnover(240, 3)],
    ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'saved-atencion', { ...weekly, ...schedule('20:00', 1) }, schedule('20:00', 2), schedule('22:00', 3)],
  ] as const) {
    const form = await editor(file, name, props, { [save]: async () => ({ ok: true, changes: 1 }) })
    form.onReload(own)
    await submit(form.page())
    form.update({ ...own }) // another section's save, nothing new here
    assert.equal(text(testId(form.page(), notice)), 'settings.saved', name)
    form.update(others)
    assert.equal(text(testId(form.page(), notice)), '', name)
  }
})

test('schedule and turnover editors: after a refused save, a value being corrected shows no error before the next save', async () => {
  const rules = await editor('rules-editor', 'RulesEditor', turnover(100, 1), { saveRules: async () => STALE })
  const rulesError = () => all(rules.page(), (e) => e.type === Field && e.props.field === 'rotationMinutes')[0].props.error
  const week = await editor('schedule-editor', 'ScheduleEditor', { ...weekly, ...schedule('20:00', 1) }, { saveSchedule: async () => STALE })
  const weekError = () => find(week.page(), (e) => e.props['data-testid'] === 'error-atencion-1')
  await submit(rules.page())
  await submit(week.page())
  type(rules.page(), 'rotation', '')
  type(week.page(), 'end-atencion-1', '')
  assert.deepEqual([rulesError(), weekError()], [undefined, undefined])
  await submit(rules.page())
  await submit(week.page())
  assert.ok(rulesError() && weekError())
})

test('schedule and turnover editors: a save refused for a field keeps the form\'s version, so a newer one is still guarded', async () => {
  const invalid = { ok: false, error: msg('error.zoneHours.invalid'), fields: {} }
  for (const [file, name, save, field, props, newer] of [
    ['rules-editor', 'RulesEditor', 'saveRules', 'rotation', turnover(100, 1), turnover(120, 2)],
    ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'end-atencion-1', { ...weekly, ...schedule('20:00', 1) }, schedule('22:00', 2)],
  ] as const) {
    const sent: any[] = []
    const form = await editor(file, name, props, { [save]: async ({ data }: any) => (sent.push(data), invalid) })
    const typed = field === 'rotation' ? '130' : '23:00'
    type(form.page(), field, typed)
    await submit(form.page())
    form.update(newer)
    assert.equal(testId(form.page(), field).props.value, typed, name)
    await submit(form.page())
    assert.deepEqual(sent.map((d) => d.seen), [stampVersion(props.stamps), stampVersion(props.stamps)], name)
  }
})

// The four add forms: how to type a valid entry, how a newer list looks and which version belongs to each.
const listRow = { id: 7, zoneId: 90, zoneName: 'Salón', paxMin: 6, paxMax: null, weekdays: [1], minutes: 90, start: '12:00', end: '16:00', stamp: stamp(1), kind: 'personas', date: '2026-11-02', max: 4, open: false, reason: null, upcoming: 0 }
const listAt = (at: number) => ({ items: [{ ...listRow, stamp: stamp(at) }], zones: [{ id: 90, name: 'Salón' }], today: '2026-10-19', version: `7:${at}` })
type Page = () => unknown
const ADD_FORMS = [
  { file: 'rotation-rules-editor', name: 'RotationRulesEditor', save: 'saveRotationRule', remove: 'deleteRotationRule', id: 'rotation', row: 'rotation-delete-7', field: 'rotation-minutes', empty: '',
    fill: (p: Page) => (type(p(), 'rotation-minutes', '150'), type(p(), 'rotation-pax-min', '6')) },
  { file: 'zone-hours-editor', name: 'ZoneHoursEditor', save: 'saveZoneHours', remove: 'deleteZoneHours', id: 'zone-hours', row: 'zone-hours-delete-7', field: 'zone-hours-start', empty: '12:00',
    fill: (p: Page) => (type(p(), 'zone-hours-start', '13:00'), type(p(), 'zone-hours-zone', '90'), click(p(), 'zone-hours-day-6')) },
  { file: 'limits-editor', name: 'LimitsEditor', save: 'saveLimit', remove: 'deleteLimit', id: 'limit', row: 'limit-delete-7', field: 'limit-max', empty: '',
    fill: (p: Page) => (type(p(), 'limit-max', '40'), click(p(), 'limit-day-1')) },
  { file: 'exceptions-editor', name: 'ExceptionsEditor', save: 'saveException', remove: 'deleteException', id: 'exception', row: 'exception-delete-2026-11-02', field: 'exception-reason', empty: '',
    fill: (p: Page) => (type(p(), 'exception-reason', 'Obras'), type(p(), 'exception-date', '2026-11-05')) },
] as const

// One add form over a list last written at 1. The server answers by version, as the real one does; `stored` is what it holds.
async function addForm(f: (typeof ADD_FORMS)[number]) {
  const server = { stored: 1 }
  const sent: string[] = []
  const handle = async ({ data }: any) => {
    sent.push(data.seen)
    if (data.seen !== `7:${server.stored}`) return STALE
    form.onReload(listAt(++server.stored))
    return { ok: true, changes: 1 }
  }
  const form = await editor(f.file, f.name, listAt(1), { [f.save]: handle, [f.remove]: handle })
  const error = () => text(find(form.page(), (e) => e.props['data-testid'] === `${f.id}-form-error`))
  // Someone else writes, and another section's save reloads the page.
  const reloaded = () => (form.update(listAt(++server.stored)), form.onReload(listAt(server.stored)))
  return { ...form, sent, error, reloaded, save: () => submit(form.page()), value: () => testId(form.page(), f.field).props.value }
}

test('add forms: one started before a reload brought a newer list is refused once, keeps what was typed and then saves', async () => {
  for (const f of ADD_FORMS) {
    const form = await addForm(f)
    form.reloaded() // still empty: it follows the list
    f.fill(form.page)
    const typed = form.value()
    form.reloaded()
    await form.save()
    assert.deepEqual([form.error(), form.value()], [CHANGED, typed], f.name)
    await form.save()
    assert.deepEqual([form.error(), form.value()], ['', f.empty], f.name)
    f.fill(form.page)
    form.reloaded()
    await form.save()
    assert.deepEqual([form.sent, form.error()], [['7:2', '7:3', '7:4'], CHANGED], f.name)
  }
})

test('add forms: an own delete does not refuse the entry being typed, and one emptied by hand follows the list', async () => {
  for (const f of ADD_FORMS) {
    const form = await addForm(f)
    f.fill(form.page)
    await click(form.page(), f.row)
    await form.save()
    assert.deepEqual([form.sent, form.error()], [['7:1', '7:2'], ''], f.name)

    type(form.page(), f.field, '14:00')
    type(form.page(), f.field, f.empty)
    form.reloaded()
    await click(form.page(), f.row)
    assert.deepEqual([form.sent.at(-1), form.error()], ['7:4', ''], f.name)
  }
})

test('list editors: a delete answered after another section reloaded the page does not unguard the next entry', async () => {
  for (const f of ADD_FORMS) {
    let answer = (_: object) => {}
    const sent: string[] = []
    const form = await editor(f.file, f.name, listAt(1), {
      [f.remove]: () => new Promise((done) => (answer = done)),
      [f.save]: async ({ data }: any) => (sent.push(data.seen), STALE),
    })
    const removing = click(form.page(), f.row)
    form.update(listAt(2)) // already without the deleted row
    form.onReload(listAt(2))
    answer({ ok: true, changes: 1 })
    await removing
    f.fill(form.page)
    form.update(listAt(3)) // someone else's change
    await submit(form.page())
    assert.deepEqual(sent, ['7:2'], f.name)
  }
})

test('exception editor: opening a row takes the listed version, also over an entry started before a reload', async () => {
  const form = await addForm(ADD_FORMS[3])
  ADD_FORMS[3].fill(form.page)
  form.reloaded()
  click(form.page(), 'exception-edit-2026-11-02')
  await form.save()
  assert.deepEqual([form.sent, form.error()], [['7:2'], ''])
  click(form.page(), 'exception-edit-2026-11-02')
  click(form.page(), 'exception-cancel')
  form.reloaded()
  await click(form.page(), 'exception-delete-2026-11-02')
  assert.equal(form.sent.at(-1), '7:4')
})

test('add forms: a save refused for a field keeps the version the entry was started from', async () => {
  for (const f of ADD_FORMS) {
    const sent: string[] = []
    const invalid = { ok: false, error: msg('error.zoneHours.invalid'), fields: {} }
    const form = await editor(f.file, f.name, listAt(1), { [f.save]: async ({ data }: any) => (sent.push(data.seen), invalid) })
    f.fill(form.page)
    await submit(form.page())
    form.update(listAt(2)) // someone else's change
    await submit(form.page())
    assert.deepEqual(sent, ['7:1', '7:1'], f.name)
  }
})

test('a short window (400% zoom, very large text): the section links scroll away and a refusal clears only the bars that stay', async () => {
  const short = '[@media(max-height:22rem)]:'
  const { sectionScroll, refusalScroll } = await load<{ sectionScroll: string; refusalScroll: string }>('src/components/config-conflict.ts', ['sectionScroll', 'refusalScroll'], {})
  assert.ok(sectionScroll.split(' ').includes(`${short}scroll-mt-[var(--topbar-height,4rem)]`))
  assert.ok(refusalScroll.split(' ').includes(`${short}scroll-mb-[var(--tabbar-height,0px)]`))
  assert.ok(readFileSync('src/routes/_app.settings.tsx', 'utf8').match(/<nav[^>]*className="([^"]*)"[^>]*data-testid="settings-jump"/)![1].split(' ').includes(`${short}static`))
})
