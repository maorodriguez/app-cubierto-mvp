// Display formats by language. Stored values stay `YYYY-MM-DD` and `HH:MM`; formatting happens only here, when showing them.
// Times are 24-hour `HH:MM` in every language. Percentages and counts keep a decimal point in both languages.
import type { Locale } from './core.ts'

const REGION: Record<Locale, string> = { es: 'es-CO', en: 'en-US' }

// 'YYYY-MM-DD' → '21/10' (es) or '10/21' (en)
export const formatShortDate = (locale: Locale, date: string): string => (locale === 'en' ? `${date.slice(5, 7)}/${date.slice(8, 10)}` : `${date.slice(8, 10)}/${date.slice(5, 7)}`)

// 'YYYY-MM-DD' → '21/10/2026' (es) or '10/21/2026' (en)
export const formatDate = (locale: Locale, date: string): string => `${formatShortDate(locale, date)}/${date.slice(0, 4)}`

// Instant in the restaurant's time zone: '21/10/2026 19:30' (es) or '10/21/2026 19:30' (en).
export function formatDateTime(locale: Locale, ms: number, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]),
  )
  const date = locale === 'en' ? `${p.month}/${p.day}/${p.year}` : `${p.day}/${p.month}/${p.year}`
  return `${date} ${p.hour}:${p.minute}`
}

// Date of an instant in the viewer's region (platform panel): '21/10/2026' (es) or '10/21/2026' (en).
export const formatInstantDate = (locale: Locale, ms: number): string => new Date(ms).toLocaleDateString(REGION[locale], { day: '2-digit', month: '2-digit', year: 'numeric' })

// Percentage with one decimal only when it is not an integer: '30%', '30.1%'.
export function formatPct(p: number): string {
  const r = Math.round(p * 10) / 10
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}%`
}
