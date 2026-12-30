import { useEffect, useState, type RefObject } from 'react'

// Closes a popover with Escape or with a click outside `ref`.
export function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void, ignore?: string) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element
      if (ignore && target.closest?.(ignore)) return
      if (ref.current && !ref.current.contains(target)) onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, ref, onClose, ignore])
}

// Publishes the element's height as a CSS variable on the root, for what has to keep clear of a bar that wraps (0 while it is hidden).
export function useHeightVar(ref: RefObject<HTMLElement | null>, name: string) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty(name, `${el.offsetHeight}px`))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, name])
}

export function useFullscreen() {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const toggle = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
  return { full, toggle }
}
