import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Every <input>, <select> and <textarea> needs a name or an id: browsers flag the ones without (and autofill and assistive
// technology cannot identify them). A brace-aware scan of the JSX sources: attribute expressions such as `onChange={(e) => …}`
// contain `>` and `{}`, so the end of the tag is the first `>` outside braces.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.tsx') ? [p] : []
  })
}

function openingTags(src: string): { tag: string; text: string; line: number }[] {
  const out: { tag: string; text: string; line: number }[] = []
  const re = /<(input|select|textarea)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    let depth = 0
    let i = m.index
    let quote = ''
    for (; i < src.length; i++) {
      const c = src[i]
      if (quote) {
        if (c === quote && src[i - 1] !== '\\') quote = '' // a `>` or a brace inside a string does not count
        continue
      }
      if (c === '"' || c === "'" || c === '`') quote = c
      else if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    out.push({ tag: m[1], text: src.slice(m.index, i + 1), line: src.slice(0, m.index).split('\n').length })
  }
  return out
}

test('every form field of the application has a name or an id', () => {
  const missing: string[] = []
  let checked = 0
  for (const file of sources('src')) {
    for (const t of openingTags(readFileSync(file, 'utf8'))) {
      if (/\btype="hidden"/.test(t.text)) continue
      checked++
      if (/\{\s*\.\.\./.test(t.text)) missing.push(`${file}:${t.line} <${t.tag}> uses a spread: its name cannot be checked`)
      else if (!/\sname=/.test(t.text) && !/\sid=/.test(t.text)) missing.push(`${file}:${t.line} <${t.tag}>`)
    }
  }
  assert.ok(checked >= 60, `only ${checked} fields were found: the scanner is broken`)
  assert.deepEqual(missing, [])
})

test('the scanner itself understands arrow functions inside attributes and finds a nameless field', () => {
  const tags = openingTags('<input type="text" onChange={(e) => set(e.target.value)} />\n<select name="x" onChange={(e) => go()}></select>')
  assert.equal(tags.length, 2)
  assert.ok(!/\sname=/.test(tags[0].text) && /\sname=/.test(tags[1].text))
})

test('the scanner is not fooled by a `>` or a brace inside a string attribute', () => {
  const tags = openingTags('<input placeholder="a > b {" name="x" />')
  assert.equal(tags.length, 1)
  assert.match(tags[0].text, /name="x"/)
})
