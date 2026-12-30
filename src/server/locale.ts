import type { DatabaseSync } from 'node:sqlite'
import { isLocale, type Locale } from '../i18n/core.ts'

// Each person's own interface language: it never touches other users' choice.
export function setUserLocale(db: DatabaseSync, userId: number, locale: Locale): boolean {
  if (!isLocale(locale)) return false
  return Number(db.prepare('UPDATE users SET locale = ? WHERE id = ?').run(locale, userId).changes) === 1
}

export function setAdminLocale(platform: DatabaseSync, adminId: number, locale: Locale): boolean {
  if (!isLocale(locale)) return false
  return Number(platform.prepare('UPDATE platform_admins SET locale = ? WHERE id = ?').run(locale, adminId).changes) === 1
}
