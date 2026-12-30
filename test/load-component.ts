import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { transformWithOxc } from 'vite'
import { msg, tr, type Locale } from '../src/i18n/core.ts'

// Loads a real component or hook under node:test, which has no DOM and cannot read JSX: the source is compiled with the installed
// Vite and every import is injected. A name in `fakes` wins; `src/lib` modules are the real ones; `.ts` hooks under
// `src/components` are loaded the same way; anything else (child components, icons) is an inert function.
export async function load<T = any>(path: string, names: string[], fakes: Record<string, unknown>): Promise<T> {
  let { code } = await transformWithOxc(readFileSync(path, 'utf8'), path, { jsx: { runtime: 'classic', pragma: '__h', pragmaFrag: 'Fragment' } })
  const scope: Record<string, unknown> = { __h: h, Fragment: 'fragment' }
  for (const [statement, list, spec] of [...code.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/gm)]) {
    const base = resolve(dirname(path), spec)
    const file = spec.startsWith('.') ? [base, `${base}.ts`].find((f) => f.endsWith('.ts') && existsSync(f)) : undefined
    const parts = list.split(',').map((p) => p.trim()).filter(Boolean).map((p) => p.split(/\s+as\s+/))
    // One instance per import statement, so the names it brings in share the module's state.
    const component = file?.includes(`${sep}src${sep}components${sep}`) ? await load<any>(file, parts.map(([from]) => from).filter((from) => !(from in fakes)), fakes) : undefined
    for (const [from, as = from] of parts) {
      if (from in fakes) scope[as] = fakes[from]
      else if (from === 'createElement') scope[as] = h
      else if (file?.includes(`${sep}src${sep}lib${sep}`)) scope[as] = (await import(pathToFileURL(file).href))[from]
      else if (component) scope[as] = component[from]
      else scope[as] = () => null
    }
    code = code.replace(statement, '')
  }
  for (const [statement, name] of code.matchAll(/^import\s+(\w+)\s+from\s*["'][^"']+["'];?/gm)) {
    scope[name] = fakes[name]
    code = code.replace(statement, '')
  }
  const body = `${code.replace(/^export /gm, '')}\nreturn { ${names.join(', ')} }`
  return new Function(...Object.keys(scope), body)(...Object.values(scope)) as T
}

export type Element = { type: unknown; props: Record<string, any> }
const h = (type: unknown, props: object | null, ...children: unknown[]): Element => ({ type, props: { ...props, ...(children.length ? { children } : {}) } })

// First element of the rendered tree that matches. Child components are not expanded.
export function find(node: unknown, match: (e: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match)
      if (found) return found
    }
    return undefined
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as Element
  return match(element) ? element : find(element.props.children, match)
}

export const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : node && typeof node === 'object' && 'props' in node ? text((node as Element).props.children) : ''

export const useT = () => {
  const t = (key: any, params?: any) => tr('en', msg(key, params))
  return { t, tr: (m: any) => tr('en', m), trFields: () => ({}), origin: String }
}

