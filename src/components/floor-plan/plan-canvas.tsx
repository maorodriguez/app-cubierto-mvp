import { CANVAS, chairPositions, type PlanTable } from '../../lib/floor-plan'
import { IconLock } from '../icons'
import { BookingType } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import type { TextKey } from '../../i18n/core'

const pct = (n: number) => `${n}%`

const radius = { square: 'rounded-[18%]', circle: 'rounded-full', rectangle: 'rounded-[14%]' } as const

const stateKey = (t: PlanTable): TextKey =>
  t.occupation ? (t.occupation.type === BookingType.reservation ? 'floor.state.reservation' : 'floor.state.walkIn') : t.block ? 'floor.state.blocked' : 'floor.state.free'

export const tableLabel = (t: PlanTable, tx: ReturnType<typeof useT>['t']) =>
  tx('floor.tableLabel', { id: t.id, state: tx(stateKey(t)), seated: t.occupation?.pax ?? 0, max: t.maxPax })

// Fill by status: free, blocked (striped), walk-in (purple) or seated reservation (green).
const fill = (t: PlanTable) => (!t.occupation ? (t.block ? 'bg-libre text-muted' : 'bg-libre text-ink') : t.occupation.type === BookingType.reservation ? 'bg-sentada text-on-status' : 'bg-tertiary text-on-tertiary outline outline-2 -outline-offset-4 outline-dashed outline-on-tertiary')
const chairFill = (t: PlanTable) => (!t.occupation ? 'bg-ink/20' : t.occupation.type === BookingType.reservation ? 'bg-sentada/60' : 'bg-tertiary/60')

function TableButton({ table: t, selected, onSelect }: { table: PlanTable; selected: boolean; onSelect: () => void }) {
  const { t: tx } = useT()
  const occupied = t.occupation !== null
  return (
    <button
      type="button"
      data-testid={`table-${t.id}`}
      data-state={occupied ? 'occupied' : 'free'}
      data-type={t.occupation?.type}
      data-blocked={t.block && !t.occupation ? 'true' : undefined}
      aria-label={tableLabel(t, tx)}
      aria-pressed={selected}
      onClick={onSelect}
      style={{
        left: pct(((t.x - t.w / 2) / CANVAS.w) * 100),
        top: pct(((t.y - t.h / 2) / CANVAS.h) * 100),
        width: pct((t.w / CANVAS.w) * 100),
        height: pct((t.h / CANVAS.h) * 100),
        transform: t.rotation ? `rotate(${t.rotation}deg)` : undefined,
        // Diagonal stripes: the blocked table is distinguishable without relying on color alone.
        backgroundImage:
          t.block && !t.occupation ? 'repeating-linear-gradient(45deg, var(--hatch-a) 0 5px, var(--hatch-b) 5px 10px)' : undefined,
      }}
      className={`absolute grid place-items-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${radius[t.shape]} ${
        fill(t)
      } ${selected ? 'ring-2 ring-primary ring-offset-2' : ''}`}
    >
      {chairPositions(t.shape, t.maxPax).map((c, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`absolute h-[0.9cqw] w-[2.6cqw] rounded-full ${chairFill(t)}`}
          style={{
            left: pct(c.x),
            top: pct(c.y),
            transform: `translate(-50%, -50%) rotate(${c.rotate}deg) translateY(-90%)`,
          }}
        />
      ))}
      {/* The text is counter-rotated so it doesn't appear tilted on rotated tables. */}
      <span
        className="flex flex-col items-center leading-none"
        style={{ transform: t.rotation ? `rotate(${-t.rotation}deg)` : undefined }}
      >
        <span className="text-[2.2cqw] font-semibold">{t.id}</span>
        <span className="mt-[0.4cqw] text-[1.4cqw] tabular-nums opacity-80">
          {tx('floor.occupancy', { seated: t.occupation?.pax ?? 0, max: t.maxPax })}
        </span>
        {t.block && !t.occupation && (
          <span className="mt-[0.3cqw] grid size-[2.2cqw] place-items-center rounded-full bg-surface text-ink" data-testid={`lock-${t.id}`}>
            <IconLock className="size-[1.4cqw]" strokeWidth={2} />
          </span>
        )}
      </span>
    </button>
  )
}

// 16:10 canvas (100 x 62.5 units). On mobile the container scrolls internally; the page never does.
export function PlanCanvas({
  tables,
  selectedId,
  onSelect,
  children,
}: {
  tables: PlanTable[]
  selectedId: string | null
  onSelect: (id: string) => void
  children?: React.ReactNode
}) {
  return (
    <div className="overflow-x-auto rounded-card">
      <div className="relative aspect-[16/10] w-full min-w-[720px] rounded-card bg-surface [container-type:inline-size]" data-testid="plan-canvas">
        {tables.map((t) => (
          <TableButton key={t.id} table={t} selected={t.id === selectedId} onSelect={() => onSelect(t.id)} />
        ))}
        {children}
      </div>
    </div>
  )
}
