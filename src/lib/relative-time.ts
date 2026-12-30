import { msg, type Msg } from '../i18n/core.ts'

// "ahora", "Hace 5 min", "Hace 2 h", "Hace 3 d" as a message (translated where it is shown). `now` is injected so it can be tested.
export function relativeTime(ms: number, now = Date.now()): Msg {
  const s = Math.max(0, Math.floor((now - ms) / 1000))
  if (s < 60) return msg('time.now')
  const min = Math.floor(s / 60)
  if (min < 60) return msg('time.minutesAgo', { count: min })
  const h = Math.floor(min / 60)
  if (h < 24) return msg('time.hoursAgo', { count: h })
  return msg('time.daysAgo', { count: Math.floor(h / 24) })
}
