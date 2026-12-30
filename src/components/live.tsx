import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ACCOUNT_PARAM, drawnAccount, reloadIfOther } from '../lib/screen-account'
import { getMe } from '../server/api'
import type { AppEvent } from '../server/events'

const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 30_000

type Handler = (e: AppEvent) => void
type Live = { connected: boolean; subscribe: (h: Handler) => () => void }

const LiveContext = createContext<Live | null>(null)

// A single SSE connection for the whole shell; screens subscribe to the events they care about.
export function LiveProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(false)
  const handlers = useRef(new Set<Handler>())

  const navigate = useNavigate()

  useEffect(() => {
    let es: EventSource
    let timer: ReturnType<typeof setTimeout> | undefined
    let wait = RETRY_MIN_MS
    let generation = 0 // bumped on unmount and on leaving the page: a retry started before that is dropped

    // The browser gives up (CLOSED) when a reconnection gets a non-200 answer: the channel is reopened here, unless the session is gone
    // or is another account's by now.
    const retry = async () => {
      const started = generation
      const user = await getMe().catch(() => undefined) // a throw means the server is unreachable, not signed out
      if (started !== generation) return
      if (user === null) return void navigate({ to: '/login' })
      if (reloadIfOther(user)) return
      connect()
    }
    const connect = () => {
      // The account is stated in the URL, as in the export links: the server refuses the channel under another one's cookie.
      const account = drawnAccount()
      es = new EventSource(account ? `/api/events?${ACCOUNT_PARAM}=${encodeURIComponent(account)}` : '/api/events')
      es.onopen = () => {
        wait = RETRY_MIN_MS
        setConnected(true)
      }
      es.onerror = () => {
        setConnected(false)
        if (es.readyState !== EventSource.CLOSED) return // the browser is already retrying
        timer = setTimeout(retry, wait)
        wait = Math.min(wait * 2, RETRY_MAX_MS)
      }
      es.onmessage = (m) => {
        const e = JSON.parse(m.data) as AppEvent
        handlers.current.forEach((h) => h(e))
      }
    }
    const stop = () => {
      generation++
      clearTimeout(timer)
      es.close()
    }
    // A full navigation runs no cleanup: the page goes to the back/forward cache and its stream would keep one of the 6 HTTP/1.1 connections.
    const leave = () => {
      stop()
      setConnected(false)
    }
    const restore = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      wait = RETRY_MIN_MS // coming back is a fresh start, not one more failure
      connect()
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', restore)
    connect()
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', restore)
      stop()
    }
  }, [navigate])

  const subscribe = useCallback((h: Handler) => {
    handlers.current.add(h)
    return () => void handlers.current.delete(h)
  }, [])

  const value = useMemo(() => ({ connected, subscribe }), [connected, subscribe])
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>
}

export function useLive(): Live {
  const ctx = useContext(LiveContext)
  if (!ctx) throw new Error('useLive requiere <LiveProvider>')
  return ctx
}

// Subscribes `handler` while the component is mounted, without reconnecting if its identity changes.
export function useLiveEvents(handler: Handler) {
  const { subscribe } = useLive()
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => subscribe((e) => ref.current(e)), [subscribe])
}
