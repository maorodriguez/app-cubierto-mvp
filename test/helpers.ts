import { getBooking } from '../src/server/bookings.ts'
import { getOccupation } from '../src/server/floor-plan.ts'
import { releaseTable } from '../src/server/walk-ins.ts'
import { tr, type Msg } from '../src/i18n/core.ts'
import { getTenant, openTenantDb } from '../src/server/tenants.ts'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'

// The database of a restaurant by its id, for assertions; null for one that is deleted or unknown.
export const tenantDb = (platform: DatabaseSync, id: number): DatabaseSync | null => {
  const t = getTenant(platform, id)
  return t && t.deletedAt === null ? openTenantDb(t.dbPath) : null
}

// db.ts uses Vite's import.meta.glob; here the same migrations are applied by reading them from disk.
export function freshDb() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x'), (2, 'b@x.co', 'x')")
  return db
}

// Spanish rendering of a message (or of a text), to assert what the Spanish interface shows.
export const es = (m: Msg | string | null | undefined): string => (m == null ? '' : typeof m === 'string' ? m : tr('es', m))
export const esFields = (f: Record<string, Msg> | undefined): Record<string, string> => Object.fromEntries(Object.entries(f ?? {}).map(([k, m]) => [k, es(m)]))

// The seating time a screen showing the row as it is now would send.
export const seatedAt = (db: DatabaseSync, id: number) => getBooking(db, id)?.seatedAt ?? null

// Frees a table the way an up-to-date screen does: naming the party it shows.
export function release(db: DatabaseSync, tableId: string, userId = 1, now?: number) {
  const current = getOccupation(db, tableId)
  return releaseTable(db, { tableId, bookingId: current?.bookingId ?? 0, seatedAt: current?.seatedAt ?? 0, userId }, now)
}
