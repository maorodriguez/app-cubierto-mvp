import type { DatabaseSync } from 'node:sqlite'
import { msg } from '../i18n/core.ts'
import { savedVersion } from '../lib/config-version.ts'
import { publicContactSchema } from '../lib/public-contact.ts'
import { fieldErrors } from '../lib/reservations.ts'
import type { Stamp } from '../lib/stamp.ts'
import { ChangeLogKind } from '../lib/stored-values.ts'
import { log, type Saved } from './availability.ts'
import { ERR_CHANGED } from './config-version.ts'
import { readPublicPageSwitch } from './public-page.ts'
import { inTransaction } from './tags.ts'
import { getTenant } from './tenants.ts'

// The administrator's side of the public page (docs/public-page.md): the switch, in the platform database, and the contact
// details, in the restaurant's. `session` names the restaurant and the user: nothing here reads an id from a request.
type Session = { db: DatabaseSync; tenantId: number; userId: number }

export const ERR_INVALID_CONTACT = msg('error.settings.invalidContact')

export type SwitchState = { on: boolean; version: number; last?: Stamp }
export type ContactState = { address: string | null; phone: string | null; email: string | null; last?: Stamp }
export type PublicProfile = { slug: string; page: SwitchState; contact: ContactState }

// The version is the platform row's alone, so it holds even when the author is not in the restaurant's database.
function readSwitch(platform: DatabaseSync, { db, tenantId }: Session): SwitchState {
  const { on, updatedAt, updatedBy } = readPublicPageSwitch(platform, tenantId)
  const author = db.prepare('SELECT email FROM users WHERE id = ?').get(updatedBy) as { email: string } | undefined
  return { on, version: updatedAt ?? 0, ...(updatedAt !== null && author ? { last: { at: updatedAt, by: author.email } } : {}) }
}

function readContact(db: DatabaseSync): ContactState {
  const r = db.prepare('SELECT c.address, c.phone, c.email, c.updated_at AS at, u.email AS by FROM public_contact c JOIN users u ON u.id = c.updated_by').get() as ({ address: string | null; phone: string | null; email: string | null } & Stamp) | undefined
  if (!r) return { address: null, phone: null, email: null }
  return { address: r.address, phone: r.phone, email: r.email, last: { at: r.at, by: r.by } }
}

export const contactVersion = (db: DatabaseSync): string => savedVersion(readContact(db))

export function getPublicProfile(platform: DatabaseSync, session: Session): PublicProfile {
  return { slug: getTenant(platform, session.tenantId)!.slug, page: readSwitch(platform, session), contact: readContact(session.db) }
}

export function setPublicPage(platform: DatabaseSync, session: Session, { on, seen }: { on: boolean; seen: number }, now = Date.now()) {
  const stored = readPublicPageSwitch(platform, session.tenantId)
  if (seen !== (stored.updatedAt ?? 0)) return { ok: false as const, error: ERR_CHANGED, stale: true as const }
  if (on === stored.on) return { ok: true as const, changes: 0, page: readSwitch(platform, session) }
  const at = Math.max(now, (stored.updatedAt ?? 0) + 1) // the time is the version: it always moves on
  const state = (v: boolean) => msg(v ? 'publicPage.state.on' : 'publicPage.state.off')
  // Two databases: the line waits in an open transaction, so a platform write that fails leaves neither. A crash between
  // the two leaves the change without its line.
  inTransaction(session.db, () => {
    log(session.db, ChangeLogKind.rule, msg('log.publicPage.change', { before: state(stored.on), after: state(on) }), session.userId, now)
    platform.prepare('UPDATE tenants SET public_page = ?, public_page_updated_at = ?, public_page_updated_by = ? WHERE id = ?').run(on ? 1 : 0, at, session.userId, session.tenantId)
  })
  return { ok: true as const, changes: 1, page: readSwitch(platform, session) }
}

export function savePublicContact(db: DatabaseSync, input: unknown, userId: number, now = Date.now()): Saved {
  const parsed = publicContactSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: ERR_INVALID_CONTACT, fields: fieldErrors(parsed.error) }
  const stored = readContact(db)
  const next = [parsed.data.address || null, parsed.data.phone || null, parsed.data.email || null]
  if ([stored.address, stored.phone, stored.email].every((v, i) => v === next[i])) return { ok: true, changes: 0 }
  db.prepare(
    `INSERT INTO public_contact (id, address, phone, email, updated_at, updated_by) VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET address = excluded.address, phone = excluded.phone, email = excluded.email, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).run(...next, Math.max(now, (stored.last?.at ?? 0) + 1), userId)
  return { ok: true, changes: 1 }
}
