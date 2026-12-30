import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getUnseenCount,
  listNotifications,
  markNotificationsSeen,
  type Notification,
} from '../server/api'
import { matches } from '../lib/text'
import { relativeTime } from '../lib/relative-time'
import { IconBell, IconClose, IconSearch, IconTrash } from './icons'
import { useLive, useLiveEvents } from './live'
import { useNotificationActions } from './use-notification-actions'
import { NotificationType } from '../lib/stored-values'
import { useT } from '../i18n/react'
import { notificationText } from '../i18n/notification'

// Feed state: list, unseen counter and open panel. Everything else arrives via SSE.
export function useNotifications() {
  const { connected } = useLive()
  const [items, setItems] = useState<Notification[]>([])
  const [unseen, setUnseen] = useState(0)
  const [open, setOpen] = useState(false)
  const openRef = useRef(open)
  openRef.current = open

  const refresh = useCallback(async () => {
    const [list, count] = await Promise.all([listNotifications(), getUnseenCount()])
    setItems(list)
    setUnseen(openRef.current ? 0 : count)
  }, [])

  // Initial load and, after a channel drop, resyncs whatever may have been lost.
  useEffect(() => {
    if (connected) void refresh()
  }, [connected, refresh])

  useLiveEvents((e) => {
    if (e.type === 'notification.created') {
      setItems((prev) => (prev.some((n) => n.id === e.notification.id) ? prev : [e.notification, ...prev]))
    } else if (e.type === 'notification.deleted') {
      setItems((prev) => prev.filter((n) => n.id !== e.id))
    } else if (e.type === 'notification.cleared') {
      setItems([])
    } else return
    // Until its next check the stream may outlive the cookie it was opened with: the server refuses these then.
    if (openRef.current) void markNotificationsSeen()
    else void getUnseenCount().then(setUnseen)
  })

  const openPanel = () => {
    setOpen(true)
    setUnseen(0)
    void markNotificationsSeen()
  }

  return { items, unseen, open, openPanel, closePanel: () => setOpen(false) }
}

export function NotificationBell({ unseen, onOpen }: { unseen: number; onOpen: () => void }) {
  const { t } = useT()
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={unseen > 0 ? t('notifications.bell.unseen', { count: unseen }) : t('notifications.title')}
      className="touch-target relative grid place-items-center rounded-control text-ink hover:bg-ink/5"
    >
      <IconBell />
      {unseen > 0 && (
        <span
          data-testid="unseen-count"
          className="absolute right-1 top-1 grid min-w-5 place-items-center rounded-full bg-cancelada px-1 text-xs font-medium leading-[18px] text-on-status tabular-nums"
        >
          {unseen > 99 ? '99+' : unseen}
        </span>
      )}
    </button>
  )
}

const avatarInitials = (actor: string) =>
  actor
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

export function NotificationPanel({ items, open, onClose }: { items: Notification[]; open: boolean; onClose: () => void }) {
  const { t, tr, locale } = useT()
  const [query, setQuery] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const { error, remove, clearAll } = useNotificationActions()
  const closeRef = useRef<HTMLButtonElement>(null)

  // Relative times ("Hace 5 min") refresh while the panel is open.
  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const shown = items.map((n) => ({ n, text: notificationText(locale, n) }))
  const visible = query.trim() ? shown.filter(({ text }) => matches(`${text.title} ${text.body}`, query)) : shown

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-40 bg-scrim transition-opacity ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t('notifications.title')}
        inert={!open}
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col bg-surface transition-transform duration-200 ${open ? 'translate-x-0 shadow-overlay' : 'translate-x-full'}`}
      >
        <header className="flex items-center gap-2 p-3">
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t('common.close')} className="touch-target grid place-items-center rounded-control hover:bg-ink/5">
            <IconClose />
          </button>
          <h2 className="flex-1 text-base font-semibold">{t('notifications.title')}</h2>
          <button
            type="button"
            onClick={() => void clearAll()}
            disabled={items.length === 0}
            className="touch-target rounded-control px-3 text-sm text-muted hover:bg-ink/5 hover:text-ink disabled:opacity-40"
          >
            {t('notifications.clearAll')}
          </button>
        </header>
        <div className="px-3 pb-2">
          <label className="flex items-center gap-2 rounded-control bg-background px-3 text-muted focus-within:outline-2 focus-within:outline-primary">
            <IconSearch width={18} height={18} />
            <input name="notification-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('notifications.search')}
              aria-label={t('notifications.searchLabel')}
              className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="px-3 pb-2 text-sm text-cancelada">
            {error}
          </p>
        )}
        <ul className="flex-1 overflow-y-auto px-3 pb-6" data-testid="notification-list">
          {visible.map(({ n, text }) => (
            <li key={n.id} data-testid="notification-item" className="flex items-start gap-3 rounded-card p-3 hover:bg-background">
              <span
                className={`grid size-10 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                  n.type === NotificationType.cancelled ? 'bg-cancelada/10 text-cancelada' : 'bg-ink/5 text-ink'
                }`}
              >
                {avatarInitials(n.actor)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{text.title}</p>
                <p className="text-sm text-muted">{text.body}</p>
                <p className="mt-1 flex gap-3 text-xs text-muted">
                  <span>{tr(relativeTime(n.createdAt, now))}</span>
                  <span>{n.actor}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => void remove(n.id)}
                aria-label={t('notifications.delete', { title: text.title })}
                className="touch-target grid place-items-center rounded-control text-muted hover:bg-ink/5 hover:text-ink"
              >
                <IconTrash width={18} height={18} />
              </button>
            </li>
          ))}
          {visible.length === 0 && (
            <li className="px-3 py-16 text-center text-sm text-muted">
              {items.length === 0 ? t('notifications.empty') : t('notifications.noResults')}
            </li>
          )}
        </ul>
      </aside>
    </>
  )
}
