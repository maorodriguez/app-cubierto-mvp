import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Field } from '../src/components/field.ts'

// Source scans (React cannot be rendered under node:test without new dependencies) that keep the accessibility contract of the form
// fields: the <label> holds only the visible text, so a control's accessible name is never polluted by its error (src/components/field.ts).
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.tsx') ? [p] : []
  })
}

// Index of the `>` that closes the opening tag starting at `from`, ignoring `>` inside braces and strings (same idea as form-fields.test.ts).
function tagEnd(src: string, from: number): number {
  let depth = 0
  let quote = ''
  for (let i = from; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === quote && src[i - 1] !== '\\') quote = ''
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return i
  }
  return src.length
}

const line = (src: string, index: number) => src.slice(0, index).split('\n').length

// The content of every `<name …>…</name>` element (the element does not nest in this codebase).
function elements(src: string, name: string): { inner: string; line: number }[] {
  const out: { inner: string; line: number }[] = []
  const re = new RegExp(`<${name}\\b`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const open = tagEnd(src, m.index)
    if (src[open - 1] === '/') continue // self-closing
    const close = src.indexOf(`</${name}>`, open)
    if (close < 0) continue
    out.push({ inner: src.slice(open + 1, close), line: line(src, m.index) })
  }
  return out
}

