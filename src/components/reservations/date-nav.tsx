import { useRef } from 'react'
import { addDays } from '../../lib/dates'
import { useT } from '../../i18n/react'
import type { TextKey } from '../../i18n/core'
import { IconCalendar, IconChevronLeft, IconChevronRight } from '../icons'

const iconButton = 'touch-target grid place-items-center rounded-control hover:bg-ink/5'

// Date navigator for the panel and the List: previous, next, calendar and "Today".
export function DateNav({ date, today, onDate }: { date: string; today: string; onDate: (date?: string) => void }) {
  const { t, weekday } = useT()
  const picker = useRef<HTMLInputElement>(null)
  const d = new Date(`${date}T00:00:00Z`)
  const longDate = t('reservations.date.long', { weekday: weekday(d.getUTCDay()), day: d.getUTCDate(), month: t(`reservations.month.${d.getUTCMonth()}` as TextKey) })
  const isToday = date === today
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <button type="button" aria-label={t('reservations.date.prev')} onClick={() => onDate(addDays(date, -1))} className={iconButton}>
          <IconChevronLeft width={20} height={20} />
        </button>
        <div className="flex-1 text-center">
          <p className="font-semibold" data-testid="panel-date">{longDate}</p>
          {isToday && <p className="text-xs text-muted">{t('reservations.date.today')}</p>}
        </div>
        <button type="button" aria-label={t('reservations.date.pick')} onClick={() => picker.current?.showPicker?.()} className={iconButton}>
          <IconCalendar width={20} height={20} />
        </button>
        <input name="date"
          ref={picker}
          type="date"
          value={date}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => e.target.value && onDate(e.target.value)}
          className="pointer-events-none absolute size-0 opacity-0"
        />
        <button type="button" aria-label={t('reservations.date.next')} onClick={() => onDate(addDays(date, 1))} className={iconButton}>
          <IconChevronRight width={20} height={20} />
        </button>
      </div>
      {!isToday && (
        <div className="text-center">
          <button type="button" onClick={() => onDate(undefined)} className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink">
            {t('reservations.date.today')}
          </button>
        </div>
      )}
    </div>
  )
}
