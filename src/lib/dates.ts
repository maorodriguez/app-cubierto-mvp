// Dates as the restaurant's "wall clock": `YYYY-MM-DD` and `HH:MM`, no UTC.
// The time zone only decides what day and time "now" is.

const parts = (tz: string, now: number) => {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value])) as Record<string, string>
}

export function todayIn(tz: string, now = Date.now()): string {
  const p = parts(tz, now)
  return `${p.year}-${p.month}-${p.day}`
}

export function timeIn(tz: string, now = Date.now()): string {
  const p = parts(tz, now)
  return `${p.hour}:${p.minute}`
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// Days from `from` to `to`, both counted.
export const daysInclusive = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

export const minutesOfDay = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

