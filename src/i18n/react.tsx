import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { weekdayMsg } from '../lib/availability'
import { formatDate, formatDateTime, formatInstantDate, formatShortDate } from './format'
import { BookingStatus, Origin, nameOf } from '../lib/stored-values'
import { DEFAULT_LOCALE, LOCALES, t as translate, tr as translateMsg, type Locale, type Msg, type Params, type TextKey } from './core'

// `saving`: the save of the choice on the account, when there is one.
type Ctx = { locale: Locale; setLocale: (locale: Locale, saving?: Promise<unknown>) => void }
const LocaleContext = createContext<Ctx>({ locale: DEFAULT_LOCALE, setLocale: () => {} })

export const LocaleProvider = ({ locale, setLocale, children }: Ctx & { children: ReactNode }) => {
  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale])
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

// Texts in the current language. `t` takes a key, `tr` takes a message value returned by the server or a shared library.
export function useT() {
  const { locale } = useContext(LocaleContext)
  const t = useCallback((key: TextKey, params?: Params) => translate(locale, key, params), [locale])
  const tr = useCallback((m: Msg) => translateMsg(locale, m), [locale])
  // Field errors (a message per field) as text, for forms that keep strings in their state.
  const trFields = useCallback((fields?: Record<string, Msg>): Record<string, string> => Object.fromEntries(Object.entries(fields ?? {}).map(([k, m]) => [k, translateMsg(locale, m)])), [locale])
  const weekday = useCallback((n: number): string => translateMsg(locale, weekdayMsg(n)), [locale])
  const origin = useCallback((o: Origin | null): string => (o ? translate(locale, `origin.${nameOf(Origin, o)}` as TextKey) : ''), [locale])
  const status = useCallback((s: BookingStatus): string => translate(locale, `status.${nameOf(BookingStatus, s)}` as TextKey), [locale])
  const fmt = useMemo(
    () => ({
      date: (d: string) => formatDate(locale, d),
      shortDate: (d: string) => formatShortDate(locale, d),
      dateTime: (ms: number, tz: string) => formatDateTime(locale, ms, tz),
      instantDate: (ms: number) => formatInstantDate(locale, ms),
    }),
    [locale],
  )
  return { locale, t, tr, trFields, weekday, origin, status, fmt }
}

// Choose a language: applies at once, and, when signed in, saves it on the account.
export function useChooseLocale(persist?: (locale: Locale) => Promise<unknown>) {
  const { locale, setLocale } = useContext(LocaleContext)
  const choose = useCallback(
    async (next: Locale) => {
      if (next === locale) return
      const saving = persist?.(next)
      setLocale(next, saving)
      await saving
    },
    [locale, setLocale, persist],
  )
  return { locale, choose, locales: LOCALES }
}
