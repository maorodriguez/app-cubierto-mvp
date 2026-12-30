import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_APPEARANCE, type Appearance } from './cookies'
import { createSaver, writeCookies } from './saver'

type Persist = (look: Appearance) => Promise<unknown>
type Ctx = { appearance: Appearance; choose: (change: Partial<Appearance>) => Promise<void>; failed: boolean; registerPersist: (p: Persist) => () => void }
const AppearanceContext = createContext<Ctx>({ appearance: DEFAULT_APPEARANCE, choose: async () => {}, failed: false, registerPersist: () => () => {} })

// Owns the look on screen. `server` is the look the server rendered (account, else cookies, else defaults): it takes over
// again whenever it changes, except while a save is in flight. Returns the effective look (for <html>) and the context value.
export function useAppearanceState(server: Appearance) {
  const [look, setLook] = useState(server)
  const [failed, setFailed] = useState(false)
  const [settled, setSettled] = useState(0)
  const persistRef = useRef<Persist | undefined>(undefined)
  const saver = useRef<ReturnType<typeof createSaver> | null>(null)
  if (!saver.current)
    saver.current = createSaver({
      initial: server,
      persist: () => persistRef.current,
      apply: (l) => {
        setLook(l)
        writeCookies(l)
      },
      failed: setFailed,
      settled: () => setSettled((n) => n + 1),
    })
  // Adopt the server's look when it changes, and again when a save settles (it may have changed while the save was in flight).
  useEffect(() => saver.current!.sync(server), [server.theme, server.mode, settled]) // eslint-disable-line react-hooks/exhaustive-deps
  // Several selectors may be mounted at once: unregistering one must not remove another's way of saving.
  const registerPersist = useCallback((p: Persist) => {
    persistRef.current = p
    return () => {
      if (persistRef.current === p) persistRef.current = undefined
    }
  }, [])
  const choose = useCallback((change: Partial<Appearance>) => saver.current!.choose(change), [])
  return { look, value: useMemo<Ctx>(() => ({ appearance: look, choose, failed, registerPersist }), [look, choose, failed, registerPersist]) }
}

export const AppearanceProvider = ({ value, children }: { value: Ctx; children: ReactNode }) => <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>

// The selector's view: the look, a way to choose (saved through `persist` when there is a session) and whether the last save failed.
export function useChooseAppearance(persist?: (look: Appearance) => Promise<unknown>) {
  const { appearance, choose, failed, registerPersist } = useContext(AppearanceContext)
  useEffect(() => (persist ? registerPersist(persist) : undefined), [persist, registerPersist])
  return { appearance, choose, failed }
}
