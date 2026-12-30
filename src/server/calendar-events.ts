import type { DatabaseSync } from 'node:sqlite'
import { EVENT_PAGE_SIZE, UPCOMING_LIMIT, calendarEventSchema, monthStart, shiftMonth, type CalendarEvent, type CalendarEventData } from '../lib/calendar-events.ts'
import { normalizePage } from '../lib/customers.ts'
import { fieldErrors } from '../lib/reservations.ts'
import type { EventsCriteria } from '../lib/route-search.ts'
import { tagKey } from '../lib/tags.ts'
import { escapeLike } from './customers.ts'
import { msg, type Msg } from '../i18n/core.ts'

export const ERR_INVALID_EVENT = msg('error.event.invalid')
export const ERR_NO_EVENT = msg('error.event.missing')
export const ERR_DUP_EVENT = msg('error.event.duplicate')
export const ERR_EVENT_CONFLICT = msg('error.event.conflict')

export type EventResult = { ok: true; event: CalendarEvent } | { ok: false; error: Msg; fields?: Record<string, Msg> }

type Row = Omit<CalendarEvent, 'active'> & { active: number }

const COLUMNS = 'id, name, date, start, end, capacity, price, description, active, version'
const toEvent = (r: Row): CalendarEvent => ({ ...r, active: r.active === 1 })

export function getCalendarEvents(db: DatabaseSync, criteria: EventsCriteria, today: string, now: string) {
  const date = criteria.date ?? today
  const needle = tagKey(criteria.q ?? '')
  const only = criteria.status === undefined ? '' : ` AND active = ${criteria.status === 'active' ? 1 : 0}`
  const list = (sql: string, ...params: (string | number)[]) => (db.prepare(`SELECT ${COLUMNS} FROM calendar_events ${sql}`).all(...params) as Row[]).map(toEvent)
  const count = (where: string, ...params: string[]) => (db.prepare(`SELECT COUNT(*) AS n FROM calendar_events WHERE ${where}`).get(...params) as { n: number }).n

  const counts = db
    .prepare(`SELECT date, COUNT(*) AS n FROM calendar_events WHERE date >= ? AND date < ?${only} GROUP BY date`)
    .all(monthStart(date), shiftMonth(date, 1)) as { date: string; n: number }[]

  let results = null
  if (needle) {
    const where = `name_key LIKE ? ESCAPE '\\'${only}`
    const like = `%${escapeLike(needle)}%`
    const total = count(where, like)
    const pages = Math.max(1, Math.ceil(total / EVENT_PAGE_SIZE))
    const page = Math.min(normalizePage(criteria.page), pages)
    // From today on first, nearest first; then the past ones, most recent first.
    const items = list(
      `WHERE ${where} ORDER BY date < ?, CASE WHEN date >= ? THEN date END, date DESC, start, name_key, id LIMIT ? OFFSET ?`,
      like,
      today,
      today,
      EVENT_PAGE_SIZE,
      (page - 1) * EVENT_PAGE_SIZE,
    )
    results = { items, total, page, pages, pageSize: EVENT_PAGE_SIZE }
  }

  return {
    today,
    date,
    counts: Object.fromEntries(counts.map((c) => [c.date, c.n])) as Record<string, number>,
    events: needle ? [] : list(`WHERE date = ?${only} ORDER BY start, name_key, id`, date),
    hidden: needle || !only ? 0 : count(`date = ? AND NOT (1${only})`, date),
    results,
    upcoming: list('WHERE active = 1 AND (date > ? OR (date = ? AND end > ?)) ORDER BY date, start, name_key, id LIMIT ?', today, today, now, UPCOMING_LIMIT),
  }
}

const byId = (db: DatabaseSync, id: number): CalendarEvent | null => {
  const row = db.prepare(`SELECT ${COLUMNS} FROM calendar_events WHERE id = ?`).get(id) as Row | undefined
  return row ? toEvent(row) : null
}

const duplicated = (db: DatabaseSync, d: CalendarEventData, exceptId: number | null = null) =>
  !!db.prepare('SELECT 1 FROM calendar_events WHERE date = ? AND name_key = ? AND start = ? AND id IS NOT ?').get(d.date, tagKey(d.name), d.start, exceptId)

const duplicate: EventResult = { ok: false, error: ERR_DUP_EVENT, fields: { name: ERR_DUP_EVENT } }
const conflict: EventResult = { ok: false, error: ERR_EVENT_CONFLICT }

function parse(input: unknown, today: string, keptDate?: string): { ok: true; data: CalendarEventData } | Extract<EventResult, { ok: false }> {
  const parsed = calendarEventSchema(today, keptDate).safeParse(input)
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: ERR_INVALID_EVENT, fields: fieldErrors(parsed.error) }
}

const values = (d: CalendarEventData) => [d.name, tagKey(d.name), d.date, d.start, d.end, d.capacity, d.price, d.description, d.active ? 1 : 0]

// `requestKey` identifies the form that creates: sending it again is a retry of the same event (perhaps corrected), never a second one.
export function createCalendarEvent(db: DatabaseSync, input: unknown, userId: number, today: string, now = Date.now()): EventResult {
  const raw = (input as { requestKey?: unknown } | null)?.requestKey
  const requestKey = typeof raw === 'string' && raw.length > 0 && raw.length <= 64 ? raw : null
  if (requestKey) {
    const stored = db.prepare('SELECT id FROM calendar_events WHERE created_by = ? AND request_key = ?').get(userId, requestKey) as { id: number } | undefined
    // The form has only seen the event as it was created (version 1): a later change by someone is a conflict.
    if (stored) return updateCalendarEvent(db, stored.id, 1, input, userId, today, now)
  }
  const p = parse(input, today)
  if (!p.ok) return p
  if (duplicated(db, p.data)) return duplicate
  const res = db
    .prepare('INSERT INTO calendar_events (name, name_key, date, start, end, capacity, price, description, active, request_key, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...values(p.data), requestKey, now, userId)
  return { ok: true, event: byId(db, Number(res.lastInsertRowid))! }
}

export function updateCalendarEvent(db: DatabaseSync, id: number, version: number, input: unknown, userId: number, today: string, now = Date.now()): EventResult {
  // Without the past and two-year checks: they depend on the stored date.
  const shape = parse(input, today, (input as { date?: string } | null)?.date)
  if (!shape.ok) return shape
  const stored = byId(db, id)
  if (!stored) return { ok: false, error: ERR_NO_EVENT }
  const d = shape.data
  const same = (['name', 'date', 'start', 'end', 'capacity', 'price', 'description', 'active'] as const).every((k) => d[k] === stored[k])
  if (same) return { ok: true, event: stored }
  if (stored.version !== version) return conflict
  const dated = parse(input, today, stored.date)
  if (!dated.ok) return dated
  if (duplicated(db, d, id)) return duplicate
  const res = db
    .prepare('UPDATE calendar_events SET name = ?, name_key = ?, date = ?, start = ?, end = ?, capacity = ?, price = ?, description = ?, active = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?')
    .run(...values(d), now, userId, id, version)
  if (!res.changes) return conflict
  return { ok: true, event: byId(db, id)! }
}
