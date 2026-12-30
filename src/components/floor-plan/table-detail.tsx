import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { formatElapsed, type Block, type Occupation, type PlanTable } from '../../lib/floor-plan'
import { relativeTime } from '../../lib/relative-time'
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
import { BLOCK_REASON_MAX, type Reservation } from '../../lib/reservations'
import { timeIn, todayIn } from '../../lib/dates'
import { blockTable, unblockTable } from '../../server/api'
import { useTableActions } from './use-table-actions'
import type { MoveTarget } from '../reservations/move-dialog'
import { IconClose, IconLock } from '../icons'
import { useDismiss } from '../use-dismiss'
import { BookingType } from '../../lib/stored-values'
import { useT } from '../../i18n/react'
import { saveAnswer } from '../../lib/save-answer'

type Props = {
  table: PlanTable
  // This table's cancelled bookings on `date`, the date chosen in the panel (the plan itself shows now).
  cancelled: Reservation[]
  date: string
  now: () => number
  timezone: string
  todayClose: string | null
  onClose: () => void
  onOccupation: (tableId: string, occupation: Occupation | null) => void
  onBlock: (tableId: string, blocks: Block[]) => void
  onStale: () => void
  onReserve: (tableId: string) => void
  onMove: (target: MoveTarget) => void
}

// Time elapsed using the server's clock; a single timer per open detail.
function Elapsed({ seatedAt, now: serverNow }: { seatedAt: number; now: () => number }) {
  const { t: tx } = useT()
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 1000)
    return () => clearInterval(t)
  }, [serverNow])
  return (
    <span className="text-lg font-semibold tabular-nums" data-testid="elapsed" aria-label={tx('reservations.seatedTime')}>
      {formatElapsed(now - seatedAt)}
    </span>
  )
}

// A booking is its id and its seating time: the id of an undone walk-in is handed to the next one.
const bookingKey = (o: Occupation | null) => (o ? `${o.bookingId}/${o.seatedAt}` : '')
const blockKey = (blocks: Block[]) => blocks.map((b) => b.id).join()

const stepper = 'touch-target grid place-items-center rounded-control bg-ink/5 text-lg hover:bg-ink/10 disabled:opacity-40'

function SeatForm({ table, busy, onSeat, open, setOpen, quiet }: { table: PlanTable; busy: boolean; onSeat: (pax: number) => void; open: boolean; setOpen: (open: boolean) => void; quiet: boolean }) {
  const { t: tx } = useT()
  const [pax, setPax] = useState(table.minPax)
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`touch-target w-full rounded-control px-4 text-sm font-medium ${quiet ? 'bg-tertiary/10 text-tertiary hover:bg-tertiary/20' : 'bg-tertiary text-on-tertiary'}`}
      >
        {tx('reservations.walkIn')}
      </button>
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-muted">{tx('reservations.people')}</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={tx('reservations.fewerPeople')} disabled={pax <= 1} onClick={() => setPax(pax - 1)} className={stepper}>
            −
          </button>
          <output className="w-8 text-center text-lg font-semibold tabular-nums" data-testid="walkin-pax">{pax}</output>
          <button type="button" aria-label={tx('reservations.morePeople')} disabled={pax >= table.maxPax} onClick={() => setPax(pax + 1)} className={stepper}>
            +
          </button>
        </div>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="touch-target flex-1 rounded-control bg-ink/5 text-sm">
          {tx('common.cancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onSeat(pax)}
          className="touch-target flex-1 rounded-control bg-tertiary text-sm font-medium text-on-tertiary disabled:opacity-60"
        >
          {tx('reservations.action.seat')}
        </button>
      </div>
    </div>
  )
}

const dateTimeInput = 'h-11 w-full min-w-0 rounded-control bg-background px-2 text-sm font-normal outline-none focus:outline-2 focus:outline-primary'

