import type { DatabaseSync } from 'node:sqlite'
import { MAX_TAGS, MAX_TAGS_PER_CUSTOMER, tagKey, tagNameSchema, type TagInfo, type TagUsage } from '../lib/tags.ts'
import { fieldErrors } from '../lib/reservations.ts'
import { msg } from '../i18n/core.ts'
import type { Msg } from '../i18n/core.ts'

export const ERR_INVALID_TAG = msg('error.tag.invalid')
export const ERR_DUP_TAG = msg('error.tag.duplicate')
export const ERR_TAG_LIMIT = msg('error.tag.limit', { max: MAX_TAGS })
export const ERR_NO_TAG = msg('error.tag.missing')
export const ERR_CUSTOMER_TAG_LIMIT = msg('error.customer.tagLimit', { max: MAX_TAGS_PER_CUSTOMER })

export type TagFailure = { ok: false; error: Msg; fields?: Record<string, Msg> }

const dupName: TagFailure = { ok: false, error: ERR_DUP_TAG, fields: { name: ERR_DUP_TAG } }

// Every tag with the number of customers that use it, by name (accent- and case-insensitive).
export function listTags(db: DatabaseSync): TagUsage[] {
  return db
    .prepare(
      `SELECT t.id, t.name, COUNT(ct.customer_id) AS customers
       FROM tags t LEFT JOIN customer_tags ct ON ct.tag_id = t.id
       GROUP BY t.id ORDER BY t.name_key, t.id`,
    )
    .all()
    .map((r) => ({ ...r })) as TagUsage[]
}

const getTag = (db: DatabaseSync, id: number) => db.prepare('SELECT id, name FROM tags WHERE id = ?').get(id) as TagInfo | undefined

function parseName(input: unknown): { ok: true; name: string } | TagFailure {
  const parsed = tagNameSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_TAG, fields: fieldErrors(parsed.error) }
  // A name of only combining marks has an empty identity (it would collide with any other such name).
  if (tagKey(parsed.data.name) === '') return { ok: false, error: ERR_INVALID_TAG, fields: { name: msg('validation.nameRequired') } }
  return { ok: true, name: parsed.data.name }
}

// Creates a tag. Names are unique ignoring case and accents; a restaurant can have up to MAX_TAGS.
export function createTag(db: DatabaseSync, input: unknown, now = Date.now()): { ok: true; tag: TagInfo } | TagFailure {
  const p = parseName(input)
  if (!p.ok) return p
  const key = tagKey(p.name)
  if (db.prepare('SELECT 1 FROM tags WHERE name_key = ?').get(key)) return dupName
  if ((db.prepare('SELECT COUNT(*) AS n FROM tags').get() as { n: number }).n >= MAX_TAGS) return { ok: false, error: ERR_TAG_LIMIT, fields: { name: ERR_TAG_LIMIT } }
  try {
    const res = db.prepare('INSERT INTO tags (name, name_key, created_at) VALUES (?, ?, ?)').run(p.name, key, now)
    return { ok: true, tag: { id: Number(res.lastInsertRowid), name: p.name } }
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) return dupName
    throw err
  }
}

// Renames a tag keeping its assignments; a change of only case or accents is allowed, a name taken by another tag is not.
export function renameTag(db: DatabaseSync, id: number, input: unknown): { ok: true; tag: TagInfo } | TagFailure {
  const p = parseName(input)
  if (!p.ok) return p
  if (!getTag(db, id)) return { ok: false, error: ERR_NO_TAG }
  const key = tagKey(p.name)
  if (db.prepare('SELECT 1 FROM tags WHERE name_key = ? AND id <> ?').get(key, id)) return dupName
  try {
    db.prepare('UPDATE tags SET name = ?, name_key = ? WHERE id = ?').run(p.name, key, id)
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) return dupName
    throw err
  }
  return { ok: true, tag: { id, name: p.name } }
}

// Deletes a tag and, through the cascade, its assignments; returns how many customers lost it.
export function deleteTag(db: DatabaseSync, id: number): { ok: true; removed: number } | TagFailure {
  if (!getTag(db, id)) return { ok: false, error: ERR_NO_TAG }
  const removed = (db.prepare('SELECT COUNT(*) AS n FROM customer_tags WHERE tag_id = ?').get(id) as { n: number }).n
  db.prepare('DELETE FROM tags WHERE id = ?').run(id)
  return { ok: true, removed }
}

// The tag ids of a customer (or the array the caller asked for) once deduplicated, or the reason it cannot be assigned.
export function checkCustomerTags(db: DatabaseSync, tagIds: number[]): { ok: true; ids: number[] } | TagFailure {
  const ids = [...new Set(tagIds)]
  if (ids.length > MAX_TAGS_PER_CUSTOMER) return { ok: false, error: ERR_CUSTOMER_TAG_LIMIT, fields: { tagIds: ERR_CUSTOMER_TAG_LIMIT } }
  const known = db.prepare(`SELECT COUNT(*) AS n FROM tags WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`).get(...ids) as { n: number }
  if (known.n !== ids.length) return { ok: false, error: ERR_NO_TAG, fields: { tagIds: ERR_NO_TAG } }
  return { ok: true, ids }
}

// Runs a compound write atomically: everything or nothing. Not nestable (SQLite has no nested BEGIN); the callers are top-level operations.
export function inTransaction<T>(db: DatabaseSync, write: () => T): T {
  db.exec('BEGIN')
  try {
    const out = write()
    db.exec('COMMIT')
    return out
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// Replaces the customer's assignments with exactly these tags (already checked by checkCustomerTags). Several statements: call it inside inTransaction.
export function applyCustomerTags(db: DatabaseSync, customerId: number, ids: number[]) {
  db.prepare('DELETE FROM customer_tags WHERE customer_id = ?').run(customerId)
  const insert = db.prepare('INSERT INTO customer_tags (customer_id, tag_id) VALUES (?, ?)')
  for (const id of ids) insert.run(customerId, id)
}

// The tags of a set of customers, by name: customer id → tags (queried in chunks to stay under SQLite's variable limit).
export function tagsOfCustomers(db: DatabaseSync, customerIds: number[]): Map<number, TagInfo[]> {
  const out = new Map<number, TagInfo[]>()
  for (let i = 0; i < customerIds.length; i += 500) {
    const chunk = customerIds.slice(i, i + 500)
    const rows = db
      .prepare(
        `SELECT ct.customer_id, t.id, t.name FROM customer_tags ct JOIN tags t ON t.id = ct.tag_id
         WHERE ct.customer_id IN (${chunk.map(() => '?').join(',')}) ORDER BY t.name_key, t.id`,
      )
      .all(...chunk) as { customer_id: number; id: number; name: string }[]
    for (const r of rows) out.set(r.customer_id, [...(out.get(r.customer_id) ?? []), { id: r.id, name: r.name }])
  }
  return out
}

export const tagExists = (db: DatabaseSync, id: number): boolean => !!getTag(db, id)
