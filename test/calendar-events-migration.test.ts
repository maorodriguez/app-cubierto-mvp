import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'

const FILE = '023_calendar_events.sql'

test('023 only adds the events table: old rows stay, and the checks and indexes reject bad rows', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').filter((f) => f < FILE).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@x.co', 'x')")
  db.exec("INSERT INTO customers (name, phone, search, created_at) VALUES ('Ana', '3001111111', 'ana', 1)")
  const before = db.prepare('SELECT * FROM customers').all()
  db.exec(readFileSync(`migrations/${FILE}`, 'utf8'))
  assert.deepEqual(db.prepare('SELECT * FROM customers').all(), before)

  const add = (patch: Record<string, string | number | null> = {}) => {
    const row = { name: 'Cena', name_key: 'cena', date: '2026-10-25', start: '19:00', end: '21:00', created_at: 1, created_by: 1, ...patch }
    db.prepare(`INSERT INTO calendar_events (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row))
  }
  add({ capacity: 5000, price: 'p'.repeat(60), description: 'd'.repeat(1000), request_key: 'k' })
  const rejected: Record<string, string | number>[] = [
    { name: '' },
    { name: 'n'.repeat(101) },
    { date: '25/10/2026' },
    { start: '7pm' },
    { start: '21:00' },
    { capacity: 0 },
    { capacity: 5001 },
    { capacity: 2.5 },
    { price: 'p'.repeat(61) },
    { description: 'd'.repeat(1001) },
    { active: 2 },
    { created_by: 99 },
  ]
  for (const bad of rejected) assert.throws(() => add({ name_key: 'other', ...bad }), /constraint/i, JSON.stringify(bad))
  assert.throws(() => add(), /UNIQUE/) // same date, name_key and start
  assert.throws(() => add({ name_key: 'other', request_key: 'k' }), /UNIQUE/)
  add({ name_key: 'other' }) // several rows without a request key
  add({ name_key: 'third' })
})
