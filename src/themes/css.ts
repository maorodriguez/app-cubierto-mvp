// Reads the palette from the CSS (the only place where colors live): every `--name: ... light-dark(a, b) ...;` declaration,
// split into its light and its dark form. Shared by the fallback generator and the tests.
export type Pair = { light: string; dark: string }

// Splits `a, b` at the first comma outside parentheses.
function splitPair(inner: string): [string, string] | null {
  let depth = 0
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ',' && depth === 0) return [inner.slice(0, i).trim(), inner.slice(i + 1).trim()]
  }
  return null
}

// Replaces every `light-dark(a, b)` of a value by one of its sides (nested parentheses allowed).
function side(value: string, which: 0 | 1): string {
  let out = ''
  let i = 0
  while (i < value.length) {
    if (value.startsWith('light-dark(', i)) {
      let depth = 1
      let j = i + 'light-dark('.length
      while (j < value.length && depth > 0) {
        if (value[j] === '(') depth++
        else if (value[j] === ')') depth--
        j++
      }
      const pair = splitPair(value.slice(i + 'light-dark('.length, j - 1))
      if (!pair) throw new Error(`light-dark() without two values: ${value}`)
      out += side(pair[which], which)
      i = j
    } else out += value[i++]
  }
  return out
}

// Declarations that depend on the mode: name → { light, dark }. Plain declarations are not returned.
export function modeDeclarations(css: string): Record<string, Pair> {
  const out: Record<string, Pair> = {}
  for (const m of css.matchAll(/(--[\w-]+):\s*([^;{}]*light-dark\([^;{}]*);/g)) out[m[1]] = { light: side(m[2].trim(), 0), dark: side(m[2].trim(), 1) }
  return out
}

// The text between the braces of the first rule whose selector is exactly `selector`.
export function ruleBody(css: string, selector: string): string | null {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) return null
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return close === -1 ? null : css.slice(open + 1, close)
}
