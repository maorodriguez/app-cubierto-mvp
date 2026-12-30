import { useEffect, type RefObject } from 'react'

// Keeps keyboard focus inside a modal even when the focused control is unmounted (a reload after a call, a row that disappeared): focus
// falls to <body> and the dialog's own Tab handling would never see the key. Returns a `rescue` to call after such a reload; meanwhile a
// document-level Tab handler pulls focus back in when it has escaped. The dialog needs tabIndex={-1} as the last resort target.
export function useModalFocus(dialog: RefObject<HTMLElement | null>, preferred: RefObject<HTMLElement | null>) {
  const rescue = () => {
    const d = dialog.current
    if (d && !d.contains(document.activeElement)) (preferred.current ?? d).focus()
  }
  // After every render: a modal never leaves focus on <body> (the reload that removed the focused row commits after the call returns).
  // One tick later: a render flushed inside a blur sees <body> although the next control is about to get the focus.
  useEffect(() => {
    if (document.activeElement === document.body) setTimeout(rescue)
  })
  useEffect(() => {
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const d = dialog.current
      if (d && !d.contains(document.activeElement)) {
        e.preventDefault()
        ;(preferred.current ?? d).focus()
      }
    }
    document.addEventListener('keydown', onTab, true)
    return () => document.removeEventListener('keydown', onTab, true)
  }, [dialog, preferred])
  return rescue
}
