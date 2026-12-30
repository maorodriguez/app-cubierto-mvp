import { useMemo, useState } from 'react'
import { zoneOccupancy, type Block, type Occupation, type Plan } from '../../lib/floor-plan'
import { useT } from '../../i18n/react'
import { PlanCanvas } from './plan-canvas'
import { TableDetail } from './table-detail'
import type { MoveTarget } from '../reservations/move-dialog'
import type { Reservation } from '../../lib/reservations'
import { BookingStatus } from '../../lib/stored-values'

type Props = {
  plan: Plan
  // The live bookings of the chosen date, in time order.
  items: Reservation[]
  date: string
  now: () => number
  refresh: () => Promise<void>
  setOccupation: (tableId: string, occupation: Occupation | null) => void
  setBlock: (tableId: string, blocks: Block[]) => void
  zoneId: number | undefined
  onZone: (id: number) => void
  onReserve: (tableId: string) => void
  onMove: (target: MoveTarget) => void
}

export function PlanView({ plan, items, date, now, refresh, setOccupation, setBlock, zoneId, onZone, onReserve, onMove }: Props) {
  const { t } = useT()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // An invalid zone in the URL falls back to the first one.
  const activeId = plan.zones.some((z) => z.id === zoneId) ? zoneId! : plan.zones[0]?.id
  const tablesByZone = useMemo(() => {
    const m = new Map<number, Plan['tables']>()
    for (const t of plan.tables) m.set(t.zoneId, [...(m.get(t.zoneId) ?? []), t])
    return m
  }, [plan.tables])
  const tables = tablesByZone.get(activeId ?? -1) ?? []
  // The detail reads the table from the live state: it changes only if another device seats or frees it.
  const selected = tables.find((t) => t.id === selectedId) ?? null

  return (
    <section className="min-w-0 space-y-4">
      <div role="tablist" aria-label={t('floor.zonesAria')} className="flex gap-2 overflow-x-auto pb-1">
        {plan.zones.map((z) => {
          const { seated, capacity } = zoneOccupancy(tablesByZone.get(z.id) ?? [])
          const active = z.id === activeId
          return (
            <button
              key={z.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`zone-${z.id}`}
              onClick={() => {
                setSelectedId(null)
                onZone(z.id)
              }}
              className={`touch-target flex shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors ${
                active ? 'bg-primary text-on-primary' : 'bg-surface text-muted hover:text-ink'
              }`}
            >
              <span>{z.name}</span>
              <span className="tabular-nums opacity-70" data-testid={`zone-occupancy-${z.id}`}>
                {seated}/{capacity}
              </span>
            </button>
          )
        })}
      </div>
      <div className="relative">
        <PlanCanvas tables={tables} selectedId={selectedId} onSelect={(id) => setSelectedId((cur) => (cur === id ? null : id))} />
        {selected && (
          <TableDetail
            key={selected.id}
            table={selected}
            cancelled={items.filter((b) => b.tableId === selected.id && b.status === BookingStatus.cancelled)}
            date={date}
            now={now}
            timezone={plan.timezone}
            todayClose={plan.todayClose}
            onClose={() => setSelectedId(null)}
            onOccupation={setOccupation}
            onBlock={setBlock}
            onStale={() => void refresh()}
            onMove={(target) => {
              setSelectedId(null)
              onMove(target)
            }}
            onReserve={(id) => {
              setSelectedId(null)
              onReserve(id)
            }}
          />
        )}
      </div>
    </section>
  )
}
