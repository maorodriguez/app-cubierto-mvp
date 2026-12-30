import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.tsx') ? [p] : []
  })
}
const files = sources('src').map((p) => ({ p, src: readFileSync(p, 'utf8') }))

test('no all-caps labels (first-letter:uppercase is allowed)', () => {
  for (const { p, src } of files) assert.ok(!/(?<!first-letter:)\buppercase\b/.test(src), `${p} uses uppercase`)
})

test('no text smaller than 12px', () => {
  for (const { p, src } of files) {
    for (const m of src.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) assert.ok(Number(m[1]) >= 12, `${p} has ${m[0]}`)
  }
})

test('no button is filled with the secondary color (it is reserved for upcoming bookings and accents)', () => {
  for (const { p, src } of files) assert.ok(!/\bbg-secondary\b(?!\/)[^"'`]*\btext-on-secondary\b/.test(src), `${p} has a secondary-filled button`)
})

test('customers: no button uses the secondary color as fill', () => {
  const src = readFileSync('src/routes/_app.customers.tsx', 'utf8')
  assert.ok(!/<button[^>]*bg-secondary/.test(src))
  assert.match(src, /data-testid="customer-create"[^>]*bg-primary/)
})

test('date navigator uses icons, not chevron characters', () => {
  const src = readFileSync('src/components/reservations/date-nav.tsx', 'utf8')
  assert.ok(!/[‹›]/.test(src))
})

test('tab lists only live in tabs.tsx and the two special ones (zone tabs, panel status tabs with counts)', () => {
  const owners = files.filter(({ src }) => src.includes('role="tablist"')).map(({ p }) => p.split('\\').join('/')).sort()
  assert.deepEqual(owners, ['src/components/floor-plan/plan-view.tsx', 'src/components/reservations/panel.tsx', 'src/components/tabs.tsx'])
})
