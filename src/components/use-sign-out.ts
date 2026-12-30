import { createElement as h, useRef, useState } from 'react'
import { useT } from '../i18n/react'
import { IconClose } from './icons'

// Sign-out of the app shell and of the platform panel. It counts only when the server confirms it (`signedOut` is true): an error page,
// or something answering in the server's place, leaves the session open. Otherwise the screen stays with `notice`.
export function useSignOut(signOut: () => Promise<{ signedOut?: unknown } | null | undefined>, leave: () => Promise<unknown>, place = 'fixed inset-x-3 top-2') {
  const [failed, setFailed] = useState(false)
  // What the sign-out was pressed on, then what stands in for it once its menu is closed.
  const opener = useRef<(HTMLElement | null | undefined)[]>([])
  const { t } = useT()

  async function press() {
    setFailed(false)
    const from = document.activeElement as HTMLElement | null
    const menu = from?.closest('[role="dialog"]')
    const trigger = menu && [...menu.parentElement!.querySelectorAll<HTMLElement>('[aria-haspopup]')].find((el) => !menu.contains(el))
    opener.current = [from === document.body ? null : from, trigger, document.querySelector<HTMLElement>('header [aria-haspopup]')]
    const done = await signOut().then(
      (res) => res?.signedOut === true,
      () => false,
    )
    if (!done) return setFailed(true)
    await leave()
  }

  function close() {
    setFailed(false)
    // The first one still drawn: a closed menu, or a bar hidden at this width, has no boxes.
    opener.current.find((el) => el?.getClientRects().length)?.focus()
  }

  // At the top: at the bottom it would cover "Salir" in the "Más" sheet. The platform hangs it below its header, which holds its controls.
  const notice =
    failed &&
    h(
      'div',
      { role: 'alert', 'data-testid': 'sign-out-failed', className: `${place} z-40 mx-auto flex max-w-md items-center gap-2 rounded-card bg-surface py-1 pl-4 pr-1 shadow-overlay` },
      h('p', { className: 'min-w-0 flex-1 text-sm text-cancelada' }, t('common.serverUnreachable')),
      h('button', { type: 'button', onClick: close, 'aria-label': t('common.close'), className: 'touch-target grid place-items-center rounded-control hover:bg-ink/5' }, h(IconClose)),
    )

  return { press, notice }
}
