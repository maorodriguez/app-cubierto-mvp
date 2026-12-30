import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentSection } from '../src/lib/settings-sections.ts'

const sections = [
  { id: 'a', top: 200 },
  { id: 'b', top: 900 },
  { id: 'c', top: 1600 },
]

test('first section is current before any reaches the line', () => {
  assert.equal(currentSection(sections, 136), 'a')
})

test('middle section is current once its top passed the line', () => {
  assert.equal(currentSection([{ id: 'a', top: -700 }, { id: 'b', top: 100 }, { id: 'c', top: 800 }], 136), 'b')
})

test('last section is current when it passed the line', () => {
  assert.equal(currentSection([{ id: 'a', top: -1500 }, { id: 'b', top: -800 }, { id: 'c', top: 0 }], 136), 'c')
})

test('no sections, no current one', () => {
  assert.equal(currentSection([], 136), null)
})

test('at the bottom of the page the last section is current even if its top is below the line', () => {
  assert.equal(currentSection([{ id: 'a', top: -900 }, { id: 'b', top: -100 }, { id: 'c', top: 400 }], 136, true), 'c')
})

test('not at the bottom, a last section below the line is not current', () => {
  assert.equal(currentSection([{ id: 'a', top: -900 }, { id: 'b', top: -100 }, { id: 'c', top: 400 }], 136, false), 'b')
})
