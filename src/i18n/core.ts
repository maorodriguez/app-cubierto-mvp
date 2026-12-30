// Text catalog of our own (no library): flat dotted keys, `{param}` interpolation, plural pairs `key.one` / `key.other`.
// Spanish (`es`) is the source of truth; English (`en`) is typed against it, so a missing key is a compile error.
import { en } from './en/index.ts'
import { formatDate, formatShortDate } from './format.ts'
import { es } from './es/index.ts'

export const LOCALES = ['es', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'es'
export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v)

export type MessageKey = keyof typeof es
type PluralBase<K> = K extends `${infer B}.one` | `${infer B}.other` ? B : never
// What `t` accepts: a literal key, or the base of a plural pair (`reservations.count` for `.one` / `.other`).
export type TextKey = MessageKey | PluralBase<MessageKey>
// A parameter is text, a number, another message (translated in place) or a list of messages (joined with ", ").
// Parameters named `date` or ending in `Date` hold `YYYY-MM-DD` and are shown as a date in the viewer's language
// (`...ShortDate`: day and month only).
export type ParamValue = string | number | Msg | Msg[]
export type Params = Record<string, ParamValue>
// A message as data: what the server and the shared libraries return instead of a sentence.
export type Msg = { key: TextKey; params?: Params }

export const msg = (key: TextKey, params?: Params): Msg => (params ? { key, params } : { key })

const catalogs: Record<Locale, Record<string, string>> = { es, en }
const plural: Record<Locale, Intl.PluralRules> = { es: new Intl.PluralRules('es'), en: new Intl.PluralRules('en') }

const lookup = (locale: Locale, key: string, params?: Params): string | undefined => {
  const c = catalogs[locale]
  if (key in c) return c[key]
  if (params && typeof params.count === 'number') {
    const form = plural[locale].select(params.count) === 'one' ? 'one' : 'other'
    return c[`${key}.${form}`]
  }
  return undefined
}

const isDateParam = (name: string, v: string) => (name === 'date' || name.endsWith('Date')) && /^\d{4}-\d{2}-\d{2}$/.test(v)
const isShortDateParam = (name: string, v: string) => (name === 'shortDate' || name.endsWith('ShortDate')) && /^\d{4}-\d{2}-\d{2}$/.test(v)

const fill = (locale: Locale, text: string, params?: Params): string =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!params || !(name in params)) return ''
    const v = params[name]
    if (Array.isArray(v)) return v.map((m) => t(locale, m.key, m.params)).join(', ')
    if (typeof v === 'object') return t(locale, v.key, v.params)
    if (typeof v === 'string' && isShortDateParam(name, v)) return formatShortDate(locale, v)
    if (typeof v === 'number' && !Number.isInteger(v)) return v.toLocaleString(locale) // 1.5 hours is "1,5" in Spanish
    return typeof v === 'string' && isDateParam(name, v) ? formatDate(locale, v) : String(v)
  })

// Text in the given language; a key missing in that language falls back to Spanish and never shows the key.
export function t(locale: Locale, key: TextKey, params?: Params): string {
  const text = lookup(locale, key, params) ?? lookup(DEFAULT_LOCALE, key, params)
  return text === undefined ? '' : fill(locale, text, params)
}

// A message inside a string (Zod messages travel as strings): JSON of a `Msg`; a bare key also works.
export const zmsg = (key: TextKey, params?: Params): string => JSON.stringify(msg(key, params))

export const tr = (locale: Locale, m: Msg): string => t(locale, m.key, m.params)

// Back from a Zod message string to a message value; anything unknown becomes the generic "invalid value".
export function toMsg(message: string): Msg {
  if (message.startsWith('{')) {
    try {
      const m = JSON.parse(message) as Msg
      if (m && isTextKey(m.key)) return m
    } catch {
      /* not JSON */
    }
  }
  return isTextKey(message) ? { key: message } : { key: 'validation.invalid' }
}

// Is this string a known message key? (Zod messages and field errors travel as keys.)
export const isTextKey = (s: string): s is TextKey => s in es || `${s}.one` in es

// Language of every page before signing in; replaceable later by a platform setting. Not `DEFAULT_LOCALE`, which is the missing-key fallback.
export const SIGNED_OUT_LOCALE: Locale = 'en'
