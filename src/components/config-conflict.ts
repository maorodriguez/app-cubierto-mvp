import { useEffect, useRef, useState } from 'react'

// The stored data a form was filled from. A newer version is taken up, and the form refilled, unless the form holds unsaved
// edits: those keep their old stamps and version, so no stamp sits next to an older value and the next save is refused.
// `discard` drops the edits at the next version: call it after a save that was stored or refused. It names the version held when the
// save was sent: if a reload took up a newer one before the answer came, there is nothing left to drop.
// `older` is for a section that also asks the server outside its loader and puts the answer in with `take`: a loader copy read
// before that answer must not replace it.
export function useHeld<T>(fresh: T, version: (data: T) => string, dirty: (held: T) => boolean, refill: (fresh: T) => void, older?: (fresh: T, held: T) => boolean) {
  const [held, setHeld] = useState(fresh)
  const [drop, setDrop] = useState<string | null>(null)
  if (version(fresh) !== version(held) && !older?.(fresh, held) && (drop === version(held) || !dirty(held))) {
    setHeld(() => fresh)
    setDrop(null)
    refill(fresh)
  }
  return [held, () => setDrop(version(held)), setHeld] as const
}

// What has the focus inside a form: a field, or one of its buttons. An editor does not refill under it: what is typed next would join
// values its author never saw, and Save would send them in place of the ones on screen.
export function useFocusInForm() {
  const [at, setAt] = useState<HTMLElement | null>(null)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!leaving) return
    setLeaving(false)
    at?.blur()
    setAt(null) // a field the refill disabled has already lost the focus, without a blur event
  }, [leaving])
  return {
    focused: !!at,
    onButton: at?.tagName === 'BUTTON',
    blur: () => at?.blur(),
    // Takes the focus away once a refill that a save asked for has changed what the form shows.
    leave: () => setLeaving(true),
    onFocus: (e: React.FocusEvent) => setAt(e.target as HTMLElement),
    // A window that loses the focus blurs the field, which is still the one typed into on return.
    onBlur: (e: React.FocusEvent) => {
      if (e.target !== document.activeElement && !e.currentTarget.contains(e.relatedTarget)) setAt(null)
    },
    // For the save button: not every browser focuses a clicked one, and the focus would leave the form on the way to it.
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault()
      e.currentTarget.focus()
    },
  }
}

// While a save runs the controls stay as sent, without being disabled, which would drop the focus of someone who saved with Enter. An edit
// tried meanwhile, from any source, is not applied: the control loses the focus, so nothing typed on after it lands either, and it is said.
export function useDropWhileSaving(busy: boolean) {
  const [dropped, setDropped] = useState(false)
  return {
    dropped,
    clear: () => setDropped(false),
    // For every change: true when it is not to be applied.
    refused: (e: React.ChangeEvent<HTMLElement>) => {
      if (busy) e.currentTarget.blur()
      setDropped(busy)
      return busy
    },
  }
}

// The version a list section sends. Its add form keeps the one it was started from: a reload caused by another section must not make
// the save look up to date. Empty again, it follows the list. `discard` takes up the next version and leaves what was typed.
export const useSeen = (version: string, form: object, empty: object) => useHeld(version, (v) => v, () => JSON.stringify(form) !== JSON.stringify(empty), () => {})

// Where a settings section stops when brought into view: under the top bar, which grows when it wraps, and the section links.
// In a short window (400% zoom, very large text) the links are not sticky, so only the bars that stay are cleared.
export const sectionScroll = 'scroll-mt-[calc(var(--topbar-height,4rem)+4rem)] [@media(max-height:22rem)]:scroll-mt-[var(--topbar-height,4rem)]'
// A refusal also clears the tab bar.
export const refusalScroll = `${sectionScroll} scroll-mb-24 [@media(max-height:22rem)]:scroll-mb-[var(--tabbar-height,0px)]`

// Too tall for what its scroll margins, the room of the bars, leave of the window.
const tooTall = (el: HTMLElement) => {
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(el)
  return el.offsetHeight + parseFloat(scrollMarginTop) + parseFloat(scrollMarginBottom) > innerHeight
}

// Ref for a section's error: a refused delete can be far below it. A frame later, once the inserted line has settled. One that does not
// fit (very large text) shows its start: "nearest" would leave its first lines under the bars.
export const reveal = (el: HTMLElement | null) => {
  if (el) requestAnimationFrame(() => el.scrollIntoView({ block: el.offsetHeight && tooTall(el) ? 'start' : 'nearest' }))
}

// Into view clear of the bottom bar. Not scrollIntoView, which also makes Tab go on from the element instead of from where it was.
export const peek = (el: HTMLElement | null) => {
  if (el) requestAnimationFrame(() => scrollBy(0, Math.max(0, el.getBoundingClientRect().bottom + 96 - innerHeight)))
}