// One optional wall-clock value (date and time) of the block's range, with the error of its field.
function WhenFields({ name, legend, date, time, error, onDate, onTime }: { name: string; legend: string; date: string; time: string; error?: string; onDate: (v: string) => void; onTime: (v: string) => void }) {
  const { t: tx } = useT()
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-[1fr_7.75rem] gap-2">
        <label className="block space-y-0.5 text-xs text-muted">
          <span>{tx('floor.blockDate')}</span>
          <input name={`block-${name}-date`} type="date" aria-invalid={error ? true : undefined} aria-describedby={error ? `block-error-${name}` : undefined} value={date} onChange={(e) => onDate(e.target.value)} data-testid={`block-${name}-date`} className={dateTimeInput} />
        </label>
        <label className="block space-y-0.5 text-xs text-muted">
          <span>{tx('floor.blockTime')}</span>
          <input name={`block-${name}-time`} type="time" aria-invalid={error ? true : undefined} aria-describedby={error ? `block-error-${name}` : undefined} value={time} onChange={(e) => onTime(e.target.value)} data-testid={`block-${name}-time`} className={dateTimeInput} />
        </label>
      </div>
      {error && (
        <p id={`block-error-${name}`} role="alert" className="text-xs text-cancelada" data-testid={`block-error-${name}`}>
          {error}
        </p>
      )}
    </fieldset>
  )
}

// The failure of one block save: a message, or the errors of its fields.
type BlockError = { message: string | null; fields: Record<string, string> }
const noBlockError: BlockError = { message: null, fields: {} }

function BlockAlert({ problem }: { problem: string | null | undefined }) {
  if (!problem) return null
  return (
    <p role="alert" className="text-sm text-cancelada" data-testid="block-failed">
      {problem}
    </p>
  )
}

// "Block table" asks for an optional reason, an optional range (start and end) and a confirmation before taking the table out of service.
function BlockForm({
  tableId,
  timezone,
  todayClose,
  now,
  onBegin,
  onDone,
  open,
  setOpen,
  error,
  setBlockError,
}: {
  tableId: string
  timezone: string
  todayClose: string | null
  now: () => number
  // Starts a new attempt and returns how that attempt reports its failure.
  onBegin: () => (failure: BlockError) => void
  onDone: (r: Awaited<ReturnType<typeof blockTable>>) => void
  open: boolean
  setOpen: (open: boolean) => void
  error: BlockError
  setBlockError: (error: BlockError) => void
}) {
  const { t: tx, tr, trFields } = useT()
  const [reason, setReason] = useState('')
  const [range, setRange] = useState(false)
  const [when, setWhen] = useState({ startDate: '', startTime: '', endDate: '', endTime: '' })
  const { fields } = error
  const firstField = Object.values(fields)[0]
  // Editing the range answers its field errors; a failure without fields stays until dismissed.
  const clearFields = () => {
    if (firstField) setBlockError(noBlockError)
  }
  const [busy, setBusy] = useState(false)
  const set = (key: keyof typeof when, v: string) => {
    setWhen((w) => ({ ...w, [key]: v }))
    clearFields()
  }
  if (!open) {
    // A save can fail after the walk-in form took this one's place.
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setOpen(true)} className="touch-target w-full rounded-control bg-ink/5 px-4 text-sm font-medium hover:bg-ink/10">
          {tx('floor.block')}
        </button>
        <BlockAlert problem={error.message ?? firstField} />
      </div>
    )
  }
  // The quick choice only makes sense while today's service has not closed yet.
  const canCloseToday = todayClose !== null && todayClose > timeIn(timezone, now())
  return (
    <div className="space-y-2">
      <label className="block space-y-1 text-sm font-medium">
        <span>{tx('floor.blockReason')}</span>
        <input name="block-reason"
          autoFocus
          value={reason}
          maxLength={BLOCK_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          data-testid="block-reason"
          className="h-11 w-full rounded-control bg-background px-3 text-sm font-normal outline-none focus:outline-2 focus:outline-primary"
        />
      </label>
      {range ? (
        <div className="space-y-2" data-testid="block-range">
          <WhenFields name="start" legend={tx('floor.blockFrom')} date={when.startDate} time={when.startTime} error={fields.start} onDate={(v) => set('startDate', v)} onTime={(v) => set('startTime', v)} />
          <WhenFields name="end" legend={tx('floor.blockUntil')} date={when.endDate} time={when.endTime} error={fields.end} onDate={(v) => set('endDate', v)} onTime={(v) => set('endTime', v)} />
          {canCloseToday && (
            <button
              type="button"
              data-testid="block-to-close"
              onClick={() => {
                setWhen((w) => ({ ...w, endDate: todayIn(timezone, now()), endTime: todayClose! }))
                clearFields()
              }}
              className="touch-target w-full rounded-control bg-ink/5 text-sm font-medium hover:bg-ink/10"
            >
              {tx('floor.blockToClose')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setRange(false)
              setWhen({ startDate: '', startTime: '', endDate: '', endTime: '' })
              clearFields()
            }}
            className="touch-target w-full rounded-control text-sm text-muted hover:bg-ink/5"
          >
            {tx('floor.blockRangeHide')}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setRange(true)} data-testid="block-schedule" className="touch-target w-full rounded-control bg-ink/5 text-sm font-medium hover:bg-ink/10">
          {tx('floor.blockSchedule')}
        </button>
      )}
      {/* With the range hidden there is no field to carry a field error. */}
      <BlockAlert problem={error.message ?? (range ? null : firstField)} />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false)
            setBlockError(noBlockError)
          }}
          className="touch-target flex-auto rounded-control px-3 bg-ink/5 text-sm"
        >
          {tx('common.cancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          data-testid="block-confirm"
          onClick={async () => {
            setBusy(true)
            const fail = onBegin()
            try {
              const r = saveAnswer(await blockTable({ data: { tableId, reason, ...(range ? when : {}) } }), 'blocks')
              if (!r.ok) fail({ message: r.fields ? null : tr(r.error), fields: trFields(r.fields) })
              else {
                // A block that starts later leaves the table free: the form closes and starts over.
                setOpen(false)
                setReason('')
                setRange(false)
                setWhen({ startDate: '', startTime: '', endDate: '', endTime: '' })
              }
              onDone(r)
            } catch {
              fail({ message: tx('floor.blockFailed'), fields: {} }) // expired session or network failure
            } finally {
              setBusy(false)
            }
          }}
          className="touch-target flex-auto rounded-control px-3 bg-primary text-sm font-medium text-on-primary disabled:opacity-60"
        >
          {tx('floor.blockConfirm')}
        </button>
      </div>
    </div>
  )
}

