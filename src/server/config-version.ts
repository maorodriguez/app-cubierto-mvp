import type { DatabaseSync } from 'node:sqlite'
import { versionOf } from '../lib/config-version.ts'
import { msg } from '../i18n/core.ts'
import type { Saved } from './availability.ts'

export const ERR_CHANGED = msg('error.config.changed')

// Writes only if the section still is the one the editor read. Check and save are synchronous, so no other request runs in between.
export const ifUnchanged = (seen: unknown, stored: string, save: () => Saved): Saved => (seen === stored ? save() : { ok: false, error: ERR_CHANGED, stale: true })

// Limits and exceptions carry no stamps on screen, so their loaders send the version. Both cover what is listed from a day on and start with
// that day. `since` is today, or the version an editor read: its own day is used, so midnight alone does not count as a change.
const read = (db: DatabaseSync, sql: string, since: string) => {
  const day = since.slice(0, 10)
  return `${day} ${versionOf((db.prepare(sql).all(day) as { key: string | number; at: number }[]).map((r) => [r.key, r.at]))}`
}
export const limitsVersion = (db: DatabaseSync, since: string) => read(db, 'SELECT id AS key, updated_at AS at FROM capacity_limits WHERE date IS NULL OR date >= ?', since)
export const exceptionsVersion = (db: DatabaseSync, since: string) => read(db, 'SELECT date AS key, updated_at AS at FROM schedule_exceptions WHERE date >= ?', since)
