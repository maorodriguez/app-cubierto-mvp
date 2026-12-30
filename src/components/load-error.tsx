import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n/react'
import { UNAVAILABLE_ERROR } from '../lib/client-errors'
import { msg, tr, type Msg } from '../i18n/core'
import { logout } from '../server/api'

// Error screen of every route (the router's default): a translated message and a retry, never the error's own text.
// An unavailable restaurant gets its own message and a sign-out instead (a retry cannot help), in Spanish and English: the account's language is unreadable while its database is down.
export function LoadError({ error }: { error: unknown }) {
  const { t } = useT()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [unreachable, setUnreachable] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const message = (error as Error | undefined)?.message ?? ''
  // Invalidating re-runs the loaders and resets the error boundary.
  const retry = () => {
    // A code file that failed to download can stay failed in the browser's module cache: only a new document fetches it again.
    if (/dynamically imported module|Importing a module script failed/.test(message)) return window.location.reload()
    setBusy(true)
    void router.invalidate().finally(() => {
      setBusy(false)
      // Disabling the button dropped the focus, and a screen that fails again is a new one: hand it back once React has drawn.
      setTimeout(() => {
        if (document.activeElement !== document.body) return
        const again = document.querySelector<HTMLElement>('[data-retry]')
        if (again) return again.focus()
        // It worked and this screen is gone: the focus goes to the page that took its place.
        const main = document.querySelector('main')
        if (!main) return
        // Focusable only while it holds this focus: left behind, every click on plain text would focus it and Tab would start from its top.
        const drop = (e: Event) => {
          if (e.type === 'blur' && document.activeElement === main) return // only the window lost the focus
          main.removeAttribute('tabindex')
          main.removeEventListener('blur', drop)
          main.removeEventListener('mousedown', drop)
        }
        main.addEventListener('blur', drop)
        main.addEventListener('mousedown', drop)
        main.tabIndex = -1
        main.focus({ preventScroll: true }) // scrolled to its top edge it would sit under the top bar
      })
    })
  }
  const signOut = () => {
    setBusy(true)
    setUnreachable(false)
    void logout()
      .then((res) => {
        if (res?.signedOut !== true) throw new Error('not signed out')
        return router.invalidate()
      })
      .then(() => router.navigate({ to: '/login' }))
      .catch(() => setUnreachable(true)) // the button is ready to press again
      .finally(() => setBusy(false))
  }
  // A failed sign-out: the focus that disabling the button dropped goes back to it, once it is drawn enabled.
  useEffect(() => {
    if (unreachable && !busy && button.current && document.activeElement === document.body) button.current.focus()
  }, [unreachable, busy])
  const down = message === UNAVAILABLE_ERROR
  const es = (key: Msg['key']) => <span lang="es">{tr('es', msg(key))}</span>
  const en = (key: Msg['key']) => <span lang="en">{tr('en', msg(key))}</span>
  // One line per language on the unavailable screen; else the language in use.
  const say = (key: Msg['key']) =>
    down ? (
      <>
        <span className="block">{es(key)}</span>
        <span className="mt-2 block">{en(key)}</span>
      </>
    ) : (
      t(key)
    )
  const label = (key: Msg['key']) => (down ? <>{es(key)} / {en(key)}</> : t(key))
  return (
    <section role="alert" data-testid={down ? undefined : 'load-error'} className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <p className="text-base font-medium">{say(down ? 'error.tenant.unavailable' : 'common.loadFailed')}</p>
      {unreachable && (
        <p data-testid="sign-out-failed" className="text-sm text-cancelada">
          {say('common.serverUnreachable')}
        </p>
      )}
      <button ref={button} type="button" data-retry={down ? undefined : true} onClick={down ? signOut : retry} disabled={busy} className="touch-target rounded-control bg-primary px-5 text-sm font-medium text-on-primary disabled:opacity-60">
        {label(busy ? 'common.loading' : down ? 'shell.logout' : 'common.retry')}
      </button>
    </section>
  )
}
