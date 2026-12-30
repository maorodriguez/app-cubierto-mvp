import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brokenLinks } from './check-links.mjs'

test('reports missing pages, files, anchors, wrong case and links outside the base', (t) => {
  const dist = mkdtempSync(join(tmpdir(), 'links-'))
  t.after(() => rmSync(dist, { recursive: true }))
  mkdirSync(join(dist, 'a'))
  writeFileSync(join(dist, 'a/index.html'), '<h2 id="here">A</h2>')
  writeFileSync(join(dist, 'logo.svg'), '')
  const good = ['/r/', '/r/a/', '/r/a', 'a/#here', '/r/logo.svg', '#top', 'https://example.com/x', 'mailto:x@example.com']
  const bad = ['b/', '/r/logo.png', 'a/#gone', 'A/', '/a/']
  writeFileSync(join(dist, 'index.html'), '<i id="top"></i>' + [...good, ...bad].map((h) => `<a href="${h}">x</a>`).join(''))
  // Served at any depth, so its links are not checked.
  writeFileSync(join(dist, '404.html'), '<a href="b/">x</a>')
  assert.deepEqual(brokenLinks(dist, '/r'), bad.map((h) => `index.html: ${h}`))
})
