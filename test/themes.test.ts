import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MODES, THEMES, isMode, isTheme } from '../src/themes/themes.ts'
import { modeDeclarations, ruleBody, type Pair } from '../src/themes/css.ts'

const styles = readFileSync('src/styles.css', 'utf8')
const themesCss = readFileSync('src/themes/themes.css', 'utf8')

const themeStart = styles.indexOf('@theme')
const themeEnd = styles.indexOf('/* The page follows')
assert.ok(themeStart !== -1 && themeEnd > themeStart, 'the @theme block and its end marker are in styles.css')
const seriesStart = styles.indexOf('--series-1')
assert.ok(seriesStart !== -1, 'the chart series are in styles.css')

const base = modeDeclarations(styles.slice(themeStart, themeEnd))
const series = Object.fromEntries(Object.entries(modeDeclarations(styles.slice(seriesStart))).filter(([k]) => /^--(series|stripe)-/.test(k)))
const themeBlock = (name: string) => modeDeclarations(ruleBody(themesCss, `[data-theme='${name}']`) ?? '')

// The parser must have found what the palette is made of: a CSS edit that makes it match nothing fails here, loudly.
assert.ok(Object.keys(base).length >= 17, `base tokens found: ${Object.keys(base).length}`)
assert.equal(Object.keys(series).length, 7)
for (const t of THEMES.filter((x) => x !== 'classic')) assert.equal(Object.keys(themeBlock(t)).length, 6, `${t} role variables found`)

const ROLE_VARS = ['--color-primary', '--color-on-primary', '--color-secondary', '--color-on-secondary', '--color-tertiary', '--color-on-tertiary']

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const resolved = (theme: string, mode: 'light' | 'dark') => {
  const all: Record<string, Pair> = { ...base, ...series, ...(theme === 'classic' ? {} : themeBlock(theme)) }
  return (name: string) => all[name][mode]
}

// Pairs that already fell below the floor in the original (classic, light) look and are kept so that look does not change:
// the status greens/ambers with white text or as marks on white, and muted text on the free-table fill. Chart colors have no exception (WCAG 1.4.11).
// Every other pair of every theme and mode must meet the floor.
const KNOWN_BELOW_FLOOR = new Set([
  'light:status sentada/surface',
  'light:status alerta/surface',
  'light:on-status/sentada',
  'light:on-status/alerta',
  'light:muted/libre',
])

function checks(theme: string, mode: 'light' | 'dark') {
  const c = resolved(theme, mode)
  const bg = c('--color-background')
  const surface = c('--color-surface')
  const rows: { name: string; ratio: number; floor: number }[] = []
  const add = (name: string, fg: string, back: string, floor: number) => rows.push({ name, ratio: contrast(fg, back), floor })
  add('ink/background', c('--color-ink'), bg, 4.5)
  add('ink/surface', c('--color-ink'), surface, 4.5)
  add('muted/background', c('--color-muted'), bg, 4.5)
  add('muted/surface', c('--color-muted'), surface, 4.5)
  add('ink/libre', c('--color-ink'), c('--color-libre'), 4.5)
  add('muted/libre', c('--color-muted'), c('--color-libre'), 4.5)
  add('on-primary/primary', c('--color-on-primary'), c('--color-primary'), 4.5)
  add('on-secondary/secondary', c('--color-on-secondary'), c('--color-secondary'), 3)
  add('on-tertiary/tertiary', c('--color-on-tertiary'), c('--color-tertiary'), 3)
  for (const r of ['primary', 'secondary', 'tertiary']) add(`${r}/surface`, c(`--color-${r}`), surface, 3)
  for (const s of ['sentada', 'alerta', 'cancelada']) {
    add(`status ${s}/surface`, c(`--color-${s}`), surface, 3)
    add(`on-status/${s}`, c('--color-on-status'), c(`--color-${s}`), 3)
  }
  for (let i = 1; i <= 6; i++) add(`series-${i}/surface`, c(`--series-${i}`), surface, 3)
  // The two survey origins are also drawn on the free-table gray: the track of "Satisfacción por origen".
  for (let i = 1; i <= 2; i++) add(`series-${i}/libre`, c(`--series-${i}`), c('--color-libre'), 3)
  // The QR stripes: their second band is a mark too, on the card and on that track.
  const stripe = c('--stripe-qr')
  add('stripe-qr/surface', stripe, surface, 3)
  add('stripe-qr/libre', stripe, c('--color-libre'), 3)
  return rows
}