// The detail is pinned where it is placed, so a row arriving live in the cancelled list moves nothing above it: a popover (large
// screens) is shifted just enough to fit inside the window, then keeps its top and grows downwards; a bottom sheet (small screens)
// keeps its height. What does not fit scrolls inside.
function placeDetail(el: HTMLElement) {
  Object.assign(el.style, { height: '', maxHeight: '', translate: '', marginTop: '0px' })
  const r = el.getBoundingClientRect()
  if (!window.matchMedia('(min-width: 1024px)').matches) {
    el.style.height = `${r.height}px`
    return
  }
  const margin = 8
  const top = Math.max(margin, r.top + Math.min(0, window.innerHeight - margin - r.bottom))
  el.style.translate = 'none' // no longer centered on the table: its height stops deciding its top
  el.style.marginTop = `${Math.round(top - el.getBoundingClientRect().top)}px`
  el.style.maxHeight = `${Math.max(r.height, window.innerHeight - margin - top)}px`
}

export function TableDetail({ table, cancelled, date, now, timezone, todayClose, onClose, onOccupation, onBlock, onStale, onReserve, onMove }: Props) {
  const { t: tx, tr, fmt, status } = useT()
  const ref = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)

  const booking = bookingKey(table.occupation)

  // An action's answer applies only if the table is still in the state it started from. Otherwise the plan is requested again,
  // unless the table already shows what the answer says (the action's own live event arrived first).
  // Compared by identity, so free → taken → free counts as changed.
  const blocks = blockKey(table.blocks)
  const latest = useRef({ booking, blocks })
  if (latest.current.booking !== booking || latest.current.blocks !== blocks) latest.current = { booking, blocks }
  const startedFrom = latest.current
  const ifCurrent =
    <T,>(apply: (tableId: string, value: T) => void, shown: (value: T) => boolean) =>
    (tableId: string, value: T) => {
      if (latest.current === startedFrom) apply(tableId, value)
      else if (!shown(value)) onStale()
    }
  const applyOccupation = ifCurrent(onOccupation, (o) => bookingKey(o) === latest.current.booking)
  const applyBlocks = ifCurrent(onBlock, (b) => blockKey(b) === latest.current.blocks)

  const { error, setError, busy, setBusy, confirmUndo, setConfirmUndo, seat, undo, release } = useTableActions({ table, onOccupation: applyOccupation, onStale })

  // The undo confirmation belongs to the booking it was asked for. Checked while rendering, so no frame shows it over another one.
  const [askedFor, setAskedFor] = useState('')
  const confirming = confirmUndo && askedFor === booking
  useEffect(() => setConfirmUndo(false), [booking])

  useDismiss(true, ref, onClose, '[data-testid^="table-"]')

  // The block save's failure lives here because the form can leave the screen while it saves. Only the latest attempt reports.
  const [blockError, setBlockError] = useState(noBlockError)
  const blockAttempt = useRef(0)
  const beginBlock = () => {
    const attempt = ++blockAttempt.current
    setBlockError(noBlockError)
    setError(null)
    return (failure: BlockError) => {
      if (attempt === blockAttempt.current) setBlockError(failure)
    }
  }
  // Any other action starting (seat, undo, release, unblock, cancel a scheduled block) leaves the old block failure behind.
  useEffect(() => {
    if (busy) setBlockError(noBlockError)
  }, [busy])

  // The error is kept even if the rejection changes the occupancy (e.g. "the table is already occupied"); it is cleared when switching tables or attempting another action.
  const occKey = table.occupation?.bookingId ?? 0
  useEffect(() => {
    setError(null)
    blockAttempt.current++
    setBlockError(noBlockError)
  }, [table.id])

  // Walk-in and block are alternatives: only one of the two forms is open, so only one filled confirmation shows.
  const [form, setForm] = useState<'walkin' | 'block' | null>(null)
  useEffect(() => setForm(null), [occKey, table.block?.id])
  // Closing only closes itself: a block that finishes saving must not close a walk-in form opened meanwhile.
  const toggle = (which: 'walkin' | 'block') => (open: boolean) => setForm((f) => (open ? which : f === which ? null : f))

  // Popover position on large screens: to the right of the table, or to the left if it is in the right half.
  const right = table.x > 50
  const style = {
    '--l': right ? 'auto' : `calc(${((table.x + table.w / 2) / 100) * 100}% + 12px)`,
    '--r': right ? `calc(${100 - ((table.x - table.w / 2) / 100) * 100}% + 12px)` : 'auto',
    '--t': `${(table.y / 62.5) * 100}%`,
  } as CSSProperties

  // Placed again only when what is above the cancelled list, the plan or the window changes size.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !body.current) return
    const plan = el.parentElement!
    let width = 0
    const fit = () => {
      width = plan.offsetWidth
      placeDetail(el)
    }
    fit()
    const observer = new ResizeObserver((entries) => {
      // A live cancellation can also shorten the page until its own scrollbar goes away: the plan widens by that much and nothing moves.
      if (entries.every((e) => e.target === plan) && Math.abs(plan.offsetWidth - width) < 20) return
      fit()
    })
    observer.observe(body.current)
    observer.observe(plan)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [])

  const occ = table.occupation
  // Blocks that have not started yet (the active one is shown on its own).
  const scheduled = table.blocks.filter((b) => b.id !== table.block?.id)

  // Cancelling a scheduled block records who and when, like unblocking; the table's list is replaced with what the server returns.
  async function cancelScheduled(blockId: number) {
    setBusy(true)
    setError(null)
    try {
      const r = saveAnswer(await unblockTable({ data: { tableId: table.id, blockId } }), 'blocks')
      if (r.ok) applyBlocks(table.id, r.blocks)
      else setError(tr(r.error))
    } catch {
      setError(tx('floor.blockFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={tx('floor.detailAria', { id: table.id })}
      data-testid="table-detail"
      style={style}
      className="fixed inset-x-0 bottom-0 z-40 max-h-[85dvh] space-y-4 overflow-y-auto [scrollbar-gutter:stable] rounded-t-card bg-surface p-4 pb-6 shadow-overlay lg:absolute lg:inset-x-auto lg:bottom-auto lg:left-[var(--l)] lg:right-[var(--r)] lg:top-[clamp(22%,var(--t),78%)] lg:max-h-[calc(100dvh-2rem)] lg:w-76 lg:-translate-y-1/2 lg:rounded-card lg:pb-4"
    >
      <div ref={body} className="space-y-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">{table.id}</h3>
            <p className="text-sm tabular-nums text-muted" data-testid="detail-pax">
              {tx('floor.occupancy', { seated: occ?.pax ?? 0, max: table.minPax === table.maxPax ? table.maxPax : `${table.minPax}-${table.maxPax}` })}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={tx('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>

        {occ ? (
          <div className="space-y-3" key={`occ-${occ.bookingId}`}>
            <div className={`flex items-center justify-between gap-3 rounded-control px-3 py-2 ${occ.type === BookingType.reservation ? 'bg-sentada/10' : 'bg-tertiary/10'}`}>
              <div className="min-w-0 text-sm">
                <p className={`font-medium ${occ.type === BookingType.reservation ? 'text-sentada' : 'text-tertiary'}`}>
                  {occ.type === BookingType.reservation ? tx('reservations.type.booking') : tx('reservations.walkIn')}
                </p>
                {occ.type === BookingType.reservation && occ.customerName && <p className="truncate font-medium" data-testid="detail-customer">{occ.customerName}</p>}
                <p className="flex gap-3 text-muted">
                  <span>{tx('people.count', { count: occ.pax })}</span>
                  {occ.type === BookingType.reservation && occ.scheduledTime ? <span className="tabular-nums">{occ.scheduledTime}</span> : null}
                </p>
              </div>
              <Elapsed seatedAt={occ.seatedAt} now={now} />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void release()}
              className={`touch-target w-full rounded-control text-sm font-medium disabled:opacity-60 ${confirming ? 'bg-ink/5 hover:bg-ink/10' : 'bg-primary text-on-primary'}`}
            >
              {tx('reservations.action.releaseTable')}
            </button>
            <button
              type="button"
              onClick={() => onMove({ id: occ.bookingId, pax: occ.pax, tableId: table.id, seatedAt: occ.seatedAt })}
              className="touch-target w-full rounded-control bg-ink/5 text-sm font-medium hover:bg-ink/10"
            >
              {tx('reservations.action.moveTable')}
            </button>
            {confirming ? (
              <div className="space-y-2" role="group" aria-label={tx('reservations.confirm.undoGroup')} data-testid="detail-undo-confirm">
                <p className="text-sm">{tx('reservations.confirm.undoQuestion')}</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setConfirmUndo(false)} className="touch-target flex-1 rounded-control bg-ink/5 text-sm font-medium">
                    {tx('reservations.no')}
                  </button>
                  <button type="button" disabled={busy} onClick={() => void undo()} data-testid="detail-undo-yes" className="touch-target flex-1 rounded-control bg-cancelada text-sm font-medium text-on-status disabled:opacity-60">
                    {tx('reservations.confirm.undoYes')}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (occ.type !== BookingType.walkIn) return void undo()
                  setAskedFor(booking)
                  setConfirmUndo(true)
                }}
                data-testid="detail-undo"
                className="touch-target w-full rounded-control bg-ink/5 text-sm font-medium hover:bg-ink/10 disabled:opacity-60"
              >
                {tx('reservations.action.undo')}
              </button>
            )}
          </div>
        ) : table.block ? (
          <div className="space-y-3" data-testid="detail-blocked">
            <div className="space-y-1 rounded-control bg-ink/5 px-3 py-2 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <IconLock width={16} height={16} /> {tx('floor.blocked')}
              </p>
              {table.block.reason && <p data-testid="detail-block-reason">{table.block.reason}</p>}
              <p className="text-muted">{tx('floor.since', { ago: lowerFirst(tr(relativeTime(table.block.since, now()))) })}</p>
              {table.block.endsAt !== null && (
                <p className="tabular-nums" data-testid="detail-block-until">
                  {tx('floor.blockUntilText', { when: fmt.dateTime(table.block.endsAt, timezone) })}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              data-testid="unblock"
              onClick={async () => {
                setBusy(true)
                setError(null)
                try {
                  const r = saveAnswer(await unblockTable({ data: { tableId: table.id, blockId: table.block!.id } }), 'blocks')
                  if (r.ok) applyBlocks(table.id, r.blocks)
                  else setError(tr(r.error))
                } catch {
                  setError(tx('floor.blockFailed'))
                } finally {
                  setBusy(false)
                }
              }}
              className="touch-target w-full rounded-control bg-primary text-sm font-medium text-on-primary disabled:opacity-60"
            >
              {tx('floor.unblock')}
            </button>
          </div>
        ) : (
          <>
            <SeatForm key={`free-${table.id}-${occKey}`} table={table} busy={busy} onSeat={(pax) => void seat(pax)} open={form === 'walkin'} setOpen={toggle('walkin')} quiet={form === 'block'} />
            <BlockForm
              key={`block-${table.id}`}
              open={form === 'block'}
              setOpen={toggle('block')}
              error={blockError}
              setBlockError={setBlockError}
              tableId={table.id}
              timezone={timezone}
              todayClose={todayClose}
              now={now}
              onBegin={beginBlock}
              onDone={(r) => {
                if (r.ok) applyBlocks(table.id, r.blocks)
                else if (!r.fields) onStale()
              }}
            />
          </>
        )}

        {!occ && scheduled.length > 0 && (
          <section className="space-y-2" aria-label={tx('floor.blockScheduled')} data-testid="detail-scheduled">
            <h4 className="text-sm font-medium">{tx('floor.blockScheduled')}</h4>
            <ul className="space-y-2">
              {scheduled.map((b) => {
                const from = fmt.dateTime(b.since, timezone)
                return (
                  <li key={b.id} className="space-y-2 rounded-control bg-ink/5 px-3 py-2 text-sm" data-testid={`scheduled-${b.id}`}>
                    <div className="min-w-0">
                      <p className="tabular-nums">{b.endsAt === null ? tx('floor.blockScheduledOpen', { from }) : tx('floor.blockScheduledRange', { from, to: fmt.dateTime(b.endsAt, timezone) })}</p>
                      {b.reason && <p className="text-muted">{b.reason}</p>}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={tx('floor.blockCancelAria', { from })}
                      data-testid={`scheduled-cancel-${b.id}`}
                      onClick={() => void cancelScheduled(b.id)}
                      className="touch-target w-full rounded-control bg-ink/10 text-sm font-medium hover:bg-ink/20 disabled:opacity-60"
                    >
                      {tx('floor.blockCancel')}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        <button
          type="button"
          onClick={() => onReserve(table.id)}
          className="touch-target w-full rounded-control bg-secondary/10 text-sm font-medium text-secondary hover:bg-secondary/20"
        >
          {tx('reservations.new')}
        </button>

        {/* Occupied or blocked: there is no block form left to show its failure. */}
        {(occ || table.block) && <BlockAlert problem={blockError.message ?? Object.values(blockError.fields)[0]} />}

        {error && (
          <p role="alert" className="text-sm text-cancelada" data-testid="detail-error">
            {error}
          </p>
        )}
      </div>

      {/* Last, so the actions and their errors stay in place above it. Read-only. */}
      {cancelled.length > 0 && (
        <section className="space-y-2" aria-label={tx('floor.cancelledFor', { date })} data-testid="detail-cancelled">
          <h4 className="text-sm font-medium">{tx('floor.cancelledFor', { date })}</h4>
          <ul className="space-y-2">
            {cancelled.map((b) => (
              <li key={b.id} className="space-y-0.5 rounded-control bg-cancelada/10 px-3 py-2 text-sm" data-testid={`cancelled-${b.id}`}>
                <p className="flex gap-3">
                  <span className="tabular-nums">{b.time}</span>
                  <span className="min-w-0 flex-1 font-medium wrap-anywhere">{b.customer?.name || tx('floor.noName')}</span>
                </p>
                <p className="flex justify-between gap-3">
                  <span className="font-medium text-cancelada">{status(b.status)}</span>
                  <span className="text-muted">{tx('people.count', { count: b.pax })}</span>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
