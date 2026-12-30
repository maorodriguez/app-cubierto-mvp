import type { DatabaseSync } from 'node:sqlite'
import { PAGE_SIZE, blacklistSchema, customerFormSchema, normalizePage, type CustomerFilters, type CustomerFormData } from '../lib/customers.ts'
import { normalize } from '../lib/text.ts'
import { listBookingsByCustomer } from './bookings.ts'
import { fieldErrors, looksLikePhone, normalizePhone, type Reservation, type ReservationCustomer } from '../lib/reservations.ts'
import { BookingStatus, BookingType } from '../lib/stored-values.ts'
import type { TagInfo } from '../lib/tags.ts'
import { applyCustomerTags, checkCustomerTags, inTransaction, tagExists, tagsOfCustomers } from './tags.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export const SEARCH_LIMIT = 8
export const SEARCH_MIN_CHARS = 2
export const HISTORY_LIMIT = 100

export const ERR_INVALID_CUSTOMER = msg('error.customer.invalid')
export const ERR_DUP_PHONE = msg('error.customer.duplicatePhone')
export const ERR_NO_CUSTOMER = msg('error.customer.missing')
export const ERR_BLOCKED_CUSTOMER = msg('error.customer.blocked')
export const errBlockedCustomer = (reason: string) => msg('error.customer.blockedWithReason', { reason })

type Row = {
  id: number
  name: string
  country_code: string
  phone: string
  email: string | null
  vip: number
  birthday: string | null
  notes: string | null
  blocked: number
  blocked_reason: string | null
  blocked_at: number | null
  blocked_by: number | null
}

const COLUMNS = 'id, name, country_code, phone, email, vip, birthday, notes, blocked, blocked_reason, blocked_at, blocked_by'

export type Customer = ReservationCustomer & { email: string | null }
export type CustomerRecord = Customer & { birthday: string | null; notes: string | null; blockedReason: string | null; blockedAt: number | null; blockedBy: number | null }

export type Failure = { ok: false; error: Msg; fields?: Record<string, Msg> }

const toCustomer = (r: Row): Customer => ({
  id: r.id,
  name: r.name,
  countryCode: r.country_code,
  phone: r.phone,
  email: r.email,
  vip: r.vip === 1,
  blocked: r.blocked === 1,
})

const toRecord = (r: Row): CustomerRecord => ({
  ...toCustomer(r),
  birthday: r.birthday,
  notes: r.notes,
  blockedReason: r.blocked_reason,
  blockedAt: r.blocked_at,
  blockedBy: r.blocked_by,
})

// Text the list and the autocomplete search in: normalized name + phone + email in lowercase.
export const searchText = (name: string, phone: string, email?: string | null) =>
  `${normalize(name)} ${phone}${email ? ` ${email.toLowerCase()}` : ''}`

