import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tr } from '../src/i18n/core.ts'
import { DEFAULT_RULES, checkReservation, hoursToMinutes, minutesToHours, rulesInputSchema } from '../src/lib/availability.ts'
import { getRules, saveRules } from '../src/server/availability.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { ERR_PAST_TIME, createReservation, updateReservation } from '../src/server/reservations.ts'
import { createTenant } from '../src/server/tenants.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { es, freshDb, tenantDb } from './helpers.ts'
import { find, i18n, load, reactFakes, render } from './load-component.ts'

const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 19, 20, 0) // Mon Oct 19 15:00 in Bogotá

const input = (over: Record<string, unknown> = {}) => ({
  customer: { name: 'Ana Pétest', countryCode: '+57', phone: '3001234567' },
  date: '2026-10-19',
  time: '20:00',
  pax: 2,
  tableId: '5S',
  origin: 'telefono',
  ...over,
})
const rules = (db: ReturnType<typeof freshDb>, anticipationMinutes: number) =>
  assert.ok(saveRules(db, { rotationMinutes: 120, anticipationMinutes, maxAdvanceDays: null }, 1, NOW).ok)

test('a new booking for a time that already passed today is rejected even with no lead time', () => {
  const db = freshDb()
  const r = createReservation(db, input({ time: '14:59' }), 1, NOW, TZ)
  assert.deepEqual(r, { ok: false, error: ERR_PAST_TIME, fields: { time: ERR_PAST_TIME } })
  assert.equal(es(ERR_PAST_TIME), 'La hora de la reserva ya pasó')
  assert.equal(createReservation(db, input({ time: '15:00' }), 1, NOW, TZ).ok, true) // the current minute has not passed
  assert.equal(createReservation(db, input({ date: '2026-10-20', time: '09:00' }), 1, NOW, TZ).ok, true)
})

test('"passed" is measured in the restaurant time zone', () => {
  const db = freshDb()
  assert.equal(createReservation(db, input({ time: '16:00' }), 1, NOW, TZ).ok, true) // 15:00 in Bogotá
  const r = createReservation(db, input({ time: '16:00', tableId: '6S' }), 1, NOW, 'Europe/Madrid') // 22:00 there
  assert.equal(!r.ok && r.error, ERR_PAST_TIME)
})

test('editing a booking is not affected by the new-booking check', () => {
  const db = freshDb()
  const made = createReservation(db, input(), 1, NOW, TZ)
  assert.ok(made.ok)
  const edit = { date: '2026-10-19', time: '14:00', pax: 2, tableId: '5S', origin: 'telefono' }
  assert.equal(updateReservation(db, made.reservation.id, edit, 1, NOW, TZ).ok, true)
})

test('the minimum lead time counts across midnight', () => {
  const db = freshDb()
  rules(db, 120)
  const at2330 = Date.UTC(2026, 9, 20, 4, 30) // Oct 19 23:30 in Bogotá
  const r = createReservation(db, input({ date: '2026-10-20', time: '00:30' }), 1, at2330, TZ)
  assert.equal(!r.ok && es(r.error), 'La reserva necesita al menos 2 horas de anticipación')
  assert.equal(createReservation(db, input({ date: '2026-10-20', time: '01:30' }), 1, at2330, TZ).ok, true)
})

test('walk-ins are not subject to the lead time or the past-time check', () => {
  const db = freshDb()
  rules(db, 1440)
  assert.equal(seatWalkIn(db, { tableId: '5S', pax: 2, userId: 1 }, NOW, TZ).ok, true)
})

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

test('a new restaurant starts with 1 hour of lead time; a database without the setting keeps none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const c = createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: TZ })
  assert.ok(c.ok)
  const db = tenantDb(platform, c.tenant.id)!
  assert.equal(getRules(db).anticipationMinutes, 60)
  const soon = createReservation(db, input({ time: '15:30' }), 1, NOW, TZ)
  assert.equal(!soon.ok && es(soon.error), 'La reserva necesita al menos 1 hora de anticipación')
  assert.equal(createReservation(db, input({ time: '16:00' }), 1, NOW, TZ).ok, true)
  assert.equal(getRules(freshDb()).anticipationMinutes, 0) // an existing restaurant that never saved the rule
})

