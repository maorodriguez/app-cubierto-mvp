// Appearance: predefined themes and color modes. The colors themselves live in CSS (src/styles.css and
// src/themes/themes.css), as `light-dark(<light>, <dark>)`; this file only names the options.
export const THEMES = ['classic', 'ocean', 'forest', 'sunset'] as const
export type Theme = (typeof THEMES)[number]
export const DEFAULT_THEME: Theme = 'classic'

export const MODES = ['system', 'light', 'dark'] as const
export type Mode = (typeof MODES)[number]
export const DEFAULT_MODE: Mode = 'system'

export const isTheme = (v: unknown): v is Theme => typeof v === 'string' && (THEMES as readonly string[]).includes(v)
export const isMode = (v: unknown): v is Mode => typeof v === 'string' && (MODES as readonly string[]).includes(v)
