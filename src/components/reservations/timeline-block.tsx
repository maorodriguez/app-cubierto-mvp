import { IconAlert } from '../icons'
import { useT } from '../../i18n/react'
import { SLOT_MINUTES, hhmm, type TimelineBlock } from '../../lib/timeline'
import { BookingStatus, BookingType } from '../../lib/stored-values'

export const SLOT_PX = 64 // width of 30 minutes
export const LANE_PX = 50 // height of a lane (the block is 44px tall)

// Status and type are distinguished by fill, border and text; color is never the only signal.
function look(b: TimelineBlock): string {
  const { type, status } = b.booking
  const tone = type === BookingType.walkIn ? 'walkin' : 'reservada'
  if (b.cancelled) return 'border border-dashed border-cancelada/60 bg-background text-muted line-through opacity-60'
  if (status === BookingStatus.seated) return type === BookingType.walkIn ? 'bg-tertiary text-on-tertiary outline outline-2 -outline-offset-4 outline-dashed outline-on-tertiary' : 'bg-sentada text-on-status'
  if (status === BookingStatus.finished) return 'border border-line bg-libre text-muted'
  return tone === 'walkin' ? 'border border-tertiary bg-tertiary/15 text-ink' : 'border border-secondary bg-secondary/15 text-ink'
}

// Conflict: striped pattern + icon + accessible text, not just color.
const HATCH = 'repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-alerta) 45%, transparent) 0 6px, color-mix(in srgb, var(--color-alerta) 12%, transparent) 6px 12px)'

export function describeBlock(b: TimelineBlock, T: ReturnType<typeof useT>): string {
  const x = b.booking
  const who = x.type === BookingType.walkIn ? T.t('reservations.walkIn') : (x.customer?.name ?? T.t('reservations.type.booking'))
  return T.t('reservations.timeline.blockDescribe', {
    who,
    people: T.t('people.count', { count: x.pax }),
    table: x.tableId,
    start: hhmm(b.start),
    end: hhmm(b.end),
    status: T.status(x.status).toLowerCase(),
    conflict: b.conflict ? T.t('reservations.conflictSuffix') : '',
  })
}

type Props = { block: TimelineBlock; axisStart: number; onOpen: (el: HTMLButtonElement) => void }

export function TimelineBlockButton({ block: b, axisStart, onOpen }: Props) {
  const T = useT()
  const { t, origin } = T
  const x = b.booking
  const left = ((b.start - axisStart) / SLOT_MINUTES) * SLOT_PX + 1
  const width = ((b.end - b.start) / SLOT_MINUTES) * SLOT_PX - 2
  const who = x.type === BookingType.walkIn ? t('reservations.walkIn') : (x.customer?.name ?? t('reservations.type.booking'))
  return (
    <button
      type="button"
      data-testid={`tl-block-${x.id}`}
      data-status={x.status}
      data-conflict={b.conflict}
      aria-label={describeBlock(b, T)}
      title={describeBlock(b, T)}
      onClick={(e) => onOpen(e.currentTarget)}
      className={`absolute flex items-center gap-1.5 overflow-hidden rounded-[8px] px-2 text-left text-xs font-medium outline-offset-2 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary ${look(b)} ${b.conflict ? 'outline outline-2 outline-alerta' : ''}`}
      style={{ left, width, top: b.lane * LANE_PX + 3, height: LANE_PX - 6, ...(b.conflict ? { backgroundImage: HATCH } : {}) }}
    >
      {b.conflict && <IconAlert width={14} height={14} className="shrink-0 text-ink" />}
      <span className="shrink-0 tabular-nums">{x.pax}</span>
      <span className="truncate">{who}</span>
      {width > 150 && x.type === BookingType.reservation && x.origin && <span className="truncate font-normal opacity-80">{origin(x.origin)}</span>}
      {b.conflict && <span className="sr-only">{t('reservations.conflict')}</span>}
    </button>
  )
}
