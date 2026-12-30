import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildFallback } from '../scripts/build-fallback.ts'
import { modeDeclarations, ruleBody } from '../src/themes/css.ts'
import { THEMES } from '../src/themes/themes.ts'

const styles = readFileSync('src/styles.css', 'utf8')
const themes = readFileSync('src/themes/themes.css', 'utf8')
const fallback = readFileSync('src/themes/fallback.css', 'utf8')

test('the committed fallback is exactly what the generator produces (run `node scripts/build-fallback.ts`)', () => {
  assert.equal(fallback, buildFallback(styles, themes))
})

test('the fallback is only used by browsers without light-dark() and styles.css imports it last', () => {
  assert.match(fallback, /@supports not \(color: light-dark\(#000, #fff\)\) \{/)
  const imports = [...styles.matchAll(/@import '([^']+)'/g)].map((m) => m[1])
  assert.equal(imports.at(-1), './themes/fallback.css')
})

test('it has plain colors only and the same variables as the palette, for the base and for every theme', () => {
  assert.ok(!/light-dark\(color|:\s*light-dark/.test(fallback.split('@supports')[1].replace(/\(color: light-dark\(#000, #fff\)\)/, '')), 'no light-dark() values inside')
  const light = ruleBody(fallback, '  :root') ?? ''
  assert.deepEqual([...light.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort(), Object.keys(modeDeclarations(styles)).sort())
  for (const t of THEMES.filter((x) => x !== 'classic')) {
    const body = ruleBody(fallback, `  [data-theme='${t}']`) ?? ''
    assert.deepEqual([...body.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort(), Object.keys(modeDeclarations(ruleBody(themes, `[data-theme='${t}']`) ?? '')).sort(), t)
  }
})

test('the light and dark values of the fallback are the two sides of every light-dark() pair', () => {
  const pairs = modeDeclarations(styles)
  const dark = ruleBody(fallback, `    :root:not([data-mode='light'])`) ?? ''
  const forced = ruleBody(fallback, `  html[data-mode='dark']`) ?? ''
  const light = ruleBody(fallback, '  :root') ?? ''
  for (const [name, pair] of Object.entries(pairs)) {
    assert.ok(light.includes(`${name}: ${pair.light};`), `light ${name}`)
    assert.ok(dark.includes(`${name}: ${pair.dark};`), `dark by device ${name}`)
    assert.ok(forced.includes(`${name}: ${pair.dark};`), `forced dark ${name}`)
  }
})
