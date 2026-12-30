import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { activeBlock, isLive, nextBoundary, zonedToEpoch } from '../../lib/block-range'
import { addDays, todayIn } from '../../lib/dates'
import type { Block, Occupation, Plan } from '../../lib/floor-plan'
import { getPlan } from '../../server/api'
import { useLive, useLiveEvents } from '../live'
import { serverClock } from './server-clock'

// An answer this long on its way is too old to apply: the device slept, or the server is stuck.
const LATE = 30_000

// Live floor plan state: starts from what the route loaded and keeps it updated with channel events.
export function usePlan(initial: Plan) {
  const { connected } = useLive()
  const [plan, setPlan] = useState(initial)
  // The server's clock, for everything on the screen: read it at the moment it is needed. Before it has any stamp (the server
  // render, and the draw that takes over its HTML) both draw with the plan's: the device clock would draw something else.
  const stamp = useCallback(() => initial.serverNow, [initial.serverNow])
  const now = serverClock.heard() ? serverClock.now : stamp
  // Bumped when the screen has to be drawn again because of the time: the derived state below is computed again.
  const [tick, setTick] = useState(0)

  // A layout effect: every other effect reads the clock after it. Rendering only reads it, and never gives it a stamp.
  useLayoutEffect(() => {
    serverClock.loaded(initial.serverNow)
    setTick((n) => n + 1)
  }, [initial.serverNow])

  // The request on its way. `outdated`: something changed or asked again meanwhile, so its answer may be older than the screen.
  const asked = useRef<{ at: number; outdated: boolean } | null>(null)
  const waiting = useCallback(() => asked.current !== null && serverClock.now() - asked.current.at < LATE, [])
  const outdate = useCallback(() => {
    if (asked.current) asked.current.outdated = true
  }, [])

  // One request at a time. An answer that is outdated or late is dropped and the plan asked again; one that was replaced, or
  // whose view is gone, is ignored.
  // shortcut: live events arriving faster than the server answers would postpone the plan; merge them into the answer if so.
  const refresh = useCallback(async () => {
    if (waiting()) return outdate()
    const mine = { at: serverClock.now(), outdated: false }
    asked.current = mine
    try {
      const fresh = await getPlan()
      if (fresh instanceof Response) throw new Error('no usable answer') // a page in the server's place: as no answer
      if (asked.current !== mine) return
      if (serverClock.now() - mine.at >= LATE) mine.outdated = true
      if (!mine.outdated) {
        serverClock.answered(fresh.serverNow)
        setPlan(fresh)
      }
    } catch {
      // Network failure or expired session: the current plan stays, live events still apply and a reconnect asks again.
    }
    if (asked.current !== mine) return
    asked.current = null
    if (mine.outdated) void refresh()
  }, [waiting, outdate])
  useEffect(() => () => void (asked.current = null), [])

  // A page the browser draws again (Back) holds an old stamp, which would be taken for the time: with the device clock that
  // far from the first stamp, the server is asked at once, channel or not.
  const [oldStamp] = useState(() => !serverClock.heard() && Math.abs(Date.now() - initial.serverNow) > LATE)
  useEffect(() => {
    if (oldStamp) void refresh()
  }, [oldStamp, refresh])

  // On (re)connect the full plan is requested: so nothing that happened while the channel was down is lost. A request still
  // waiting may never answer, so it is not waited for.
  useEffect(() => {
    if (!connected) return
    asked.current = null
    void refresh()
  }, [connected, refresh])

  // What the plan says about "today" (the closing hour) is about the day it was asked on.
  const dayEnded = useCallback((at: number) => todayIn(plan.timezone, at) > todayIn(plan.timezone, plan.serverNow), [plan.timezone, plan.serverNow])
  const ended = dayEnded(now())
  useEffect(() => {
    if (ended) void refresh()
  }, [ended, refresh])

  // Asks again until answered, and draws the screen again: after a sleep the timers below are late.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!serverClock.drifted() && !dayEnded(serverClock.now())) return
      setTick((n) => n + 1)
      if (!waiting()) void refresh()
    }, 5000)
    return () => clearInterval(timer)
  }, [refresh, waiting, dayEnded])

  // Replaces (does not add) a table's occupancy: applying the same thing twice is harmless.
  const setOccupation = useCallback((tableId: string, occupation: Occupation | null) => {
    outdate()
    setPlan((prev) => ({
      ...prev,
      tables: prev.tables.map((t) => (t.id === tableId ? { ...t, occupation } : t)),
    }))
  }, [outdate])

  // Same as occupancy: the table's blocks are replaced, not added.
  const setBlock = useCallback((tableId: string, blocks: Block[]) => {
    outdate()
    setPlan((prev) => ({
      ...prev,
      tables: prev.tables.map((t) => (t.id === tableId ? { ...t, blocks } : t)),
    }))
  }, [outdate])

  useLiveEvents((e) => {
    if (e.type === 'table.changed') setOccupation(e.tableId, e.occupation)
    else if (e.type === 'table.block') setBlock(e.tableId, e.blocks)
  })

  // A block starts and ends by itself: nothing is pushed by the server. The active block (and the list of blocks still to come)
  // is derived from the live list at the server's clock, and one timer wakes up at the next start or end.
  const derived = useMemo<Plan>(() => {
    const at = now()
    return {
      ...plan,
      todayClose: dayEnded(at) ? null : plan.todayClose,
      tables: plan.tables.map((t) => {
        const blocks = t.blocks.filter((b) => isLive(b, at))
        return { ...t, blocks, block: activeBlock(blocks, at) }
      }),
    }
  }, [plan, now, tick, dayEnded])

  // The restaurant's midnight is a boundary too: the screen is drawn again, so nothing on it keeps offering the day that ended.
  useEffect(() => {
    const from = now()
    const midnight = zonedToEpoch(addDays(todayIn(plan.timezone, from), 1), '00:00', plan.timezone)
    const at = Math.min(nextBoundary(plan.tables.flatMap((t) => t.blocks), from) ?? midnight, midnight)
    const id = setTimeout(() => setTick((n) => n + 1), at - from + 50)
    return () => clearTimeout(id)
  }, [plan, now, tick])

  return { plan: derived, now, corrections: serverClock.corrections(), refresh, setOccupation, setBlock }
}
