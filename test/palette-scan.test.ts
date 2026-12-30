import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// Components paint only with palette tokens (src/styles.css and src/themes/): no default Tailwind colors and no color literals.
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []))
const source = files('src').filter((f) => !f.endsWith('routeTree.gen.ts') && !f.startsWith('src/themes/'))
const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')

const DEFAULT_COLORS = /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|shadow|accent|caret|decoration)-(?:stone|red|green|blue|amber|slate|gray|zinc|neutral|yellow|purple|violet|emerald|orange|teal|cyan|sky|indigo|pink|rose|fuchsia|lime)-\d{2,3}\b/
const BLACK_WHITE = /\b(?:bg|border|ring|outline|fill|stroke|divide)-(?:white|black)\b|\btext-(?:white|black)\b/
const LITERALS = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\(/

test('no component uses a default Tailwind color class', () => {
  assert.deepEqual(source.filter((f) => DEFAULT_COLORS.test(code(f))), [])
})

test('no component uses plain white or black: the on-* tokens exist for text over a role or status color', () => {
  assert.deepEqual(source.filter((f) => BLACK_WHITE.test(code(f))), [])
})

test('no component has a hex, rgb or oklch color literal', () => {
  // a `#` inside a string such as an anchor or a comment-free id is not a color: only hex of 3, 4, 6 or 8 digits count
  const offenders = source.filter((f) => [...code(f).matchAll(new RegExp(LITERALS, 'g'))].some((m) => /^#[0-9a-fA-F]{3,4}$|^#[0-9a-fA-F]{6}$|^#[0-9a-fA-F]{8}$|\($/.test(m[0]) || m[0].endsWith('(')))
  assert.deepEqual(offenders, [])
})

test('the classes of the renamed roles are gone', () => {
  const old = /\b(?:bg|text|border|ring|outline)-(?:reservada|walkin)\b/
  assert.deepEqual(source.filter((f) => old.test(code(f))), [])
})

// A fill and the text on it must come from the same family: status fills with `on-status`, each role with its own `on-*`.
// Checked per class string (a quoted literal), so a conditional with two fills on one line is judged fill by fill.
test('text on a status fill uses on-status and text on a role fill uses that role\'s on-* token', () => {
  const roles = ['primary', 'secondary', 'tertiary'] as const
  const wrong: string[] = []
  for (const f of source)
    for (const m of code(f).matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
      const lit = m[1] ?? m[2] ?? m[3] ?? ''
      const status = /\bbg-(?:sentada|alerta|cancelada|nuevo)(?![/\w-])/.test(lit)
      const role = roles.find((r) => new RegExp(`\\bbg-${r}(?![/\\w-])`).test(lit))
      if (status && /\btext-on-(?:primary|secondary|tertiary)\b/.test(lit)) wrong.push(`${f}: "${lit}" status fill with a role's on-* token`)
      if (role && /\btext-on-status\b/.test(lit)) wrong.push(`${f}: "${lit}" ${role} fill with on-status`)
      if (role && roles.some((o) => o !== role && new RegExp(`\\btext-on-${o}\\b`).test(lit))) wrong.push(`${f}: "${lit}" ${role} fill with another role's on-* token`)
    }
  assert.deepEqual(wrong, [])
})

// The two QR colors are for drawing a code and nothing else, as a variable or as the utility class Tailwind makes from it.
// Comments count too. styles.css only declares them (their values are checked in themes.test.ts).
test('the QR colors appear only where a QR is drawn', () => {
  const drawing = ['src/components/metrics/qr-card.tsx', 'src/components/surveys/survey-qr.tsx']
  const scanned = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => `src/${f}`)
  const uses = (f: string) => readFileSync(f, 'utf8').replace(f === 'src/styles.css' ? /--color-qr-(dark|light): #[0-9a-f]{6};/g : /(?!)/g, '')
  assert.deepEqual(scanned.filter((f) => /qr-(dark|light)/.test(uses(f))).sort(), drawing)
})
