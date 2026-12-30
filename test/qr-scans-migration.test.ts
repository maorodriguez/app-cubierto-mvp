import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const FILE = '028_qr_scans.sql'

test('028 only adds an empty scan counter to a database of every earlier file', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) if (f < FILE) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'a@example.com', 'x')")
  const tables = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name <> 'qr_scans' ORDER BY name").all()
  const before = [tables(), db.prepare('SELECT * FROM users').all()]
  db.exec(readFileSync(`migrations/${FILE}`, 'utf8'))
  assert.deepEqual([tables(), db.prepare('SELECT * FROM users').all()], before)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM qr_scans').get()!.n, 0)
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('qr_scans')").all().map((c) => c.name), ['date', 'hour', 'count'])

  const insert = db.prepare('INSERT INTO qr_scans (date, hour, count) VALUES (?, ?, ?)')
  insert.run('2026-10-20', 0, 1)
  insert.run('2026-10-20', 23, 1)
  for (const row of [['2026-10-20', 0, 1], ['20-10-2026', 1, 1], ['2026-10-20', 24, 1], ['2026-10-20', -1, 1], ['2026-10-20', 1, 0]] as const) assert.throws(() => insert.run(...row), /constraint/, row.join())
})
