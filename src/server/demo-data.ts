import type { DatabaseSync } from 'node:sqlite'
import { zonedToEpoch } from '../lib/block-range.ts'
import { addDays, todayIn } from '../lib/dates.ts'
import { DemoText, Origin } from '../lib/stored-values.ts'
import { msg } from '../i18n/core.ts'
import { createCustomer } from './customers.ts'
import { createReservation } from './reservations.ts'
import { createTenant, slugify, type Failure, type Tenant, type TenantsConfig } from './tenants.ts'

// Demonstration data for a platform that never had a restaurant. Everything is invented and says so: surname "Demo",
// @example.com addresses and +1 555-01XX phone numbers, which are reserved for fiction.

export const ERR_DEMO_CONFIRM = msg('error.demo.confirm')
export const ERR_DEMO_NOT_EMPTY = msg('error.demo.notEmpty')
export const ERR_DEMO_DB_EXISTS = msg('error.demo.dbExists', { file: `${slugify(DemoText.restaurant)}.db` })

const CUSTOMERS = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elena', 'Fabio', 'Gina', 'Hugo'].map((first, i) => ({
  name: `${first} Demo`,
  countryCode: '+1',
  phone: `202555010${i}`,
  email: `${first.toLowerCase()}@example.com`,
}))

// Days from today, time, table of the initial floor plan, people, customer.
const BOOKINGS: [number, string, string, number, number, Origin][] = [
  [0, '13:00', '1S', 2, 0, Origin.phone],
  [0, '13:30', '11S', 5, 1, Origin.web],
  [0, '19:30', '2S', 4, 2, Origin.instagram],
  [0, '20:00', '12S', 6, 3, Origin.google],
  [1, '13:00', '1B', 4, 4, Origin.web],
  [1, '19:00', '10J', 2, 5, Origin.phone],
  [1, '20:30', 'VIP1', 6, 0, Origin.restaurant],
  [2, '13:30', '3S', 3, 6, Origin.metaAds],
  [2, '20:00', '4B', 2, 7, Origin.instagram],
  [3, '19:30', '2B', 5, 1, Origin.web],
]

export function createDemoData(platform: DatabaseSync, input: unknown, cfg: TenantsConfig, now = Date.now()): { ok: true; tenant: Tenant } | Failure {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (body.confirm !== true) return { ok: false, error: ERR_DEMO_CONFIRM }
  // Any row, deleted restaurants included.
  if (platform.prepare('SELECT 1 FROM tenants LIMIT 1').get()) return { ok: false, error: ERR_DEMO_NOT_EMPTY }
  const must = (r: { ok: true } | Failure) => {
    if (!r.ok) throw new Error(`Demonstration data refused: ${r.error.key}`)
  }
  const restaurant = { name: DemoText.restaurant, adminEmail: body.adminEmail, adminPassword: body.adminPassword }
  const created = createTenant(platform, restaurant, cfg, now, (db, adminId, timezone) => {
    for (const [i, c] of CUSTOMERS.entries()) must(createCustomer(db, { ...c, notes: DemoText.customerNote, vip: i === 0 }, adminId, now))
    const today = todayIn(timezone, now)
    // Booked "at the start of today", so today's bookings are accepted whatever time the data is loaded.
    const startOfDay = zonedToEpoch(today, '00:00', timezone)
    for (const [day, time, tableId, pax, customer, origin] of BOOKINGS) {
      const reservation = { customer: CUSTOMERS[customer], date: addDays(today, day), time, pax, tableId, origin, notes: DemoText.bookingNote }
      must(createReservation(db, reservation, adminId, startOfDay, timezone))
    }
    // Only that check needs the start of the day: what was written is dated when it was loaded, not before the restaurant.
    for (const table of ['bookings', 'notifications']) db.prepare(`UPDATE ${table} SET created_at = ?`).run(now)
  })
  // The identifier is fixed and there is no restaurant, so a taken one means that its database file is already there.
  if (!created.ok && created.fields?.slug) return { ok: false, error: ERR_DEMO_DB_EXISTS }
  return created
}
