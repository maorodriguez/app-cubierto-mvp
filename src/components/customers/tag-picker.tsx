import { useEffect, useRef, useState } from 'react'
import { MAX_TAGS_PER_CUSTOMER, TAG_NAME_MAX, type TagInfo } from '../../lib/tags'
import { createTag } from '../../server/api'
import { IconClose } from '../icons'
import { TagChip } from './tag-chips'
import { useT } from '../../i18n/react'
import { saveAnswer } from '../../lib/save-answer'

type Props = {
  all: TagInfo[] // every tag of the restaurant
  selected: number[] // ids the customer has
  // Applies the new set of ids; returns the error message to show, or null when it worked. The detail saves at once, the form only keeps it.
  onChange: (ids: number[]) => Promise<string | null> | string | null
  onCreated?: (tag: TagInfo) => void // a tag was created inline: the parent can refresh its list of tags
}

const field = 'h-11 min-w-0 rounded-control bg-background px-3 text-sm outline-none focus:outline-2 focus:outline-primary'

// Assign and remove a customer's tags and create a new one inline. Failed calls show a message next to the controls.
export function TagPicker({ all, selected, onChange, onCreated }: Props) {
  const { t, tr, trFields } = useT()
  const [created, setCreated] = useState<TagInfo[]>([])
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // A control that unmounts while focused (the chip's remove button) leaves focus on <body>: bring it back to the picker.
  // The reload that removes the button commits after the call returns, so a render effect also takes care of it while a change is pending.
  const pendingFocus = useRef(false)
  const keepFocus = () => {
    if (document.activeElement === document.body) box.current?.focus()
  }
  useEffect(() => {
    if (pendingFocus.current && document.activeElement === document.body) {
      box.current?.focus()
      pendingFocus.current = false
    }
  })

  const known = [...all, ...created.filter((c) => !all.some((a) => a.id === c.id))]
  const chosen = selected.map((id) => known.find((k) => k.id === id)).filter((k): k is TagInfo => !!k)
  const free = known.filter((k) => !selected.includes(k.id)).sort((a, b) => a.name.localeCompare(b.name))
  const full = chosen.length >= MAX_TAGS_PER_CUSTOMER

  async function apply(ids: number[]): Promise<boolean> {
    if (busy) return false // controls use aria-disabled, not disabled: a disabled focused control stops receiving keys
    pendingFocus.current = true
    setError(null)
    setBusy(true)
    try {
      const message = await onChange(ids)
      if (message) setError(message)
      return message === null
    } catch {
      setError(t('customers.tags.failed'))
      return false
    } finally {
      setBusy(false)
      keepFocus()
      // The commit of the reload may still be pending: keep watching for a short while.
      setTimeout(() => (pendingFocus.current = false), 500)
    }
  }

  async function add() {
    if (busy) return
    setNameError(undefined)
    setError(null)
    setBusy(true)
    try {
      const res = saveAnswer(await createTag({ data: { name } }), 'tag')
      if (!res.ok) {
        setNameError(trFields(res.fields).name ?? tr(res.error))
        return
      }
      setCreated((c) => [...c, res.tag])
      setName('')
      onCreated?.(res.tag)
      const message = await onChange([...selected, res.tag.id])
      if (message) setError(message)
    } catch {
      setError(t('customers.tags.failed'))
    } finally {
      setBusy(false)
      keepFocus()
    }
  }

  return (
    <div ref={box} tabIndex={-1} className="space-y-2 outline-none" data-testid="tag-picker">
      {chosen.length === 0 ? (
        <p className="text-sm text-muted" data-testid="tag-none">
          {t('customers.tags.none')}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2" data-testid="tag-selected">
          {chosen.map((tag) => (
            <li key={tag.id} className="flex items-center gap-1 rounded-full bg-ink/10 pl-1">
              <TagChip name={tag.name} />
              <button
                type="button"
                aria-disabled={busy}
                onClick={() => void apply(selected.filter((id) => id !== tag.id))}
                aria-label={t('customers.tags.remove', { name: tag.name })}
                data-testid={`tag-remove-${tag.id}`}
                className="touch-target grid place-items-center rounded-full hover:bg-ink/10 aria-disabled:opacity-60"
              >
                <IconClose width={14} height={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="text-xs text-muted" data-testid="tag-full">
          {t('customers.tags.limitReached', { max: MAX_TAGS_PER_CUSTOMER })}
        </p>
      ) : (
        <>
          {free.length > 0 && (
            <select name="tag-add-select"
              aria-label={t('customers.tags.add')}
              value=""
              aria-disabled={busy}
              onChange={(e) => e.target.value && void apply([...selected, Number(e.target.value)])}
              data-testid="tag-add-select"
              className={`${field} w-full`}
            >
              <option value="">{t('customers.tags.choose')}</option>
              {free.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          )}
          <div className="flex gap-2">
            <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">
              <span className="sr-only">{t('customers.tags.newLabel')}</span>
              <input name="tag-new-input"
                value={name}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? 'error-tag-name' : undefined}
                maxLength={TAG_NAME_MAX + 10}
                placeholder={t('customers.tags.newLabel')}
                onChange={(e) => (setName(e.target.value), setNameError(undefined))}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), name.trim() && void add())}
                data-testid="tag-new-input"
                className={`${field} w-full`}
              />
            </label>
            <button
              type="button"
              disabled={!name.trim()}
              aria-disabled={busy}
              onClick={() => void add()}
              data-testid="tag-create"
              className="touch-target shrink-0 rounded-control bg-primary px-3 text-sm font-medium text-on-primary disabled:opacity-60 aria-disabled:opacity-60"
            >
              {t('customers.tags.create')}
            </button>
          </div>
          {nameError && (
            <p id="error-tag-name" role="alert" data-testid="error-tag-name" className="text-xs text-cancelada">
              {nameError}
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" data-testid="tag-picker-error" className="text-sm text-cancelada">
          {error}
        </p>
      )}
    </div>
  )
}
