import { EventEmitter } from 'node:events'
import type { DatabaseSync } from 'node:sqlite'
import type { Params } from '../i18n/core.ts'
import { accountRefusal, isOtherAccountCookie, tryTenantContext, unavailableResponse, type TenantContext } from './context.ts'
import type { Block, Occupation } from '../lib/floor-plan.ts'
import type { Reservation } from '../lib/reservations.ts'
import type { NotificationType } from '../lib/stored-values.ts'

export type { NotificationType }

// `title` and `body` are the Spanish text stored with the row; `message` (key + parameters) lets each viewer read it in their language.
export type NotificationKey = 'notification.created' | 'notification.updated' | 'notification.cancelled'
export type NotificationMessage = { key: NotificationKey; params?: Params }

export type Notification = {
  id: number
  type: NotificationType
  title: string
  body: string
  actor: string
  createdAt: number
  message: NotificationMessage | null
}

export type AppEvent =
  | { type: 'table.changed'; tableId: string; occupation: Occupation | null }
  | { type: 'table.block'; tableId: string; block: Block | null; blocks: Block[] }
  | { type: 'booking.changed'; booking: Reservation }
  | { type: 'booking.removed'; id: number; date: string | null }
  | { type: 'notification.created'; notification: Notification }
  | { type: 'notification.deleted'; id: number }
  | { type: 'notification.cleared' }

// One in-memory channel per restaurant (by its database): events never cross from one restaurant to another.
// Valid because the app runs as a single instance (SQLite). The registry survives dev HMR.
const g = globalThis as unknown as { __buses?: WeakMap<DatabaseSync, EventEmitter> }
const buses = (g.__buses ??= new WeakMap())

// A live stream stays valid only while its session still resolves to the database it was opened on: after a delete the context is null,
// and after delete + restore the restaurant has a new connection (the old bus would be silent). The client's EventSource reconnects and re-authenticates.
export const streamStillValid = (openedOn: DatabaseSync, current: { db: DatabaseSync } | null): boolean => current !== null && current.db === openedOn

// 409 for a channel of another account's screen (`stated`), 401 without a session, 503 when the restaurant's database cannot be opened
// (any other error is not ours and propagates).
export function streamAccess(platform: DatabaseSync, cookie: string | undefined, stated?: string | null): TenantContext | Response {
  if (isOtherAccountCookie(cookie, stated)) return accountRefusal()
  try {
    return tryTenantContext(platform, cookie) ?? new Response('No autenticado', { status: 401 })
  } catch (err) {
    const unavailable = unavailableResponse(err)
    if (unavailable) return unavailable
    throw err
  }
}

export const busFor = (db: DatabaseSync): EventEmitter => {
  let bus = buses.get(db)
  if (!bus) buses.set(db, (bus = new EventEmitter().setMaxListeners(0)))
  return bus
}

export const publish = (db: DatabaseSync, e: AppEvent) => busFor(db).emit('event', e)
