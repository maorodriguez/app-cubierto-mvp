import { DEFAULT_MODE, DEFAULT_THEME, isMode, isTheme, type Mode, type Theme } from './themes.ts'

export const THEME_COOKIE = 'theme'
export const MODE_COOKIE = 'mode'
export type Appearance = { theme: Theme; mode: Mode }
export const DEFAULT_APPEARANCE: Appearance = { theme: DEFAULT_THEME, mode: DEFAULT_MODE }

const read = (cookie: string | null | undefined, name: string) => cookie?.match(new RegExp(`(?:^|;\\s*)${name}=([a-z]+)\\b`))?.[1]

// Look of a visitor with no account: valid `theme` and `mode` cookies, else the defaults.
export function detectAppearance(cookie: string | null | undefined): Appearance {
  const theme = read(cookie, THEME_COOKIE)
  const mode = read(cookie, MODE_COOKIE)
  return { theme: isTheme(theme) ? theme : DEFAULT_THEME, mode: isMode(mode) ? mode : DEFAULT_MODE }
}

const ONE_YEAR = 31536000
export const appearanceCookies = (a: Appearance): string[] => [
  `${THEME_COOKIE}=${a.theme}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax`,
  `${MODE_COOKIE}=${a.mode}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax`,
]
