import type { DatabaseSync } from 'node:sqlite'
import { isMode, isTheme, type Mode, type Theme } from '../themes/themes.ts'

// Each person's own look (theme and mode): it never touches other users' choice. Invalid values are refused.
export type AppearanceInput = { theme?: Theme; mode?: Mode }

function update(db: DatabaseSync, table: 'users' | 'platform_admins', id: number, a: AppearanceInput): boolean {
  if (a.theme !== undefined && !isTheme(a.theme)) return false
  if (a.mode !== undefined && !isMode(a.mode)) return false
  if (a.theme === undefined && a.mode === undefined) return false
  const sets: string[] = []
  const values: (string | number)[] = []
  if (a.theme !== undefined) (sets.push('theme = ?'), values.push(a.theme))
  if (a.mode !== undefined) (sets.push('color_mode = ?'), values.push(a.mode))
  return Number(db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`).run(...values, id).changes) === 1
}

export const setUserAppearance = (db: DatabaseSync, userId: number, a: AppearanceInput) => update(db, 'users', userId, a)
export const setAdminAppearance = (platform: DatabaseSync, adminId: number, a: AppearanceInput) => update(platform, 'platform_admins', adminId, a)
