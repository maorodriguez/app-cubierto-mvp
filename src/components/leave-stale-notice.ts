// A retry worked and the stale notice is about to go: focus on its button would fall to the page body, so the list takes it.
export const leaveStaleNotice = (list: HTMLElement | null) => {
  if (document.activeElement?.closest('[data-stale]')) list?.focus()
}
