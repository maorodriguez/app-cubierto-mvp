import { useEffect, useRef, useState } from 'react'
import type { Msg } from '../../i18n/core'
import { MAX_TAGS, TAG_NAME_MAX, type TagUsage } from '../../lib/tags'
import { createTag, deleteTag, renameTag } from '../../server/api'
import { IconClose } from '../icons'
import { useModalFocus } from './use-modal-focus'
import { useT } from '../../i18n/react'
import { reloadUnlessSilent } from '../server-answers'
import { saveAnswer } from '../../lib/save-answer'

type Props = { tags: TagUsage[]; onClose: () => void; onChanged: () => Promise<unknown> | void }

const field = 'h-11 min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'
const button = 'touch-target rounded-control px-3 text-sm font-medium hover:bg-ink/5 disabled:opacity-60'

// "Etiquetas": create, rename and delete the restaurant's tags, with how many customers use each one.
export function TagManager({ tags, onClose, onChanged }: Props) {
  const { t, tr, trFields } = useT()
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [fieldError, setFieldError] = useState<{ key: 'new' | number; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const rescue = useModalFocus(dialog, first)
  // Where focus goes after a control disappears (saving a rename, answering a confirmation): a data-focus key, re-applied after each render.
  const [focus, setFocus] = useState<{ key: string; n: number } | null>(null)
  const goTo = (key: string) => setFocus((f) => ({ key, n: (f?.n ?? 0) + 1 }))
  useEffect(() => {
    if (focus) dialog.current?.querySelector<HTMLElement>(`[data-focus="${focus.key}"]`)?.focus()
  }, [focus])
  useEffect(() => {
    // Closing returns focus to the control that opened the manager.
    const opener = document.activeElement as HTMLElement | null
    first.current?.focus()
    return () => opener?.focus?.()
  }, [])
  // Escape closes even when the focused control was removed (for example after saving a rename).
  useEffect(() => {
    // Capture phase: only this dialog closes, not the detail panel under it.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [onClose])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>('input, button:not([disabled])')]
    const [a, z] = [items[0], items[items.length - 1]]
    if (e.shiftKey && document.activeElement === a) (e.preventDefault(), z.focus())
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus())
  }

  // Runs one server call: a rejection shows its message (next to the field when it has one), a thrown error a generic text; the list reloads either way, unless the server is silent.
  async function run(key: 'new' | number, call: () => Promise<{ ok: true } | { ok: false; error: Msg; fields?: Record<string, Msg> }>): Promise<boolean> {
    if (busy) return false // buttons use aria-disabled, not disabled: a disabled focused button stops receiving keys
    setError(null)
    setNotice(null)
    setFieldError(null)
    setBusy(true)
    let answered = true
    try {
      const res = await call()
      if (res.ok) return true
      const named = trFields(res.fields).name
      if (named) setFieldError({ key, text: named })
      else setError(tr(res.error))
      return false
    } catch {
      answered = false
      setError(t('customers.tags.failed'))
      return false
    } finally {
      setBusy(false)
      // Not with the server silent: the reload would replace the screen, and the typed name with it.
      await reloadUnlessSilent(answered, onChanged)
      rescue() // the row that had focus may be gone after the reload
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (await run('new', async () => saveAnswer(await createTag({ data: { name: newName } }), 'tag'))) setNewName('')
    goTo('new')
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    const id = editing.id
    if (await run(id, async () => saveAnswer(await renameTag({ data: editing }), 'tag'))) {
      setEditing(null)
      goTo(`rename-${id}`)
    }
  }

  async function remove(id: number) {
    const tag = tags.find((x) => x.id === id)
    let removed = 0
    const done = await run(id, async () => {
      const res = saveAnswer(await deleteTag({ data: { id } }), 'removed')
      if (res.ok) removed = res.removed
      return res
    })
    if (!done) return
    setConfirming(null)
    goTo('new')
    const key = removed === 0 ? 'customers.tagManager.removed.none' : 'customers.tagManager.removed'
    setNotice(t(key, { name: tag?.name ?? '', count: removed }))
  }

  const usage = (n: number) => t('customers.tagManager.usage', { count: n })

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-scrim-strong sm:place-items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('customers.tagManager.title')}
        data-testid="tag-manager"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-card bg-surface p-4 shadow-overlay sm:rounded-card"
      >
        <header className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{t('customers.tagManager.title')}</h2>
            <p className="text-xs text-muted" data-testid="tag-count">
              {t('customers.tagManager.count', { count: tags.length, max: MAX_TAGS })}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
        </header>

        <form onSubmit={create} className="space-y-1" noValidate>
          <div className="flex gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">{t('customers.tags.newLabel')}</span>
              <input name="manager-new-input"
                ref={first}
                value={newName}
                aria-invalid={fieldError?.key === 'new' ? true : undefined}
                aria-describedby={fieldError?.key === 'new' ? 'error-manager-new' : undefined}
                maxLength={TAG_NAME_MAX + 10}
                placeholder={t('customers.tags.newLabel')}
                onChange={(e) => (setNewName(e.target.value), setFieldError(null))}
                data-focus="new"
                data-testid="manager-new-input"
                className={`${field} w-full`}
              />
            </label>
            <button type="submit" disabled={!newName.trim()} aria-disabled={busy} data-testid="manager-create" className="touch-target shrink-0 rounded-control bg-primary px-4 text-sm font-medium text-on-primary disabled:opacity-60 aria-disabled:opacity-60">
              {t('common.create')}
            </button>
          </div>
          {fieldError?.key === 'new' && (
            <p id="error-manager-new" role="alert" data-testid="error-manager-new" className="text-xs text-cancelada">
              {fieldError.text}
            </p>
          )}
        </form>

        <p role="status" data-testid="manager-notice" className={`text-sm text-muted${notice ? ' mt-2' : ''}`}>
          {notice}
        </p>
        {error && (
          <p role="alert" data-testid="manager-error" className="mt-2 text-sm text-cancelada">
            {error}
          </p>
        )}

        {tags.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted" data-testid="manager-empty">
            {t('customers.tagManager.empty')}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line" data-testid="manager-list">
            {tags.map((tag) => (
              <li key={tag.id} data-testid={`manager-tag-${tag.id}`} className="space-y-2 py-2">
                {editing?.id === tag.id ? (
                  <form onSubmit={save} className="space-y-1" noValidate>
                    <div className="flex gap-2">
                      <label className="min-w-0 flex-1">
                        <span className="sr-only">{t('customers.tagManager.nameLabel')}</span>
                        <input name="manager-rename-input"
                          autoFocus
                          value={editing.name}
                          aria-invalid={fieldError?.key === tag.id ? true : undefined}
                          aria-describedby={fieldError?.key === tag.id ? 'error-manager-rename' : undefined}
                          maxLength={TAG_NAME_MAX + 10}
                          onChange={(e) => (setEditing({ id: tag.id, name: e.target.value }), setFieldError(null))}
                          data-testid="manager-rename-input"
                          className={`${field} w-full`}
                        />
                      </label>
                      <button type="submit" aria-disabled={busy} data-testid="manager-rename-save" className="touch-target shrink-0 rounded-control bg-primary px-3 text-sm font-medium text-on-primary aria-disabled:opacity-60">
                        {t('customers.tagManager.save')}
                      </button>
                      <button type="button" onClick={() => (setEditing(null), setFieldError(null), goTo(`rename-${tag.id}`))} className={button}>
                        {t('common.cancel')}
                      </button>
                    </div>
                    {fieldError?.key === tag.id && (
                      <p id="error-manager-rename" role="alert" data-testid="error-manager-rename" className="text-xs text-cancelada">
                        {fieldError.text}
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 break-words text-sm font-medium" data-testid={`manager-name-${tag.id}`}>
                      {tag.name}
                    </span>
                    <span className="whitespace-nowrap text-xs tabular-nums text-muted" data-testid={`manager-usage-${tag.id}`}>
                      {usage(tag.customers)}
                    </span>
                    <button
                      type="button"
                      onClick={() => (setEditing({ id: tag.id, name: tag.name }), setConfirming(null), setFieldError(null))}
                      aria-label={t('customers.tagManager.renameFor', { name: tag.name })}
                      data-focus={`rename-${tag.id}`}
                      data-testid={`manager-rename-${tag.id}`}
                      className={button}
                    >
                      {t('customers.tagManager.rename')}
                    </button>
                    <button
                      type="button"
                      onClick={() => (setConfirming(tag.id), setEditing(null), setError(null), goTo(`confirm-${tag.id}`))}
                      aria-label={t('customers.tagManager.deleteFor', { name: tag.name })}
                      data-focus={`delete-${tag.id}`}
                      data-testid={`manager-delete-${tag.id}`}
                      className={`${button} text-cancelada`}
                    >
                      {t('customers.tagManager.delete')}
                    </button>
                  </div>
                )}
                {confirming === tag.id && (
                  <div role="group" aria-labelledby={`confirm-text-${tag.id}`} data-testid={`manager-confirm-${tag.id}`} className="space-y-2 rounded-control bg-cancelada/10 p-3 text-sm">
                    <p role="status" id={`confirm-text-${tag.id}`}>
                      {tag.customers === 0
                        ? t('customers.tagManager.confirm.none', { name: tag.name })
                        : t('customers.tagManager.confirm', { name: tag.name, count: tag.customers })}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => (setConfirming(null), goTo(`delete-${tag.id}`))} data-focus={`confirm-${tag.id}`} className={button}>
                        {t('common.cancel')}
                      </button>
                      <button type="button" aria-disabled={busy} onClick={() => void remove(tag.id)} data-testid={`manager-confirm-yes-${tag.id}`} className="touch-target rounded-control bg-cancelada px-3 text-sm font-medium text-on-status aria-disabled:opacity-60">
                        {t('customers.tagManager.confirmYes')}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
