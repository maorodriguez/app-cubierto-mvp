// CSV for spreadsheets: pure logic, no server or React.
// Semicolons (a spreadsheet program set to Spanish opens a comma file in one column), RFC 4180 quoting, CRLF line ends, a byte-order mark so a spreadsheet program reads
// UTF-8, and no cell a spreadsheet could run as a formula. Every export is written here.

export const BOM = '﻿'
export type Cell = string | number | null | undefined

// A text that starts like a formula is prefixed with an apostrophe (OWASP CSV injection); numbers are never altered.
// Leading whitespace and zero-width characters do not hide it, and the fullwidth look-alikes count too.
const FORMULA_START = /^[\s\u200B-\u200F\u2028\u2029\uFEFF]*[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/

// A spreadsheet program set to a comma or tab list separator splits inside a semicolon cell, quoted or not (the quote is not at the start of its field), so
// a formula start after a comma, a tab, a line break or a quote counts too.
const INNER_START = /(\r\n|[,\t\r\n"])(?=[\s\u200B-\u200F\u2028\u2029\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g

// One text made safe on its own, for values that are joined into a single cell (each piece could start like a formula).
export const neutralizeFormula = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text).replace(INNER_START, "$1'")

export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const text = neutralizeFormula(value)
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const buildCsv = (header: string[], rows: Cell[][]): string => BOM + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n'
