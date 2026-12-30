import { WEEKDAY_ORDER } from '../../lib/availability'
import { monthWeeks, shiftMonth } from '../../lib/calendar-events'
import { msg, type TextKey } from '../../i18n/core'
import { useT } from '../../i18n/react'
import { IconChevronLeft, IconChevronRight } from '../icons'

type Props = { selected: string; today: string; counts: Record<string, number>; onPick: (day?: string) => void; className?: string }

const arrow = 'touch-target grid place-items-center rounded-control hover:bg-ink/5'

export function MonthCalendar({ selected, today, counts, onPick, className = '' }: Props) {
  const { t, weekday } = useT()
  // Another month starts on its first day, the current one on today, which the server says: this screen's may be from before midnight.
  // shortcut: across a month's last midnight the first press may land on the new month (it brings the new today); send the time zone if it matters.
  const go = (by: 1 | -1) => {
    const first = shiftMonth(selected, by)
    onPick(first.slice(0, 7) === today.slice(0, 7) ? undefined : first)
  }
  return (
    <section aria-label={t('events.calendar')} data-testid="events-calendar" className={`rounded-card bg-surface p-3 ${className}`}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => go(-1)} aria-label={t('events.prevMonth')} className={arrow}>
          <IconChevronLeft />
        </button>
        <h2 aria-live="polite" className="flex-1 text-center text-sm font-semibold first-letter:uppercase">
          {t('events.month', { month: t(`customers.month.${Number(selected.slice(5, 7))}` as TextKey), year: selected.slice(0, 4) })}
        </h2>
        {selected !== today && (
          <button type="button" onClick={() => onPick()} className="touch-target rounded-control px-3 text-sm font-medium hover:bg-ink/5">
            {t('events.today')}
          </button>
        )}
        <button type="button" onClick={() => go(1)} aria-label={t('events.nextMonth')} className={arrow}>
          <IconChevronRight />
        </button>
      </div>
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            {WEEKDAY_ORDER.map((n) => (
              <th key={n} scope="col" abbr={weekday(n)} className="h-8 text-xs font-medium text-muted first-letter:uppercase">
                {t(`metrics.weekdayShort.${n}` as TextKey)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(selected).map((week, row) => (
            <tr key={row}>
              {week.map((day, i) => (
                <td key={i} className="p-0">
                  {day && (
                    <button
                      type="button"
                      onClick={() => onPick(day)}
                      aria-pressed={day === selected}
                      aria-current={day === today ? 'date' : undefined}
                      aria-label={t('events.day', { date: day, events: msg('events.count', { count: counts[day] ?? 0 }) })}
                      data-testid={`day-${day}`}
                      className={`flex h-11 w-full flex-col items-center justify-center rounded-control text-sm tabular-nums ${day === selected ? 'bg-ink/10 ring-2 ring-inset ring-primary' : 'hover:bg-ink/5'} ${day === today ? 'font-bold underline underline-offset-4' : ''}`}
                    >
                      {Number(day.slice(8))}
                      <span aria-hidden="true" className={`size-1.5 rounded-full ${counts[day] ? 'bg-primary' : ''}`} />
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
