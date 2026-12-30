import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useStillHere } from '../use-still-here'

// The search the URL asks for, for a screen whose own is the loaded one: that one trails a slow answer, so a clear undone by an early
// Back would never show in it. Once another screen or tab is asked for, its URL says nothing about this box.
export function useAskedText(read: (search: unknown) => string) {
  const stillHere = useStillHere()
  const asked = useRouterState({ select: (s) => read(s.location.search) })
  const held = useRef(asked)
  if (stillHere()) held.current = asked
  return held.current
}

// The search box (and the people boxes of Base de reservas): typed text is local and reaches the URL 300 ms after the last key. Only a
// text that did not come from here (a cleared search, the back button) replaces what is typed, so a late answer never erases newer
// letters.
export function useSearchText(q: string, apply: (text: string) => void) {
  const stillHere = useStillHere()
  const [text, setText] = useState(q)
  const sent = useRef(q)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Only for a number box: what is not a number reads as '', so the text alone does not empty it.
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (q === sent.current) return
    clearTimeout(timer.current)
    timer.current = undefined
    sent.current = q
    setText(q)
  }, [q])
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    text,
    input,
    type(value: string, pause = 300) {
      setText(value)
      clearTimeout(timer.current)
      const send = () => {
        // On the way out, applying would cancel the departure. It waits: Back may return before this screen is gone.
        if (!stillHere()) return void (timer.current = setTimeout(send, 300))
        timer.current = undefined
        sent.current = value.trim()
        apply(value.trim())
      }
      timer.current = setTimeout(send, pause)
    },
    // Also cancels a text still waiting to be sent.
    reset() {
      clearTimeout(timer.current)
      timer.current = undefined
      sent.current = ''
      setText('')
      if (input.current) input.current.value = ''
    },
    // A text sent and then not applied: the box goes back to `q`, unless newer letters are waiting.
    revert(q: string) {
      if (timer.current) return
      sent.current = q
      setText(q)
    },
  }
}
