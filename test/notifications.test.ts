import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { clear, list, markSeen, notify, remove, unseenCount } from '../src/server/notifications.ts'
import { NotificationType } from '../src/lib/stored-values.ts'

// db.ts uses Vite's import.meta.glob; here the same migrations are applied by reading them from disk.
function freshDb() {
  const db = new DatabaseSync(':memory:')
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x'), (2, 'b@x.co', 'x')")
  return db
}

const sample = { type: NotificationType.created, title: 'Nueva reserva', body: 'Reserva de Pétest', actor: 'Cliente' } as const

function captureEvents(db: DatabaseSync) {
  const events: AppEvent[] = []
  const on = (e: AppEvent) => events.push(e)
  busFor(db).on('event', on)
  return { events, stop: () => busFor(db).off('event', on) }
}

test('notify stores and returns the notification with a date', () => {
  const db = freshDb()
  const n = notify(db, sample, 1000)
  assert.equal(n.createdAt, 1000)
  assert.deepEqual(list(db), [n])
})

test('the feed goes from newest to oldest', () => {
  const db = freshDb()
  notify(db, { ...sample, title: 'a' }, 1000)
  notify(db, { ...sample, title: 'b' }, 3000)
  notify(db, { ...sample, title: 'c' }, 2000)
  assert.deepEqual(list(db).map((n) => n.title), ['b', 'c', 'a'])
})

test('the feed is limited to 200', () => {
  const db = freshDb()
  for (let i = 0; i < 205; i++) notify(db, sample, i)
  assert.equal(list(db).length, 200)
})

test('rejects an unknown type', () => {
  const db = freshDb()
  assert.throws(() => notify(db, { ...sample, type: 'otra' as never }))
})

test('remove deletes one and clear deletes all', () => {
  const db = freshDb()
  const a = notify(db, sample, 1)
  notify(db, sample, 2)
  remove(db, a.id)
  assert.equal(list(db).length, 1)
  clear(db)
  assert.equal(list(db).length, 0)
})

test('the unseen counter is per user and markSeen resets it to zero', () => {
  const db = freshDb()
  notify(db, sample, 1000)
  notify(db, sample, 2000)
  notify(db, sample, 3000)
  assert.equal(unseenCount(db, 1), 3)
  markSeen(db, 1, 3000)
  assert.equal(unseenCount(db, 1), 0)
  assert.equal(unseenCount(db, 2), 3)
  notify(db, sample, 4000)
  assert.equal(unseenCount(db, 1), 1)
})

test('notify, remove and clear publish their event on the bus', () => {
  const db = freshDb()
  const cap = captureEvents(db)
  try {
    const n = notify(db, sample, 1)
    remove(db, n.id)
    clear(db)
  } finally {
    cap.stop()
  }
  assert.deepEqual(
    cap.events.map((e) => e.type),
    ['notification.created', 'notification.deleted', 'notification.cleared'],
  )
})