test('the lead time is typed in hours and stored in minutes without altering saved values', () => {
  assert.equal(hoursToMinutes('1'), 60)
  assert.equal(hoursToMinutes('1,5'), 90)
  assert.equal(hoursToMinutes('0'), 0)
  assert.equal(hoursToMinutes(' '), undefined)
  for (let m = 0; m <= 1440; m++) assert.equal(hoursToMinutes(String(m / 60)), m) // what the editor shows saves back unchanged
  const bad = (hours: string) => rulesInputSchema.safeParse({ rotationMinutes: 120, anticipationMinutes: hoursToMinutes(hours), maxAdvanceDays: null }).error?.issues.length
  assert.equal(bad('24'), undefined)
  assert.ok(bad('25'))
  assert.ok(bad('-1'))
  assert.ok(bad('abc'))
  const tooMany = rulesInputSchema.safeParse({ rotationMinutes: 120, anticipationMinutes: hoursToMinutes('25'), maxAdvanceDays: null })
  assert.equal(es(JSON.parse(tooMany.error!.issues[0].message)), 'Máximo 24 horas')
})

test('a past date is left to the past-date rule, not reported as too little notice', () => {
  assert.equal(checkReservation({ ...DEFAULT_RULES, anticipationMinutes: 60 }, { date: '2026-10-18', time: '20:00' }, { date: '2026-10-19', time: '15:00' }), null)
})

test('the refusal says the minimum notice in hours, with the decimal mark of the language', () => {
  const refusal = (anticipationMinutes: number) => checkReservation({ ...DEFAULT_RULES, anticipationMinutes }, { date: '2026-10-19', time: '15:00' }, { date: '2026-10-19', time: '15:00' })!.error
  for (const [minutes, spanish, english] of [
    [10, '0,17 horas', '0.17 hours'],
    [60, '1 hora', '1 hour'],
    [90, '1,5 horas', '1.5 hours'],
    [1440, '24 horas', '24 hours'],
  ] as const) {
    assert.equal(tr('es', refusal(minutes)), `La reserva necesita al menos ${spanish} de anticipación`)
    assert.equal(tr('en', refusal(minutes)), `The booking needs at least ${english} of notice`)
  }
})

test('the settings editor shows the stored minutes as short hours that save back unchanged', async () => {
  for (let m = 0; m <= 1440; m++) assert.equal(hoursToMinutes(String(minutesToHours(m))), m)
  for (const [anticipationMinutes, shown] of [[10, '0.17'], [90, '1.5'], [60, '1']] as const) {
    const page = await render('src/components/config/rules-editor.tsx', 'RulesEditor', { rules: { rotationMinutes: 90, anticipationMinutes, maxAdvanceDays: null }, stamps: {}, timezone: 'America/Bogota' }, { Field: () => null })
    assert.equal(find(page, (e) => e.props['data-testid'] === 'anticipation')!.props.value, shown)
  }
})

test('the settings editor writes the hours with the decimal mark of the language, also after switching it', async () => {
  const props = { rules: { rotationMinutes: 90, anticipationMinutes: 90, maxAdvanceDays: null }, stamps: {}, timezone: 'America/Bogota' }
  let locale: 'es' | 'en' = 'es'
  const react = reactFakes()
  const fakes = { ...react.fakes, useT: () => i18n(locale)(), useRouter: () => ({ invalidate: async () => {} }), Field: () => null }
  const { RulesEditor } = await load<any>('src/components/config/rules-editor.tsx', ['RulesEditor'], fakes)
  const view = react.mount(() => RulesEditor(props))
  const shown = () => find(view.current, (e) => e.props['data-testid'] === 'anticipation')!.props.value
  assert.equal(shown(), '1,5')
  locale = 'en'
  view.rerender()
  assert.equal(shown(), '1.5')
  locale = 'es'
  view.rerender()
  assert.equal(shown(), '1,5')
})

test('values read again from the server are shown with the comma, and save back the same minutes', async () => {
  const at = (anticipationMinutes: number, stamp: number) => ({ rules: { rotationMinutes: 90, anticipationMinutes, maxAdvanceDays: null }, stamps: { anticipationMinutes: { at: stamp, by: 'ana@x.co' } }, timezone: TZ })
  let props = at(60, 1)
  const react = reactFakes()
  const sent: any[] = []
  const saveRules = async ({ data }: any) => (sent.push(data.form), { ok: true, changes: 0 })
  const fakes = { ...react.fakes, useT: i18n('es'), useRouter: () => ({ invalidate: async () => {} }), Field: () => null, saveRules }
  const { RulesEditor } = await load<any>('src/components/config/rules-editor.tsx', ['RulesEditor'], fakes)
  const view = react.mount(() => RulesEditor(props))
  props = at(10, 2) // someone else saved
  view.rerender()
  assert.equal(find(view.current, (e) => e.props['data-testid'] === 'anticipation')!.props.value, '0,17')
  await find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault: () => {} })
  assert.equal(sent[0].anticipationMinutes, 10)
})
