import type { CalendarEvent } from '../../lib/calendar-events'
import { msg } from '../../i18n/core'
import { useT } from '../../i18n/react'

type Props = { items: CalendarEvent[]; withDate?: boolean; locked?: boolean; onEdit: (event: CalendarEvent, from: HTMLElement) => void }

export function EventList({ items, withDate, locked = false, onEdit }: Props) {
  const { t, fmt } = useT()
  return (
    <ul className="divide-y divide-line rounded-card bg-surface" data-testid="event-list">
      {items.map((event) => (
        <li key={event.id} data-testid={`event-${event.id}`} className="flex items-start gap-3 p-4">
          <div className={`min-w-0 flex-1 space-y-1 break-words ${event.active ? '' : 'text-muted'}`}>
            <p className="flex flex-wrap gap-x-3 text-sm tabular-nums">
              {withDate && <span>{fmt.date(event.date)}</span>}
              <span>
                {event.start} – {event.end}
              </span>
            </p>
            <h3 className="text-base font-medium">{event.name}</h3>
            {event.capacity !== null && <p className="text-sm">{t('events.capacity', { people: msg('people.count', { count: event.capacity }) })}</p>}
            {event.price && <p className="text-sm">{event.price}</p>}
            {event.description && <p className="whitespace-pre-wrap text-sm">{event.description}</p>}
            {!event.active && <p className="text-xs font-semibold">{t('events.inactive')}</p>}
          </div>
          {/* aria-disabled, not disabled: the focus comes back here when the form closes. */}
          <button type="button" aria-disabled={locked} onClick={(e) => !locked && onEdit(event, e.currentTarget)} aria-label={t('events.editOne', { name: event.name })} className="touch-target rounded-control bg-ink/5 px-4 text-sm font-medium hover:bg-ink/10 aria-disabled:opacity-60">
            {t('common.edit')}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function Upcoming({ items, onPick, className = '' }: { items: CalendarEvent[]; onPick: (day: string) => void; className?: string }) {
  const { t, fmt } = useT()
  return (
    <section aria-labelledby="events-upcoming" data-testid="events-upcoming" className={`rounded-card bg-surface p-3 ${className}`}>
      <h2 id="events-upcoming" className="text-sm font-semibold">
        {t('events.upcoming')}
      </h2>
      {items.length === 0 ? (
        <p className="py-3 text-sm text-muted">{t('events.upcoming.empty')}</p>
      ) : (
        <ul>
          {items.map((event) => (
            <li key={event.id}>
              <button type="button" onClick={() => onPick(event.date)} className="touch-target w-full rounded-control px-2 py-1 text-left hover:bg-ink/5">
                <span className="flex gap-3 text-xs text-muted tabular-nums">
                  <span>{fmt.date(event.date)}</span>
                  <span>{event.start}</span>
                </span>
                <span className="block break-words text-sm font-medium">{event.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
