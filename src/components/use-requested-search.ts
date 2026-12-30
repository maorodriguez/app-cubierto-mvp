import { useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

type ScreenRoute = { fullPath: string; options: { pendingMs?: number } }
// An index route's full path ends in a slash that the address does not have.
const bare = (path: string) => path.replace(/\/$/, '')

// The search of a list screen whose loaded data carries its criteria as `key`.
export function useRequestedSearch<T>(route: ScreenRoute, schema: { parse: (search: unknown) => T }, key: string): { search: T; loading: boolean } {
  // The controls follow the URL, which is ahead of the data while an answer is on its way. On the way out it is another screen's URL.
  const requested = useRouterState({ select: (s) => (bare(s.location.pathname) === bare(route.fullPath) ? JSON.stringify(schema.parse(s.location.search)) : key) })
  // A slow answer leaves the screen up, with its typed text and focus: "Cargando…" as a whole page is only for arriving here.
  useEffect(() => {
    route.options.pendingMs = Infinity
    return () => {
      route.options.pendingMs = undefined
    }
  }, [])
  return { search: JSON.parse(requested), loading: key !== requested }
}
