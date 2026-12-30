import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { customersSearchSchema, surveysSearchSchema } from '../lib/route-search'

// Whether the URL still points at the screen, and tab, this component was mounted on. What finishes late (a typed text still
// waiting, a save still running) checks it, so it never brings back what was left meanwhile.
export function useStillHere(): () => boolean {
  const router = useRouter()
  const screen = () => {
    const { pathname, search } = router.state.location
    const { view } = search as { view?: string }
    // Only a value its screen's schema knows names a second tab; any other is the first one.
    const tab = customersSearchSchema.shape.view.parse(view) ?? surveysSearchSchema.shape.view.parse(view)
    return tab ? `${pathname}#${tab}` : pathname
  }
  const [mounted] = useState(screen)
  return () => screen() === mounted
}
