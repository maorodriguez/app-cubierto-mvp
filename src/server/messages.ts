import { isTextKey, tr, type Msg } from '../i18n/core.ts'

// How a message is kept in a table: a readable Spanish rendering (what rows have always held, and what old rows still show)
// plus the key and the parameters (JSON), so each viewer reads it in their own language.
export const stored = (m: Msg) => ({ text: tr('es', m), key: m.key as string, params: m.params ? JSON.stringify(m.params) : null })

// Back from a table row: null for rows written before messages were stored as keys, or whose key is no longer known.
export function loadMsg(key: string | null, params: string | null): Msg | null {
  if (!key || !isTextKey(key)) return null
  try {
    return params ? { key, params: JSON.parse(params) } : { key }
  } catch {
    return { key }
  }
}
