import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { qrMatrix } from '../src/lib/qr.ts'

// The fixtures are the codes of these texts as drawn once and read back by macOS's detector (CIDetector): the matrix that
// matches its fixture is the one that decodes to the text. The hosts are invented and do not resolve.
const SHORT = 'https://qr-check.cubierto.zzqrcheck/r/casa-prueba?src=qr'
// The longest survey address: a 30-character origin, a 40-character slug and a 43-character token.
const LONG = `https://mesa.casa-qr.zzqrcheck/r/${'casa-'.repeat(7)}casas/survey/${'Ab3_-'.repeat(8)}xyZ?src=qr`

const drawn = (text: string) => qrMatrix(text).map((row) => row.map((on) => (on ? '#' : '.')).join('')).join('\n') + '\n'

test('the code of each address is the one that was decoded to it', () => {
  assert.equal(LONG.length, 131)
  for (const [name, text, side] of [['short', SHORT, 33], ['long', LONG, 49]] as const) {
    assert.equal(qrMatrix(text).length, side, name)
    assert.equal(drawn(text), readFileSync(`test/fixtures/qr-${name}.txt`, 'utf8'), name)
  }
})

test('a text that does not fit throws', () => {
  assert.throws(() => qrMatrix('a'.repeat(3000)))
})

test('uqr is pinned and only qr.ts imports it', () => {
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).dependencies.uqr, '0.1.3')
  const importers = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && /from\s+['"]uqr['"]/.test(readFileSync(`src/${f}`, 'utf8')))
  assert.deepEqual(importers, ['lib/qr.ts'])
})