// Reuses the customer who already has that dialing code + phone without overwriting their data; only fills in the email if it was missing.
export function findOrCreateCustomer(
  db: DatabaseSync,
  input: { name: string; countryCode: string; phone: string; email?: string },
  now = Date.now(),
): { customer: Customer; created: boolean } {
  const phone = normalizePhone(input.phone)
  const existing = db.prepare(`SELECT ${COLUMNS} FROM customers WHERE country_code = ? AND phone = ?`).get(input.countryCode, phone) as Row | undefined
  if (existing) {
    if (!existing.email && input.email) {
      db.prepare('UPDATE customers SET email = ?, search = ? WHERE id = ?').run(input.email, searchText(existing.name, existing.phone, input.email), existing.id)
      existing.email = input.email
    }
    return { customer: toCustomer(existing), created: false }
  }
  const res = db
    .prepare('INSERT INTO customers (name, country_code, phone, email, search, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(input.name, input.countryCode, phone, input.email ?? null, searchText(input.name, phone, input.email), now)
  return {
    customer: { id: Number(res.lastInsertRowid), name: input.name, countryCode: input.countryCode, phone, email: input.email ?? null, vip: false, blocked: false },
    created: true,
  }
}

// The blacklisted customer with that dialing code + phone (the identity findOrCreateCustomer reuses), or null. `phone` must be normalized.
export function blockedByPhone(db: DatabaseSync, countryCode: string, phone: string): { id: number; reason: string | null } | null {
  const row = db.prepare('SELECT id, blocked_reason FROM customers WHERE country_code = ? AND phone = ? AND blocked = 1').get(countryCode, phone) as
    | { id: number; blocked_reason: string | null }
    | undefined
  return row ? { id: row.id, reason: row.blocked_reason } : null
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

// The text condition of every customer search (the table must be aliased `c`). A phone typed with its dialing code, as the screens show it
// ("+57 300 123 4567"), is also matched against code + phone, from the start. The text as typed is looked for too: a name may hold "+ 1".
export function customerTextMatch(query: string) {
  const typed = escapeLike(normalize(query))
  const needle = looksLikePhone(query) ? escapeLike(normalizePhone(query)) : typed
  return {
    sql: "(c.search LIKE ? ESCAPE '\\' OR c.search LIKE ? ESCAPE '\\' OR c.country_code || c.phone LIKE ? ESCAPE '\\')",
    params: [`%${needle}%`, `%${typed}%`, `${needle}%`],
    needle,
    typed,
  }
}

// Searches by name (accent- and case-insensitive), phone or email; matches at the start first, then by name.
export function searchCustomers(db: DatabaseSync, query: string): Customer[] {
  const q = query.trim()
  if (q.length < SEARCH_MIN_CHARS) return []
  const { sql, params, needle, typed } = customerTextMatch(q)
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM customers c
       WHERE ${sql}
       ORDER BY (search LIKE ? ESCAPE '\\') DESC, (search LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR country_code || phone LIKE ? ESCAPE '\\') DESC, name
       LIMIT ?`,
    )
    // A name written like a phone ("+ 1") goes first: the numbers under that code must not push it out. '' matches nothing.
    .all(...params, typed === needle ? '' : `%${typed}%`, `${needle}%`, `${needle}%`, `${needle}%`, SEARCH_LIMIT) as Row[]
  return rows.map(toCustomer)
}

export function getCustomer(db: DatabaseSync, id: number): CustomerRecord | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM customers WHERE id = ?`).get(id) as Row | undefined
  return row ? toRecord(row) : null
}

// Phone already used by another customer (excluding `exceptId` when editing).
const phoneTaken = (db: DatabaseSync, countryCode: string, phone: string, exceptId?: number) =>
  !!db.prepare('SELECT 1 FROM customers WHERE country_code = ? AND phone = ? AND id IS NOT ?').get(countryCode, phone, exceptId ?? null)

const dupPhone: Failure = { ok: false, error: ERR_DUP_PHONE, fields: { phone: ERR_DUP_PHONE } }

function parse(input: unknown): { ok: true; data: CustomerFormData } | Failure {
  const parsed = customerFormSchema.safeParse(input)
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: ERR_INVALID_CUSTOMER, fields: fieldErrors(parsed.error) }
}

