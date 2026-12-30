import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const FILE = '024_sessions.sql'

test('024 only adds an empty sessions table to a database of every earlier file', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) if (f < FILE) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@example.com', 'x'), (2, 'b@example.com', 'x')")
  const before = db.prepare('SELECT * FROM users ORDER BY id').all()
  db.exec(readFileSync(`migrations/${FILE}`, 'utf8'))
  assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(), before)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 0)
  assert.throws(() => db.exec("INSERT INTO sessions (id, user_id, opened_at, last_used_at) VALUES ('s', 99, 1, 1)"), /FOREIGN KEY/)
})
