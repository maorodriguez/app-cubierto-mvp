import type { TestContext } from 'node:test'
import { fakes, load, reactFakes } from './load-component.ts'

// Mounts a bar that publishes its height, with a fake ResizeObserver that reports only what it was told to observe, as the browser's does.
export async function mountBar(t: TestContext, path: string, name: string, props: object, offsetHeight: number, more: Record<string, unknown> = {}) {
  const published: string[] = []
  const el = { offsetHeight }
  const observers: { seen: Set<unknown>; report: () => void }[] = []
  const saved = { ResizeObserver: globalThis.ResizeObserver, document: (globalThis as any).document }
  t.after(() => void Object.assign(globalThis, saved))
  ;(globalThis as any).ResizeObserver = class {
    seen = new Set<unknown>()
    report: () => void
    constructor(callback: () => void) {
      this.report = callback
      observers.push(this)
    }
    observe(target: unknown) {
      this.seen.add(target)
    }
    disconnect() {
      this.seen.clear()
    }
  }
  ;(globalThis as any).document = { documentElement: { style: { setProperty: (key: string, value: string) => published.push(`${key}: ${value}`) } } }
  const react = reactFakes()
  const mod = await load<Record<string, (p: object) => any>>(path, [name], fakes({
    ...react.fakes,
    useRef: (value: unknown) => react.fakes.useRef(value === null ? el : value), // the bar's own element
    ...more,
  }))
  const view = react.mount<any>(() => mod[name](props))
  // The bar changes size; only an observer watching it hears of it.
  const resize = () => observers.forEach((o) => o.seen.has(el) && o.report())
  return { view, published, resize }
}
