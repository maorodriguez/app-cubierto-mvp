import type { DatabaseSync } from 'node:sqlite'
import { t, type Params } from '../i18n/core.ts'
import { publish, type Notification, type NotificationKey, type NotificationMessage, type NotificationType } from './events.ts'

export const FEED_LIMIT = 200

type Row = { id: number; type: NotificationType; title: string; body: string; actor: string; created_at: number; key: string | null; params: string | null }

const KEYS: readonly string[] = ['notification.created', 'notification.updated', 'notification.cancelled']

const toMessage = (key: string | null, params: string | null): NotificationMessage | null => {
  if (!key || !KEYS.includes(key)) return null
  try {
    return params ? { key: key as NotificationKey, params: JSON.parse(params) as Params } : { key: key as NotificationKey }
  } catch {
    return { key: key as NotificationKey }
  }
}

const toNotification = (r: Row): Notification => ({
  id: r.id,
  type: r.type,
  title: r.title,
  body: r.body,
  actor: r.actor,
  createdAt: r.created_at,
  message: toMessage(r.key, r.params),
})

export type NewNotification = Pick<Notification, 'type' | 'title' | 'body' | 'actor'> & { message?: NotificationMessage | null }

// Entry point for other modules (bookings): saves and notifies live whoever is connected.
export function notify(db: DatabaseSync, n: NewNotification, now = Date.now()): Notification {
  const message = n.message ?? null
  const res = db
    .prepare('INSERT INTO notifications (type, title, body, actor, created_at, key, params) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(n.type, n.title, n.body, n.actor, now, message?.key ?? null, message?.params ? JSON.stringify(message.params) : null)
  const notification: Notification = { type: n.type, title: n.title, body: n.body, actor: n.actor, id: Number(res.lastInsertRowid), createdAt: now, message }
  publish(db, { type: 'notification.created', notification })
  return notification
}

// A notification written from a message key: the stored title and body are its Spanish rendering.
export function notifyMessage(db: DatabaseSync, type: NotificationType, key: NotificationKey, params: Params, actor: string, now = Date.now()): Notification {
  return notify(db, { type, title: t('es', `${key}.title` as never), body: t('es', `${key}.body` as never, params), actor, message: { key, params } }, now)
}

export function list(db: DatabaseSync): Notification[] {
  const rows = db
    .prepare('SELECT id, type, title, body, actor, created_at, key, params FROM notifications ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(FEED_LIMIT) as Row[]
  return rows.map(toNotification)
}

export function remove(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM notifications WHERE id = ?').run(id)
  publish(db, { type: 'notification.deleted', id })
}

export function clear(db: DatabaseSync): void {
  db.exec('DELETE FROM notifications')
  publish(db, { type: 'notification.cleared' })
}

export function unseenCount(db: DatabaseSync, userId: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM notifications
       WHERE created_at > (SELECT notifications_seen_at FROM users WHERE id = ?)`,
    )
    .get(userId) as { n: number }
  return row.n
}

export function markSeen(db: DatabaseSync, userId: number, now = Date.now()): void {
  db.prepare('UPDATE users SET notifications_seen_at = ? WHERE id = ?').run(now, userId)
}