// A minimal React: enough hooks to mount, re-render and unmount one component.
export function reactFakes() {
  const slots: any[] = []
  let cursor = 0
  let effects: (() => void)[] = []
  let run: () => void = () => {}
  let busy = false
  let dirty = false
  const slot = (init: () => unknown) => {
    const i = cursor++
    if (!(i in slots)) slots[i] = init()
    return i
  }
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const useMemo = (make: () => unknown, deps?: unknown[]) => {
    const i = slot(() => ({}))
    if (!same(slots[i].deps, deps)) slots[i] = { deps, value: make() }
    return slots[i].value
  }
  const fakes = {
    // Here every effect runs in the order declared, which is also the order that matters.
    useLayoutEffect: (effect: () => unknown, deps?: unknown[]) => fakes.useEffect(effect, deps),
    createContext: () => ({ Provider: 'provider' }),
    useContext: () => null,
    useId: () => 'id',
    useRef: (value: unknown) => slots[slot(() => ({ current: value }))],
    useState: (init: unknown) => {
      const i = slot(() => (typeof init === 'function' ? (init as () => unknown)() : init))
      const set = (next: unknown) => {
        const value = typeof next === 'function' ? (next as (p: unknown) => unknown)(slots[i]) : next
        if (Object.is(value, slots[i])) return
        slots[i] = value
        run()
      }
      return [slots[i], set]
    },
    useMemo,
    useCallback: (fn: unknown, deps?: unknown[]) => useMemo(() => fn, deps),
    useEffect: (effect: () => unknown, deps?: unknown[]) => {
      const i = slot(() => ({}))
      if (same(slots[i].deps, deps)) return
      effects.push(() => {
        slots[i].cleanup?.()
        const cleanup = effect()
        slots[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      })
    },
  }
  function mount<T>(component: () => T) {
    // `batch`: what a handler sets is drawn after it returns, as React does, so refs keep the last render's values meanwhile.
    const batch = (handler: () => void) => {
      busy = true
      try {
        handler()
      } finally {
        busy = false
      }
      if (dirty) run()
    }
    const view = { current: undefined as T, unmount: () => slots.forEach((s) => s?.cleanup?.()), rerender: () => run(), batch }
    run = () => {
      dirty = true
      if (busy) return
      busy = true
      while (dirty) {
        dirty = false
        cursor = 0
        effects = []
        view.current = component()
        effects.forEach((e) => e())
      }
      busy = false
    }
    run()
    return view
  }
  return { fakes, mount }
}

// Calls every component the loader compiled. An inert child (another file) renders nothing, so it stays as an element with its props.
export function expand(node: unknown): any {
  if (Array.isArray(node)) return node.map(expand)
  if (!node || typeof node !== 'object' || !('props' in node)) return node
  const { type, props } = node as Element
  if (typeof type === 'function') {
    const out = type(props)
    if (out != null) return expand(out)
  }
  return { type, props: { ...props, children: expand(props.children) } }
}

export function all(node: unknown, match: (e: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, match))
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const e = node as Element
  return [...(match(e) ? [e] : []), ...all(e.props.children, match)]
}
export const i18n = (locale: Locale = 'en') => () => ({
  t: (key: any, params?: any) => tr(locale, msg(key, params)),
  tr: (m: any) => tr(locale, m),
  trFields: () => ({}),
  locale,
  origin: String,
  status: String,
  weekday: (n: number) => `weekday ${n}`,
  fmt: { date: (d: string) => d, instantDate: (n: number) => `day ${n}`, dateTime: String },
})

// Hooks for a single render: state keeps its initial value and effects do not run (no timer is left behind).
const statics = {
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: (current: unknown) => ({ current }),
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
}
export const fakes = (more: Record<string, unknown> = {}) => ({ ...statics, useT: i18n(), useRouter: () => ({ state: { location: { pathname: '/', search: {} } }, invalidate: async () => {} }), useNavigate: () => () => {}, ...more })
export const render = async (path: string, name: string, props: object = {}, more: Record<string, unknown> = {}) => {
  const mod = await load<Record<string, (p: object) => unknown>>(path, [name], fakes(more))
  return expand(mod[name](props))
}

// Booking actions at rest, for the views that take them.
export const idle = { busyId: null, errors: {}, orphanedErrors: () => [] }

// node:test has no layout: this turns a Tailwind size such as w-72 or max-h-[calc(100dvh-var(--x,4rem)-1rem)] into px.
export function sizePx(utility: string, { vw = 0, vh = 0, root = 16, vars = {} as Record<string, number> } = {}): number {
  const value = /\[(.*)\]$/.exec(utility)?.[1]
  if (value === undefined) return Number(utility.slice(utility.lastIndexOf('-') + 1)) * 0.25 * root
  let css = value.replaceAll('_', ' ')
  for (let last = ''; last !== css; ) {
    last = css
    css = css.replace(/var\((--[\w-]+)(?:,([^()]*))?\)/, (_, name, fallback) => (name in vars ? `${vars[name]}px` : `(${fallback})`))
  }
  const units: Record<string, number> = { rem: root, px: 1, dvh: vh / 100, vh: vh / 100, dvw: vw / 100, vw: vw / 100 }
  css = css.replace(/([\d.]+)(rem|px|dvh|vh|dvw|vw)/g, (_, n, unit) => `(${Number(n) * units[unit]})`)
  return new Function(`return ${css.replace(/calc\(/g, '(').replace(/\b(min|max)\(/g, 'Math.$1(')}`)() as number
}

// A settings refusal brought into view stops clear of the settings links (60px), which stick under the top bar, taller than usual once it
// wraps on a narrow screen or with large text, and clear of the tab bar.
export function clearOfTheStickyRows(className: string, name: string) {
  const margin = className.split(' ').find((c) => c.startsWith('scroll-mt-'))!
  for (const topbar of [64, 146]) assert.ok(sizePx(margin, { vars: { '--topbar-height': topbar } }) >= topbar + 60, `${name} under a ${topbar}px top bar`)
  assert.match(className, /scroll-mb-24/, name)
}
