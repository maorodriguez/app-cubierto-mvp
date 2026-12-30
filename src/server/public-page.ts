import type { DatabaseSync } from 'node:sqlite'
import { withTenantDatabase } from './tenants.ts'
import { TenantUnavailableError } from './context.ts'
import { readSchedule } from './availability.ts'
import { WEEKDAY_ORDER, type DaySchedule } from '../lib/availability.ts'
import { ScheduleKind, TenantStatus } from '../lib/stored-values.ts'

// The public pages under /r (docs/public-page.md). The two resolvers below are the only ways a public route gets a database.

// `tenantId` never leaves the server.
export type PublicRestaurant = { db: DatabaseSync; tenantId: number; name: string; tz: string }

// What the page shows, and all that reaches the browser. `hours` is null when no day is defined; a null day is undefined.
export type PublicPage = {
  name: string
  address: string | null
  phone: string | null
  email: string | null
  hours: { weekday: number; day: DaySchedule | null }[] | null
}

type Row = { id: number; slug: string; name: string; timezone: string; dbPath: string; pageOn: number }

// One indexed read: unknown, malformed, suspended, deleted and (unless `evenOff`) switched off are all "no row".
function findRow(platform: DatabaseSync, slug: unknown, evenOff: boolean): Row | undefined {
  if (typeof slug !== 'string') return undefined
  return platform
    .prepare('SELECT id, slug, name, timezone, db_path AS dbPath, public_page AS pageOn FROM tenants WHERE slug = ? AND status = ? AND deleted_at IS NULL AND (public_page = 1 OR ?)')
    .get(slug, TenantStatus.active, evenOff ? 1 : 0) as Row | undefined
}

function open(r: Row): PublicRestaurant {
  const db = withTenantDatabase(r, (open) => open)
  if (!db) throw new TenantUnavailableError()
  return { db, tenantId: r.id, name: r.name, tz: r.timezone }
}

// The switch as stored, for the staff screens: `tenantId` comes from the session, never from a request.
export function readPublicPageSwitch(platform: DatabaseSync, tenantId: number): { on: boolean; updatedAt: number | null; updatedBy: number | null } {
  const r = platform.prepare('SELECT public_page AS pageOn, public_page_updated_at AS updatedAt, public_page_updated_by AS updatedBy FROM tenants WHERE id = ?').get(tenantId) as { pageOn: number; updatedAt: number | null; updatedBy: number | null }
  return { on: r.pageOn === 1, updatedAt: r.updatedAt, updatedBy: r.updatedBy }
}

// For the page and for counting scans: respects the switch. Throws TenantUnavailableError if the database does not open.
export function publicRestaurant(platform: DatabaseSync, slug: unknown): PublicRestaurant | null {
  const row = findRow(platform, slug, false)
  return row ? open(row) : null
}

// For survey links only: ignores the switch and says where it stands. With the page off, a database that does not open
// is "no restaurant": a 503 would reveal that it exists.
export function surveyRestaurant(platform: DatabaseSync, slug: unknown): (PublicRestaurant & { pageOn: boolean }) | null {
  const row = findRow(platform, slug, true)
  if (!row) return null
  try {
    return { ...open(row), pageOn: row.pageOn === 1 }
  } catch (err) {
    if (err instanceof TenantUnavailableError && !row.pageOn) return null
    throw err
  }
}

// `onShown` runs once the page's data has been read: a load that fails counts nothing.
export function publicPage(platform: DatabaseSync, slug: unknown, onShown?: (restaurant: PublicRestaurant) => void): PublicPage | null {
  const restaurant = publicRestaurant(platform, slug)
  if (!restaurant) return null
  const { db, name } = restaurant
  const contact = db.prepare('SELECT address, phone, email FROM public_contact').get() as Pick<PublicPage, 'address' | 'phone' | 'email'> | undefined
  const week = readSchedule(db, ScheduleKind.service)
  const page: PublicPage = {
    name,
    address: contact?.address ?? null,
    phone: contact?.phone ?? null,
    email: contact?.email ?? null,
    hours: Object.keys(week).length ? WEEKDAY_ORDER.map((weekday) => ({ weekday, day: week[weekday] ?? null })) : null,
  }
  onShown?.(restaurant)
  return page
}
