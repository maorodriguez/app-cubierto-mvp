import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import {
  BookingStatus,
  BookingType,
  ChangeLogKind,
  LimitKind,
  NotificationType,
  Origin,
  ScheduleKind,
  TenantStatus,
  values,
} from '../src/lib/stored-values.ts'

const sql = (dir: string) =>
  readdirSync(dir)
    .sort()
    .map((f) => readFileSync(`${dir}/${f}`, 'utf8'))
    .join('\n')

// Values listed in `<column> ... CHECK (<column> IN (...))`, optionally scoped to the CREATE TABLE that holds it.
function checkValues(source: string, table: string, column: string): string[] {
  const body = source.match(new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? ''
  const found = [...body.matchAll(new RegExp(`CHECK \\(${column} IN \\(([^)]*)\\)`, 'g'))]
  const alter = [...source.matchAll(new RegExp(`ALTER TABLE ${table} ADD COLUMN ${column}[^\\n]*CHECK \\(${column} IN \\(([^)]*)\\)`, 'g'))]
  const list = [...found, ...alter].flatMap((m) => [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!))
  return list
}

const tenant = sql('migrations')
const platform = sql('platform-migrations')
const same = (actual: string[], expected: readonly string[]) => assert.deepEqual([...actual].sort(), [...expected].sort())

test('booking status matches the CHECK of bookings.status', () => {
  const m = tenant.match(/status TEXT NOT NULL CHECK \(status IN \(([^)]*)\)/)
  assert.ok(m)
  same([...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!), values(BookingStatus))
})

test('booking type matches the CHECK of bookings.type', () => {
  same(checkValues(tenant, 'bookings', 'type'), values(BookingType))
})

test('origin matches the CHECK of customers/bookings origin', () => {
  const m = tenant.match(/CHECK \(origin IN \(([^)]*)\)/)
  assert.ok(m)
  same([...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!), values(Origin))
})

test('notification type matches the CHECK of notifications.type', () => {
  same(checkValues(tenant, 'notifications', 'type'), values(NotificationType))
})

test('schedule kind, limit kind and change-log kind match their CHECKs', () => {
  same(checkValues(tenant, 'schedules', 'kind'), values(ScheduleKind))
  same(checkValues(tenant, 'capacity_limits', 'kind'), values(LimitKind))
  same(checkValues(tenant, 'config_log', 'kind'), values(ChangeLogKind))
})

test('tenant status matches the CHECK of tenants.status', () => {
  same(checkValues(platform, 'tenants', 'status'), values(TenantStatus))
})

// The Spanish stored vocabulary is named in src/lib/stored-values.ts only: the rest of the code uses the constants.
// ('reserva', 'reservas', 'personas' and 'restaurante' are also ordinary UI words, so they are not checked here.)
test('no file outside stored-values.ts writes a stored Spanish value as a literal', () => {
  const stored = ['proxima', 'sentada', 'finalizada', 'cancelada', 'telefono', 'metaads', 'activo', 'suspendido', 'horario', 'regla', 'atencion']
  const literal = new RegExp(`['"\`](${[...stored, 'reserva\\.(?:creada|actualizada|cancelada)'].join('|')})['"\`]`)
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []))
  const offenders = ['src', 'server', 'scripts']
    .flatMap(files)
    .filter((f) => !f.endsWith('stored-values.ts') && !f.endsWith('routeTree.gen.ts'))
    .filter((f) => literal.test(readFileSync(f, 'utf8')))
  assert.deepEqual(offenders, [])
})
