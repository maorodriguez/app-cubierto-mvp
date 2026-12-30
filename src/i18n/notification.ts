import { t, type Locale, type Params, type TextKey } from './core.ts'

// Title and body of a notification in the viewer's language; rows without a message key (written before messages were
// stored as keys) keep the text they were stored with.
export function notificationText(locale: Locale, n: { title: string; body: string; message: { key: string; params?: Params } | null }): { title: string; body: string } {
  if (!n.message) return { title: n.title, body: n.body }
  return { title: t(locale, `${n.message.key}.title` as TextKey), body: t(locale, `${n.message.key}.body` as TextKey, n.message.params) }
}
