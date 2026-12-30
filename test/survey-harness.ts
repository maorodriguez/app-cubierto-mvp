import './api-harness.ts'
import { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { closeTenantDb, createTenant, openTenantDb, tenantsConfig, type Tenant } from '../src/server/tenants.ts'
import { createSurveyLink } from '../src/server/surveys.ts'
import { BookingStatus, BookingType } from '../src/lib/stored-values.ts'

// Fake restaurants with their bookings, for the survey tests.
export const NOW = Date.UTC(2026, 9, 19, 17, 0) // Oct 19, noon in Bogotá
export const TZ = 'America/Bogota'
export const DAY = 24 * 60 * 60_000

const root = mkdtempSync(join(tmpdir(), 'cubierto-surveys-'))
after(() => rmSync(root, { recursive: true, force: true }))

export const platform = openPlatform(':memory:')
platform.exec("INSERT INTO platform_admins (id, email, password_hash, created_at) VALUES (1, 'root@x.co', 'x', 0)")
const cfg = tenantsConfig({ NODE_ENV: 'test', TENANTS_DIR: root })

export type House = Tenant & { db: DatabaseSync; userId: number }
export function restaurant(slug: string): House {
  const r = createTenant(platform, { name: `Casa ${slug}`, slug, adminEmail: `${slug}@x.co`, adminPassword: 'password-1234' }, cfg)
  assert.ok(r.ok)
  const db = openTenantDb(r.tenant.dbPath)
  return { ...r.tenant, db, userId: (db.prepare('SELECT id FROM users').get() as { id: number }).id }
}
export const switchPage = (t: Tenant, on: boolean) => platform.prepare('UPDATE tenants SET public_page = ? WHERE id = ?').run(on ? 1 : 0, t.id)
export const corrupt = (t: Tenant) => {
  closeTenantDb(t.dbPath)
  for (const f of [t.dbPath, `${t.dbPath}-wal`, `${t.dbPath}-shm`]) rmSync(f, { force: true })
  writeFileSync(t.dbPath, 'this is not a database, not at all, and long enough to have a header'.repeat(4))
}

// Each booking gets a table of its own: two seated ones cannot share it.
let used = 0
export function booking(h: House, status: string = BookingStatus.finished, type: string = BookingType.reservation, finishedAt = NOW): number {
  const tables = h.db.prepare('SELECT id FROM tables ORDER BY id').all() as { id: string }[]
  const customer = type === BookingType.walkIn ? null : Number(h.db.prepare('INSERT INTO customers (name, country_code, phone, search, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run('Zoila Prueba', '+57', `30000000${++used}`, 'zoila prueba').lastInsertRowid)
  return Number(
    h.db
      .prepare("INSERT INTO bookings (type, table_id, pax, status, date, time, customer_id, created_by, created_at, seated_at, finished_at) VALUES (?, ?, 2, ?, '2026-10-19', '12:00', ?, ?, 0, 0, ?)")
      .run(type, tables[used++ % tables.length].id, status, customer, h.userId, status === BookingStatus.finished ? finishedAt : null).lastInsertRowid,
  )
}
export const setStatus = (h: House, id: number, status: string) => h.db.prepare('UPDATE bookings SET status = ?, finished_at = coalesce(finished_at, 0) WHERE id = ?').run(status, id)

export function link(h: House, bookingId = booking(h), seen: number | null = null, now = NOW): string {
  const res = createSurveyLink(h.db, { bookingId, seen, userId: h.userId }, TZ, now)
  assert.ok(res.ok)
  return res.token
}

export const stored = (h: House, bookingId: number) => ({ ...(h.db.prepare('SELECT * FROM surveys WHERE booking_id = ?').get(bookingId) as Record<string, unknown>) })

export function logged<T>(run: () => T): { value: T; lines: string[] } {
  const log = mock.method(console, 'error', () => {})
  try {
    return { value: run(), lines: log.mock.calls.map((c) => String(c.arguments[0])) }
  } finally {
    log.mock.restore()
  }
}