// An alert, the `err(…)` helper, a `{error && …}`-style conditional or a bare `{error}` child (attributes such as aria-invalid={error ? …} are fine).
const ERROR_INSIDE = /role="alert"|\berr\(|\{\s*[\w.?()']*(?:[eE]rror|show\()[\w.?()']*\s*&&|\{\s*(?:\w+\.)*(?:error|fieldError)\s*\}/

test('no <label> contains an error message: a control name must not include its alert text', () => {
  const bad: string[] = []
  let labels = 0
  for (const file of sources('src')) {
    for (const el of elements(readFileSync(file, 'utf8'), 'label')) {
      labels++
      if (ERROR_INSIDE.test(el.inner)) bad.push(`${file}:${el.line}`)
    }
  }
  assert.ok(labels >= 20, `only ${labels} labels were found: the scanner is broken`)
  assert.deepEqual(bad, [])
})

test('a control inside <Field> has no aria-label: the visible label is its name', () => {
  const bad: string[] = []
  let fields = 0
  for (const file of sources('src')) {
    for (const name of ['Field', 'FormField']) {
      for (const el of elements(readFileSync(file, 'utf8'), name)) {
        fields++
        if (/aria-label=/.test(el.inner)) bad.push(`${file}:${el.line}`)
      }
    }
  }
  assert.ok(fields >= 25, `only ${fields} fields were found: the scanner is broken`)
  assert.deepEqual(bad, [])
})

// Hover tooltips of the charts and the platform panels (a separate area) keep their conditional status.
const STATUS_EXEMPT = [join('src', 'components', 'metrics'), join('src', 'components', 'platform'), join('src', 'components', 'topbar.tsx')]

// Whether the element at `index` sits inside a JSX expression container (`{cond && <p/>}`, a ternary, a `.map`) rather than directly in the
// returned markup: the nearest unmatched `{` before it is a JSX container unless it opens a function body (preceded by `)`, `=>` or a keyword).
function inJsxExpression(src: string, index: number): boolean {
  let depth = 0
  for (let i = index - 1; i >= 0; i--) {
    if (src[i] === '}') depth++
    else if (src[i] === '{') {
      if (depth > 0) depth--
      else return !/(?:\)|=>|\belse|\btry|\bfinally)\s*$/.test(src.slice(0, i))
    }
  }
  return false
}

function statusRegions(src: string): { line: number; conditional: boolean; tag: string }[] {
  // `tag` is the opening tag as far as its first attributes after role="status": enough to recognize an id.
  return [...src.matchAll(/<\w+\s[^<]*?role="status"[^>]{0,80}/g)].map((m) => ({ line: line(src, m.index!), conditional: inJsxExpression(src, m.index!), tag: m[0] }))
}

test('role="status" live regions are always mounted: only their text changes', () => {
  const conditional: string[] = []
  let found = 0
  for (const file of sources('src')) {
    if (STATUS_EXEMPT.some((e) => file.startsWith(e))) continue
    const src = readFileSync(file, 'utf8')
    for (const r of statusRegions(src)) {
      found++
      // The tag manager's delete confirmation (and only that one) is a prompt that appears together with the focus, not a notice.
      const confirmation = file.includes('tag-manager') && r.tag.includes('id={`confirm-text-')
      if (r.conditional && !confirmation) conditional.push(`${file}:${r.line}`)
    }
  }
  assert.ok(found >= 10, `only ${found} status regions were found: the scanner is broken`)
  assert.deepEqual(conditional, [])
  const editors = join('src', 'components', 'config')
  for (const f of readdirSync(editors).filter((f) => f !== 'tracking-view.tsx')) {
    assert.ok(statusRegions(readFileSync(join(editors, f), 'utf8')).length >= 1, `${f} has no status region`)
  }
})

test('the status exemption covers only the tag manager confirmation, not another conditional notice in that file', () => {
  const confirmation = 'function A() {\n  return <div>{confirming && <p role="status" id={`confirm-text-${id}`}>{text}</p>}</div>\n}'
  const notice = 'function A() {\n  return <div>{notice && <p role="status" data-testid="manager-notice">{notice}</p>}</div>\n}'
  const [c] = statusRegions(confirmation)
  const [n] = statusRegions(notice)
  assert.ok(c.conditional && c.tag.includes('id={`confirm-text-'))
  assert.ok(n.conditional && !n.tag.includes('id={`confirm-text-'))
})

test('the status scanner tells a conditional region from an always mounted one', () => {
  const always = 'function A() {\n  return (\n    <div>\n      <span role="status" className="x">\n        {saved}\n      </span>\n    </div>\n  )\n}'
  const cond = 'function A() {\n  return (\n    <div>\n      {saved && (\n        <span role="status">{saved}</span>\n      )}\n    </div>\n  )\n}'
  const tern = 'const a = <div>{ok ? <p role="status">{x}</p> : null}</div>'
  assert.deepEqual(statusRegions(always).map((r) => r.conditional), [false])
  assert.deepEqual(statusRegions(cond).map((r) => r.conditional), [true])
  assert.deepEqual(statusRegions(tern).map((r) => r.conditional), [true])
})

// Behavior of the component itself, rendered to markup.
const html = (props: Record<string, unknown>, control: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(Field, { label: 'Name', ...props, children: createElement('input', { name: 'n', ...control }) }))
const attr = (markup: string, tag: string, name: string) => new RegExp(`<${tag}\\b[^>]*?\\s${name}="([^"]*)"`).exec(markup)?.[1]

test('Field: the label points at the control and holds only the visible text', () => {
  const m = html({ error: 'Required', errorTestId: 'error-n', hint: 'A hint' })
  const id = attr(m, 'input', 'id')
  assert.ok(id)
  assert.equal(attr(m, 'label', 'for'), id)
  assert.match(m, /<label [^>]*>Name<\/label>/)
})

test('Field: an error is an alert linked with aria-describedby and flags the control invalid', () => {
  const m = html({ error: 'Required', errorTestId: 'error-n' })
  const errorId = attr(m, 'p', 'id')
  assert.ok(errorId)
  assert.match(m, /<p [^>]*role="alert"[^>]*data-testid="error-n"[^>]*>Required<\/p>/)
  assert.equal(attr(m, 'input', 'aria-describedby'), errorId)
  assert.equal(attr(m, 'input', 'aria-invalid'), 'true')
})

test('Field: without an error there is no alert, no aria-invalid and no aria-describedby', () => {
  const m = html({})
  assert.ok(!m.includes('role="alert"') && !m.includes('aria-invalid') && !m.includes('aria-describedby'))
})

test('Field: the hint and the error are both described, hint first', () => {
  const m = html({ hint: 'A hint', error: 'Required' })
  const ids = attr(m, 'input', 'aria-describedby')!.split(' ')
  assert.equal(ids.length, 2)
  assert.match(m, new RegExp(`<p id="${ids[0]}"[^>]*>A hint</p>`))
  assert.match(m, new RegExp(`<p id="${ids[1]}"[^>]*role="alert"`))
})

test('Field: the control keeps its own id, aria-describedby and aria-invalid', () => {
  const m = html({ error: 'Required' }, { id: 'mine', 'aria-describedby': 'other', 'aria-invalid': 'grammar' })
  assert.equal(attr(m, 'input', 'id'), 'mine')
  assert.equal(attr(m, 'label', 'for'), 'mine')
  assert.equal(attr(m, 'input', 'aria-describedby'), 'other mine-error')
  assert.equal(attr(m, 'input', 'aria-invalid'), 'true') // an error always wins
  assert.equal(attr(html({}, { 'aria-invalid': 'grammar' }), 'input', 'aria-invalid'), 'grammar')
  assert.equal(attr(m, 'p', 'id'), 'mine-error')
})

test('Field: a child that is not a DOM element is rejected with a clear error in development and tests', () => {
  const Custom = () => createElement('input')
  assert.throws(() => renderToStaticMarkup(createElement(Field, { label: 'x', children: createElement(Custom) as never })), /single DOM control/)
})

test('Field: in production the same mistake logs and still shows the label, the control and the error instead of crashing the screen', () => {
  const Custom = () => createElement('input', { name: 'x' })
  const previous = process.env.NODE_ENV
  const logged: unknown[] = []
  const realError = console.error
  console.error = (m: unknown) => void logged.push(m)
  process.env.NODE_ENV = 'production'
  try {
    const out = renderToStaticMarkup(createElement(Field, { label: 'Nombre', error: 'Falta', errorTestId: 'e', children: createElement(Custom) as never }))
    assert.match(out, /<label>Nombre<\/label>/)
    assert.match(out, /<input name="x"\/>/)
    assert.match(out, /role="alert"[^>]*>Falta</)
    assert.equal(logged.length, 1)
    assert.match(String(logged[0]), /single DOM control/)
  } finally {
    process.env.NODE_ENV = previous
    console.error = realError
  }
})

test('the scanner finds an error inside a label, a labelled Field control and a conditional status', () => {
  const src = '<label className="x">\n  Name\n  <input />\n  {error && <p role="alert">{error}</p>}\n</label>\n<label>Plain<input name="a" /></label>'
  const els = elements(src, 'label')
  assert.equal(els.length, 2)
  assert.ok(ERROR_INSIDE.test(els[0].inner) && !ERROR_INSIDE.test(els[1].inner))
  assert.ok(/aria-label=/.test(elements('<Field label="a"><input aria-label="a" /></Field>', 'Field')[0].inner))
  assert.equal([...'{saved && (\n <span role="status">{saved}</span>\n)}'.matchAll(/(?:&&|\?|:)\s*\(?\s*<\w+[^>]*role="status"/g)].length, 1)
})
