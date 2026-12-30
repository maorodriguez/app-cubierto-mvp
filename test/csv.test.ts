import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOM, buildCsv, csvCell, neutralizeFormula } from '../src/lib/csv.ts'

test('plain values are written as they are; empty values are empty cells', () => {
  assert.equal(csvCell('Ana'), 'Ana')
  assert.equal(csvCell(null), '')
  assert.equal(csvCell(undefined), '')
  assert.equal(csvCell(''), '')
})

test('numbers are plain digits and never altered, negatives included', () => {
  assert.equal(csvCell(4), '4')
  assert.equal(csvCell(0), '0')
  assert.equal(csvCell(-3), '-3')
  assert.equal(csvCell(Number.NaN), '')
})

test('semicolons, quotes and line breaks quote the field and double the quotes; a comma is plain text', () => {
  assert.equal(csvCell('Pétest; Ana'), '"Pétest; Ana"')
  assert.equal(csvCell('Pétest, Ana'), 'Pétest, Ana')
  assert.equal(csvCell('dijo "hola"'), '"dijo ""hola"""')
  assert.equal(csvCell('línea 1\nlínea 2'), '"línea 1\nlínea 2"')
  assert.equal(csvCell('a\r\nb'), '"a\r\nb"')
})

test('accents and non-latin text pass through untouched', () => {
  assert.equal(csvCell('Ñandú Ángel'), 'Ñandú Ángel')
  assert.equal(csvCell('寿司'), '寿司')
})

test('text that starts like a formula gets an apostrophe, quoted when needed', () => {
  assert.equal(csvCell('=1+1'), "'=1+1")
  assert.equal(csvCell('+57 300'), "'+57 300")
  assert.equal(csvCell('-2'), "'-2") // a text, not a number
  assert.equal(csvCell('@user'), "'@user")
  assert.equal(csvCell('\tx'), "'\tx")
  assert.equal(csvCell('\rx'), `"'\rx"`)
  assert.equal(csvCell('=HYPERLINK("http://x","click")'), `"'=HYPERLINK(""http://x"",""click"")"`)
  assert.equal(csvCell('a=b'), 'a=b') // only the start matters
})

test('buildCsv: BOM, CRLF between rows and after the last, header first', () => {
  const csv = buildCsv(['Nombre', 'Reservas'], [['Ana', 3], ['Luis; Jr.', null]])
  assert.equal(csv, `${BOM}Nombre;Reservas\r\nAna;3\r\n"Luis; Jr.";\r\n`)
  assert.equal(csv.charCodeAt(0), 0xfeff)
  assert.equal(buildCsv(['A'], []), `${BOM}A\r\n`)
})

test('leading whitespace, zero-width and fullwidth look-alikes do not hide a formula', () => {
  assert.equal(csvCell(' =1+1'), "' =1+1")
  assert.equal(csvCell('\u200B=1'), "'\u200B=1")
  assert.equal(csvCell('\uFF1D1'), "'\uFF1D1")
  assert.equal(csvCell('  hola'), '  hola') // only formula starts are altered
})

test('a quote-first cell, a newline before an equals sign and edge spaces', () => {
  assert.equal(csvCell('"x"'), '"""x"""')
  assert.equal(csvCell('a\n=1'), `"a\n'=1"`) // a new line in a comma reading
  assert.equal(csvCell(' x '), ' x ')
})

test('neutralizeFormula prefixes one text on its own and csvCell does not do it twice', () => {
  assert.equal(neutralizeFormula('=A1'), "'=A1")
  assert.equal(neutralizeFormula(' +1'), "' +1")
  assert.equal(neutralizeFormula('Prensa'), 'Prensa')
  assert.equal(csvCell(neutralizeFormula('=A1') + '; Prensa'), `"'=A1; Prensa"`)
})

// What a spreadsheet with this list separator reads: a quote opens a quoted field only at the start of one.
function fields(csv: string, separator: string): string[] {
  const out = ['']
  let quoted = false
  for (let i = BOM.length; i < csv.length; i++) {
    const c = csv[i]!
    if (quoted && c === '"' && csv[i + 1] !== '"') quoted = false
    else if (quoted) out[out.length - 1] += c === '"' ? csv[++i] : c
    else if (c === '"' && out.at(-1) === '') quoted = true
    else if (c === separator || c === '\r' || c === '\n') out.push('')
    else out[out.length - 1] += c
  }
  return out
}

test('read with a comma or tab separator, no field starts like a formula', () => {
  const hostile = ['Ana,=1+1,x', 'a\t=1', 'a\n-1', 'a\r\n @x', 'a,"=1', 'x"+1', '"=1', ',\uFF1D1', 'a;b,=1', 'a,\u200B=1']
  const csv = buildCsv(['A', 'B', 'C'], hostile.map((v) => [v, v, 'z']))
  for (const separator of [',', '\t', ';']) {
    for (const field of fields(csv, separator)) assert.doesNotMatch(field, /^[\s\u200B]*[=+\-@\uFF1D]/, `${JSON.stringify(separator)}: ${JSON.stringify(field)}`)
  }
  assert.equal(csvCell('Ana,=1+1,x'), "Ana,'=1+1,x")
  assert.equal(csvCell('Ana, x-y'), 'Ana, x-y')
  assert.equal(csvCell('a\r\n+c'), `"a\r\n'+c"`) // one line break, one apostrophe
})
