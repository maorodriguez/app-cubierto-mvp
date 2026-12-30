import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relativeTime } from '../src/lib/relative-time.ts'
import { es } from './helpers.ts'
import { initials, matches, normalize } from '../src/lib/text.ts'

const now = 10_000_000_000
const ago = (s: number) => now - s * 1000

test('relativeTime', () => {
  assert.equal(es(relativeTime(ago(10), now)), 'ahora')
  assert.equal(es(relativeTime(ago(5 * 60), now)), 'Hace 5 min')
  assert.equal(es(relativeTime(ago(2 * 3600 + 120), now)), 'Hace 2 h')
  assert.equal(es(relativeTime(ago(3 * 86400), now)), 'Hace 3 d')
  assert.equal(es(relativeTime(now + 5000, now)), 'ahora')
})

test('search ignores accents and case', () => {
  assert.equal(normalize('Pétest Ñandú'), 'petest nandu')
  assert.ok(matches('Reserva de Pétest', 'petest'))
  assert.ok(matches('Reserva de Pétest', '  PÉTEST '))
  assert.ok(!matches('Reserva de Mótest', 'petest'))
})

test('initials', () => {
  assert.equal(initials('sol.ruta@x.co'), 'SR')
  assert.equal(initials('admin@example.com'), 'AD')
})