// Creates a customer from the database. Unlike findOrCreateCustomer it does not silently reuse: an already used phone is rejected.
export function createCustomer(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): { ok: true; customer: CustomerRecord } | Failure {
  const p = parse(input)
  if (!p.ok) return p
  const d = p.data
  if (phoneTaken(db, d.countryCode, d.phone)) return dupPhone
  const tags = d.tagIds ? checkCustomerTags(db, d.tagIds) : null
  if (tags && !tags.ok) return tags
  let id: number
  try {
    // The customer and their tags are saved together or not at all.
    id = inTransaction(db, () => {
      const res = db
        .prepare(
          `INSERT INTO customers (name, country_code, phone, email, birthday, notes, vip, search, created_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(d.name, d.countryCode, d.phone, d.email ?? null, d.birthday ?? null, d.notes ?? null, d.vip ? 1 : 0, searchText(d.name, d.phone, d.email), now, userId)
      const newId = Number(res.lastInsertRowid)
      if (tags) applyCustomerTags(db, newId, tags.ids)
      return newId
    })
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) return dupPhone
    throw err
  }
  return { ok: true, customer: getCustomer(db, id)! }
}

// Replaces the seven fields of the customer; their bookings stay linked by customer_id, which does not change.
export function updateCustomer(db: DatabaseSync, id: number, input: unknown, userId: number, now = Date.now()): { ok: true; customer: CustomerRecord } | Failure {
  const p = parse(input)
  if (!p.ok) return p
  const d = p.data
  if (!db.prepare('SELECT 1 FROM customers WHERE id = ?').get(id)) return { ok: false, error: ERR_NO_CUSTOMER }
  if (phoneTaken(db, d.countryCode, d.phone, id)) return dupPhone
  const tags = d.tagIds ? checkCustomerTags(db, d.tagIds) : null
  if (tags && !tags.ok) return tags
  try {
    inTransaction(db, () => {
      db.prepare(
        `UPDATE customers SET name = ?, country_code = ?, phone = ?, email = ?, birthday = ?, notes = ?, vip = ?, search = ?, updated_at = ?, updated_by = ?
         WHERE id = ?`,
      ).run(d.name, d.countryCode, d.phone, d.email ?? null, d.birthday ?? null, d.notes ?? null, d.vip ? 1 : 0, searchText(d.name, d.phone, d.email), now, userId, id)
      if (tags) applyCustomerTags(db, id, tags.ids)
    })
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) return dupPhone
    throw err
  }
  return { ok: true, customer: getCustomer(db, id)! }
}

// Turns the VIP mark on or off without touching anything else. Idempotent: if it already has that value it does not write.
export function setCustomerVip(db: DatabaseSync, id: number, vip: boolean, userId: number, now = Date.now()): { ok: true; customer: CustomerRecord } | Failure {
  const row = db.prepare('SELECT vip FROM customers WHERE id = ?').get(id) as { vip: number } | undefined
  if (!row) return { ok: false, error: ERR_NO_CUSTOMER }
  if ((row.vip === 1) !== vip) db.prepare('UPDATE customers SET vip = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(vip ? 1 : 0, now, userId, id)
  return { ok: true, customer: getCustomer(db, id)! }
}

// Replaces the customer's tags with exactly these (deduplicated; up to MAX_TAGS_PER_CUSTOMER, all of them existing). Idempotent; it does not touch the rest of the data.
export function setCustomerTags(db: DatabaseSync, id: number, tagIds: number[]): { ok: true; tags: TagInfo[] } | Failure {
  if (!db.prepare('SELECT 1 FROM customers WHERE id = ?').get(id)) return { ok: false, error: ERR_NO_CUSTOMER }
  const checked = checkCustomerTags(db, tagIds)
  if (!checked.ok) return checked
  inTransaction(db, () => applyCustomerTags(db, id, checked.ids))
  return { ok: true, tags: tagsOfCustomers(db, [id]).get(id) ?? [] }
}

// Turns the blacklist mark on or off. Idempotent: turning it on again with the same reason (or none) does not write; with another reason
// it replaces it. Turning it off clears the reason. Every real change records who and when.
export function setCustomerBlocked(db: DatabaseSync, id: number, input: unknown, userId: number, now = Date.now()): { ok: true; customer: CustomerRecord } | Failure {
  const parsed = blacklistSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_CUSTOMER, fields: fieldErrors(parsed.error) }
  const row = db.prepare('SELECT blocked, blocked_reason FROM customers WHERE id = ?').get(id) as { blocked: number; blocked_reason: string | null } | undefined
  if (!row) return { ok: false, error: ERR_NO_CUSTOMER }
  const { blocked, reason } = parsed.data
  const was = row.blocked === 1
  const change = blocked ? !was || (reason !== undefined && reason !== row.blocked_reason) : was
  if (change) {
    const kept = blocked ? (reason ?? (was ? row.blocked_reason : null)) : null
    db.prepare('UPDATE customers SET blocked = ?, blocked_reason = ?, blocked_at = ?, blocked_by = ? WHERE id = ?').run(blocked ? 1 : 0, kept, now, userId, id)
  }
  return { ok: true, customer: getCustomer(db, id)! }
}

// --- List, summary and figures ---

export type CustomerRow = CustomerRecord & {
  bookings: number // without cancelled
  arrived: number // seated and finished
  last: string | null // most recent date not after today and not cancelled
  next: string | null // nearest date from today that is still upcoming
  tags: TagInfo[] // by name
}

export type CustomerPage = { items: CustomerRow[]; total: number; page: number; pages: number; pageSize: number }

type StatsRow = Row & { bookings: number; arrived: number; last: string | null; next: string | null }

// Figures per customer in a single aggregated query over the bookings (not the walk-ins).
const STATS = `
  SELECT customer_id,
         SUM(CASE WHEN status <> '${BookingStatus.cancelled}' THEN 1 ELSE 0 END) AS bookings,
         SUM(CASE WHEN status IN ('${BookingStatus.seated}', '${BookingStatus.finished}') THEN 1 ELSE 0 END) AS arrived,
         MAX(CASE WHEN status <> '${BookingStatus.cancelled}' AND date <= ? THEN date END) AS last,
         MIN(CASE WHEN status = '${BookingStatus.upcoming}' AND date >= ? THEN date END) AS next
  FROM bookings WHERE type = '${BookingType.reservation}' AND customer_id IS NOT NULL GROUP BY customer_id`

const WITH_STATS = `
  SELECT c.id, c.name, c.country_code, c.phone, c.email, c.vip, c.birthday, c.notes, c.blocked, c.blocked_reason, c.blocked_at, c.blocked_by,
         COALESCE(s.bookings, 0) AS bookings, COALESCE(s.arrived, 0) AS arrived, s.last, s.next
  FROM customers c LEFT JOIN (${STATS}) s ON s.customer_id = c.id`

const ORDER: Record<CustomerFilters['sort'], string> = {
  // search starts with the normalized name: alphabetical order ignoring accents and case.
  name: 'c.search, c.id',
  bookings: 'bookings DESC, c.search, c.id',
  last: 's.last IS NULL, s.last DESC, c.search, c.id',
}

// An unknown tag in the criteria (for example deleted after the URL was saved) is ignored, like any other invalid value.
function conditions(db: DatabaseSync, f: CustomerFilters, today: string): { where: string; params: (string | number)[] } {
  const conds: string[] = []
  const params: (string | number)[] = []
  const q = f.q.trim()
  if (q) {
    const match = customerTextMatch(q)
    conds.push(match.sql)
    params.push(...match.params)
  }
  if (f.vip === 'vip') conds.push('c.vip = 1')
  if (f.vip === 'no') conds.push('c.vip = 0')
  if (f.blocked === 'blocked') conds.push('c.blocked = 1')
  if (f.blocked === 'no') conds.push('c.blocked = 0')
  if (typeof f.tag === 'number' && tagExists(db, f.tag)) {
    conds.push('c.id IN (SELECT customer_id FROM customer_tags WHERE tag_id = ?)')
    params.push(f.tag)
  }
  if (f.email === 'with') conds.push("c.email IS NOT NULL AND c.email <> ''")
  if (f.email === 'without') conds.push("(c.email IS NULL OR c.email = '')")
  if (f.birthday) {
    conds.push('c.birthday LIKE ?')
    params.push(`${today.slice(5, 7)}-%`)
  }
  return { where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params }
}

// The rows with their figures and their tags (one extra query for all of them).
function withTags(db: DatabaseSync, rows: StatsRow[]): CustomerRow[] {
  const tags = tagsOfCustomers(db, rows.map((r) => r.id))
  return rows.map((r) => ({ ...toRecord(r), bookings: r.bookings, arrived: r.arrived, last: r.last, next: r.next, tags: tags.get(r.id) ?? [] }))
}

// List paginated 25 at a time with search, filters and sorting on the server. A page out of range is clamped to the last one.
export function listCustomers(db: DatabaseSync, filters: CustomerFilters, today: string): CustomerPage {
  const { where, params } = conditions(db, filters, today)
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM customers c ${where}`).get(...params) as { n: number }).n
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const page = Math.min(normalizePage(filters.page), pages)
  const rows = db
    .prepare(`${WITH_STATS} ${where} ORDER BY ${ORDER[filters.sort] ?? ORDER.name} LIMIT ? OFFSET ?`)
    .all(today, today, ...params, PAGE_SIZE, (page - 1) * PAGE_SIZE) as StatsRow[]
  const items = withTags(db, rows)
  return { items, total, page, pages, pageSize: PAGE_SIZE }
}

// Every customer that matches the criteria (no paging), in the order of the screen, up to `max`; `truncated` if there were more.
export function listCustomerRows(db: DatabaseSync, filters: CustomerFilters, today: string, max: number): { items: CustomerRow[]; truncated: boolean } {
  const { where, params } = conditions(db, filters, today)
  const rows = db.prepare(`${WITH_STATS} ${where} ORDER BY ${ORDER[filters.sort] ?? ORDER.name} LIMIT ?`).all(today, today, ...params, max + 1) as StatsRow[]
  const items = withTags(db, rows.slice(0, max))
  return { items, truncated: rows.length > max }
}

export type CustomerSummary = { total: number; recurrentes: number; newCustomers: number; vip: number; blocked: number }

// Counts all customers; never depends on the search or the filters.
export function customerSummary(db: DatabaseSync): CustomerSummary {
  const total = (db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n
  const vip = (db.prepare('SELECT COUNT(*) AS n FROM customers WHERE vip = 1').get() as { n: number }).n
  const blocked = (db.prepare('SELECT COUNT(*) AS n FROM customers WHERE blocked = 1').get() as { n: number }).n
  const recurrentes = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM (
           SELECT customer_id FROM bookings
           WHERE type = '${BookingType.reservation}' AND status IN ('${BookingStatus.seated}', '${BookingStatus.finished}') AND customer_id IS NOT NULL
           GROUP BY customer_id HAVING COUNT(*) >= 2)`,
      )
      .get() as { n: number }
  ).n
  return { total, recurrentes, newCustomers: total - recurrentes, vip, blocked }
}

export type CustomerDetail = { customer: CustomerRow; history: Reservation[] }

// A customer with their figures and the last 100 bookings (most recent to oldest); null if they do not exist.
export function getCustomerDetail(db: DatabaseSync, id: number, today: string): CustomerDetail | null {
  const r = db.prepare(`${WITH_STATS} WHERE c.id = ?`).get(today, today, id) as StatsRow | undefined
  if (!r) return null
  const customer = withTags(db, [r])[0]
  return { customer, history: listBookingsByCustomer(db, id, HISTORY_LIMIT) }
}