test('options: four themes and three modes with their guards', () => {
  assert.deepEqual([...THEMES], ['classic', 'ocean', 'forest', 'sunset'])
  assert.deepEqual([...MODES], ['system', 'light', 'dark'])
  assert.ok(isTheme('ocean') && !isTheme('neon') && !isTheme(undefined))
  assert.ok(isMode('dark') && !isMode('auto') && !isMode(1))
})

test('every theme defines every role, in light and in dark', () => {
  for (const theme of THEMES) {
    const defined = theme === 'classic' ? base : themeBlock(theme)
    for (const v of ROLE_VARS) {
      assert.ok(defined[v], `${theme} defines ${v}`)
      for (const mode of ['light', 'dark'] as const) assert.match(defined[v][mode], /^#[0-9a-f]{6}$/i, `${theme} ${v} ${mode}`)
    }
  }
})

test('every theme in light and dark meets the contrast floors', () => {
  for (const theme of THEMES)
    for (const mode of ['light', 'dark'] as const)
      for (const r of checks(theme, mode)) {
        if (KNOWN_BELOW_FLOOR.has(`${mode}:${r.name}`)) continue
        assert.ok(r.ratio >= r.floor, `${theme}/${mode} ${r.name}: ${r.ratio.toFixed(2)} < ${r.floor}`)
      }
})

test('the known exceptions are real and only in light mode', () => {
  const rows = checks('classic', 'light')
  for (const key of KNOWN_BELOW_FLOOR) {
    const row = rows.find((r) => `light:${r.name}` === key)
    assert.ok(row && row.ratio < row.floor, `${key} is no longer below the floor: remove it from the list`)
  }
  for (const key of KNOWN_BELOW_FLOOR) assert.ok(key.startsWith('light:'), key)
})

test('the default look has the original light colors', () => {
  const c = resolved('classic', 'light')
  assert.equal(c('--color-background'), '#f7f7f5')
  assert.equal(c('--color-surface'), '#ffffff')
  assert.equal(c('--color-ink'), '#111827')
  assert.equal(c('--color-primary'), '#111827')
  assert.equal(c('--color-secondary'), '#3b82f6')
  assert.equal(c('--color-tertiary'), '#8b5cf6')
  assert.equal(c('--color-sentada'), '#10b981')
  assert.equal(c('--color-cancelada'), '#ef4444')
  assert.equal(c('--series-1'), '#2a78d6')
})

test('chart colors are the same for every theme (they depend on the mode only)', () => {
  assert.deepEqual(Object.keys(series).sort(), ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6', '--stripe-qr'])
  for (const theme of THEMES.filter((t) => t !== 'classic')) for (const v of Object.keys(series)) assert.equal(themeBlock(theme)[v], undefined, `${theme} must not redefine ${v}`)
})

// OKLab distance ×100 between two hex colors.
const oklab = (hex: string): [number, number, number] => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const distance = (a: string, b: string) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]))

test('"Nuevo" is a fixed blue that stays apart from the other status colors, as a mark too', () => {
  for (const theme of THEMES) {
    if (theme !== 'classic') assert.equal(themeBlock(theme)['--color-nuevo'], undefined, `${theme} must not redefine nuevo`)
    for (const mode of ['light', 'dark'] as const) {
      const c = resolved(theme, mode)
      assert.ok(contrast(c('--color-nuevo'), c('--color-surface')) >= 3, `${theme}/${mode} nuevo on surface`)
      for (const s of ['sentada', 'alerta', 'cancelada']) assert.ok(distance(c('--color-nuevo'), c(`--color-${s}`)) >= 12, `${theme}/${mode} nuevo vs ${s}`)
    }
  }
})

test('the QR colors are two plain values that no theme redefines', () => {
  const styles = readFileSync('src/styles.css', 'utf8')
  for (const [token, value] of [['--color-qr-dark', '#000000'], ['--color-qr-light', '#ffffff']]) {
    assert.deepEqual(styles.match(new RegExp(`${token}:[^;]*;`, 'g')), [`${token}: ${value};`])
    for (const theme of THEMES) if (theme !== 'classic') assert.equal(themeBlock(theme)[token], undefined, `${theme} must not redefine ${token}`)
  }
})

// Walk-ins (tertiary) and seated reservations (status green) must not look alike, nor the tertiary like warning or cancelled.
test('the tertiary role stays visibly different from the status colors in every theme and mode', () => {
  for (const theme of THEMES)
    for (const mode of ['light', 'dark'] as const) {
      const c = resolved(theme, mode)
      for (const s of ['sentada', 'alerta', 'cancelada']) {
        const d = distance(c('--color-tertiary'), c(`--color-${s}`))
        assert.ok(d >= 12, `${theme}/${mode} tertiary vs ${s}: ${d.toFixed(1)} < 12`)
      }
    }
})
