import { type TestContext } from 'node:test'
import { load, text, type Element } from './load-component.ts'
import { table } from './booking-fixtures.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { en } from '../src/i18n/en/index.ts'
import { activeBlock } from '../src/lib/block-range.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

// Mounts the real table detail and its real useTableActions hook, with one controllable promise per server function.
// Unlike reactFakes, every component instance keeps its own hook state: a form that leaves the screen loses it, as in React.

type Instance = { slots: any[]; dead?: boolean }

export function renderer() {
  const instances = new Map<string, Instance>()
  let current: Instance
  let cursor = 0
  let effects: (() => void)[] = []
  let root: () => unknown = () => null
  let rendering = false
  let dirty = false
  const view = { tree: undefined as unknown, mount, update, unmount: () => instances.forEach(drop) }

  function drop(i: Instance) {
    i.dead = true
    i.slots.forEach((s) => s?.cleanup?.())
  }
  function expand(node: any, path: string, seen: Set<string>): any {
    if (Array.isArray(node)) return node.map((n, i) => expand(n, `${path}/${i}`, seen))
    if (!node || typeof node !== 'object' || !('props' in node)) return node
    const { type, props } = node as Element
    const id = `${path}:${typeof type === 'function' ? type.name : String(type)}:${props.key ?? ''}`
    if (typeof type === 'function') {
      if (!instances.has(id)) instances.set(id, { slots: [] })
      seen.add(id)
      current = instances.get(id)!
      cursor = 0
      const out = type(props)
      if (out != null) return expand(out, id, seen)
    }
    return { type, props: { ...props, children: expand(props.children, id, seen) } }
  }
  function update() {
    dirty = true
    if (rendering) return
    rendering = true
    while (dirty) {
      dirty = false
      effects = []
      const seen = new Set<string>()
      view.tree = expand(root(), '', seen)
      for (const [id, i] of instances) if (!seen.has(id)) (drop(i), instances.delete(id))
      effects.forEach((e) => e())
    }
    rendering = false
  }
  function mount(component: () => unknown) {
    root = component
    update()
  }
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const fakes = {
    useRef: (value: unknown) => (current.slots[cursor++] ??= { current: value }),
    useState: (init: unknown) => {
      const [me, i] = [current, cursor++]
      if (!(i in me.slots)) me.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
      const set = (next: unknown) => {
        const value = typeof next === 'function' ? (next as (p: unknown) => unknown)(me.slots[i]) : next
        if (me.dead || Object.is(value, me.slots[i])) return
        me.slots[i] = value
        update()
      }
      return [me.slots[i], set]
    },
    useEffect: (effect: () => unknown, deps?: unknown[]) => {
      const [me, i] = [current, cursor++]
      if (same(me.slots[i]?.deps, deps)) return
      effects.push(() => {
        me.slots[i]?.cleanup?.()
        const cleanup = effect()
        me.slots[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      })
    },
    useLayoutEffect: () => {},
    useMemo: (make: () => unknown, deps?: unknown[]) => {
      const [me, i] = [current, cursor++]
      if (!same(me.slots[i]?.deps, deps)) me.slots[i] = { deps, value: make() }
      return me.slots[i].value
    },
  }
  return { view, fakes }
}

export function all(node: unknown, match: (e: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, match))
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const e = node as Element
  return [...(match(e) ? [e] : []), ...all(e.props.children, match)]
}

const deferred = () => {
  let resolve!: (value: object) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<object>((ok, fail) => ([resolve, reject] = [ok, fail]))
  return { promise, resolve, reject }
}

export async function detail(t: TestContext, initial = table('1S', 4)) {
  t.mock.timers.enable({ apis: ['setInterval'] }) // the elapsed-time ticker of an occupied table
  const { view, fakes } = renderer()
  // One pending answer per server function; a test settles the one of the attempt it is about.
  const calls: Record<string, ReturnType<typeof deferred>> = {}
  const server = (name: string) => () => (calls[name] = deferred()).promise
  const useT = () => ({
    t: (key: any, params?: any) => tr('en', msg(key, params)),
    tr: (m: any) => tr('en', m),
    trFields: (fields: Record<string, any> = {}) => Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, tr('en', m)])),
    status: (s: string) => (s === BookingStatus.cancelled ? en['status.cancelled'] : s),
    fmt: { dateTime: String },
  })
  const { TableDetail } = await load('src/components/floor-plan/table-detail.tsx', ['TableDetail'], {
    ...fakes,
    useT,
    useDismiss: () => {},
    blockTable: server('blockTable'),
    unblockTable: server('unblockTable'),
    seatWalkIn: server('seatWalkIn'),
    undoBooking: server('undoBooking'),
    releaseTable: server('releaseTable'),
  })
  let current: any = initial
  const change = (patch: object) => {
    current = { ...current, ...patch }
    if ('blocks' in patch) current.block = activeBlock(current.blocks, Date.now())
    view.update()
  }
  let cancelled: unknown[] = []
  // A live update of the cancelled list.
  const arrive = (rows: unknown[]) => {
    cancelled = rows
    view.update()
  }
  let stale = 0
  const moves: unknown[] = []
  const props = { now: Date.now, timezone: 'America/Bogota', todayClose: null, onClose: () => {}, onStale: () => void stale++, onReserve: () => {}, onMove: (target: unknown) => void moves.push(target) }
  view.mount(() => ({
    type: TableDetail,
    props: { ...props, table: current, cancelled, date: '2026-10-19', onOccupation: (_: string, occupation: unknown) => change({ occupation }), onBlock: (_: string, blocks: unknown) => change({ blocks }) },
  }))

  const byId = (testid: string) => all(view.tree, (e) => e.props['data-testid'] === testid)[0]
  const button = (label: string) => all(view.tree, (e) => e.type === 'button' && text(e) === label)[0]
  const press = (label: string) => button(label).props.onClick()
  const alerts = () => all(view.tree, (e) => e.props.role === 'alert').map(text)
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  // Starts a block save and leaves it pending.
  const startBlock = () => {
    press(en['floor.block'])
    byId('block-confirm').props.onClick()
  }
  const settle = async (name: string, answer: Answer) => {
    if (answer === 'throw') calls[name].reject(new Error('offline'))
    else calls[name].resolve(answer)
    await flush()
  }
  return { view, byId, button, press, alerts, startBlock, settle, change, arrive, calls, stale: () => stale, moves }
}

export type Answer = 'throw' | { ok: boolean; [k: string]: unknown }
