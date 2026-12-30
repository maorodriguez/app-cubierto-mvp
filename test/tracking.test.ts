import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { all, i18n, render, text } from './load-component.ts'
import { tr } from '../src/i18n/core.ts'
import { blockTable, unblockTable } from '../src/server/blocks.ts'
import { saveRules, saveSchedule } from '../src/server/availability.ts'
import { TRACKING_LIMIT, listBlockTracking, listConfigLog } from '../src/server/tracking.ts'

test('empty lists', () => {
  const db = freshDb()
  assert.deepEqual(listConfigLog(db), [])
  assert.deepEqual(listBlockTracking(db), [])
})

test('configuration changes: from newest to oldest, with the user\'s email', () => {
  const db = freshDb()
  saveRules(db, { rotationMinutes: 90, anticipationMinutes: 0, maxAdvanceDays: null }, 1, 1000)
  const days = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, mode: weekday === 1 ? 'open' : 'none', start: '12:00', end: '22:00' }))
  saveSchedule(db, { kind: 'atencion', days }, 2, 2000)
  saveRules(db, { rotationMinutes: 60, anticipationMinutes: 0, maxAdvanceDays: null }, 1, 3000)
  const list = listConfigLog(db)
  assert.deepEqual(list.map((c) => [c.kind, c.at, c.user]), [['regla', 3000, 'a@x.co'], ['horario', 2000, 'b@x.co'], ['regla', 1000, 'a@x.co']])
  assert.equal(list[0].action, 'Rotación: 90 → 60 min')
})

test('an entry saved in minutes stays as it was, next to a new one in hours', () => {
  const db = freshDb()
  const old = { rule: { key: 'rule.anticipation' }, before: '0', after: '60', unit: { key: 'rule.unit.minutes' } }
  db.prepare("INSERT INTO config_log (kind, action, key, params, user_id, created_at) VALUES ('regla', 'Anticipación mínima: 0 → 60 min', 'log.rule.change', ?, 1, 1)").run(JSON.stringify(old))
  const stored = () => ({ ...db.prepare('SELECT * FROM config_log ORDER BY id LIMIT 1').get() })
  const before = stored()
  db.prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('anticipation_minutes', 60, 1, 1)").run()
  saveRules(db, { rotationMinutes: 120, anticipationMinutes: 90, maxAdvanceDays: null }, 1, 2)
  assert.deepEqual(stored(), before)
  const [added, kept] = listConfigLog(db)
  assert.deepEqual([tr('es', added.message!), tr('en', added.message!)], ['Anticipación mínima: 1 → 1,5 horas', 'Minimum notice: 1 → 1.5 hours'])
  assert.equal(added.action, 'Anticipación mínima: 1 → 1,5 horas')
  assert.deepEqual([tr('es', kept.message!), tr('en', kept.message!)], ['Anticipación mínima: 0 → 60 min', 'Minimum notice: 0 → 60 min'])
})

test('the screen: a new entry in hours with each language\'s decimal mark, older ones as before', async () => {
  const db = freshDb()
  const old = { rule: { key: 'rule.anticipation' }, before: '0', after: '90', unit: { key: 'rule.unit.minutes' } }
  db.exec("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('regla', 'cambio viejo', 1, 1)")
  db.prepare("INSERT INTO config_log (kind, action, key, params, user_id, created_at) VALUES ('regla', 'Anticipación mínima: 0 → 90 min', 'log.rule.change', ?, 1, 2)").run(JSON.stringify(old))
  db.prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('anticipation_minutes', 90, 1, 1)").run()
  saveRules(db, { rotationMinutes: 120, anticipationMinutes: 60, maxAdvanceDays: null }, 1, 3)
  const shown = async (locale: 'es' | 'en') => {
    const screen = await render('src/components/config/tracking-view.tsx', 'TrackingView', { timezone: 'America/Bogota', changes: listConfigLog(db), blocks: [] }, { useT: i18n(locale) })
    return all(screen, (e) => String(e.props['data-testid']).startsWith('change-')).map((row) => text(all(row, (e) => e.type === 'td')[2]))
  }
  assert.deepEqual(await shown('es'), ['Anticipación mínima: 1,5 → 1 hora', 'Anticipación mínima: 0 → 90 min', 'cambio viejo'])
  assert.deepEqual(await shown('en'), ['Minimum notice: 1.5 → 1 hour', 'Minimum notice: 0 → 90 min', 'cambio viejo'])
})

test('limit of 200 entries: the most recent are shown', () => {
  const db = freshDb()
  for (let i = 1; i <= TRACKING_LIMIT + 5; i++) db.prepare("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('regla', ?, 1, ?)").run(`cambio ${i}`, i)
  const list = listConfigLog(db)
  assert.equal(list.length, TRACKING_LIMIT)
  assert.equal(list[0].action, `cambio ${TRACKING_LIMIT + 5}`)
  assert.equal(list.at(-1)?.action, 'cambio 6')
})

test('blocks: closed and active, with who and when, from newest to oldest', () => {
  const db = freshDb()
  blockTable(db, { tableId: '5S', reason: 'Pata rota', userId: 1 }, 1000)
  unblockTable(db, { tableId: '5S', userId: 2 }, 2000)
  blockTable(db, { tableId: '6S', userId: 2 }, 3000)
  const [active, closed] = listBlockTracking(db)
  assert.deepEqual(active, { id: active.id, tableId: '6S', reason: null, blockedAt: 3000, blockedBy: 'b@x.co', startsAt: null, endsAt: null, unblockedAt: null, unblockedBy: null, active: true, state: 'active' })
  assert.deepEqual(closed, {
    id: closed.id,
    tableId: '5S',
    reason: 'Pata rota',
    blockedAt: 1000,
    blockedBy: 'a@x.co',
    startsAt: null,
    endsAt: null,
    unblockedAt: 2000,
    unblockedBy: 'b@x.co',
    active: false,
    state: 'closed',
  })
})

test('blocks: the same limit of 200', () => {
  const db = freshDb()
  for (let i = 1; i <= TRACKING_LIMIT + 3; i++) {
    db.prepare("INSERT INTO table_blocks (table_id, reason, blocked_at, blocked_by, unblocked_at, unblocked_by) VALUES ('5S', ?, ?, 1, ?, 1)").run(`m${i}`, i, i + 1)
  }
  const list = listBlockTracking(db)
  assert.equal(list.length, TRACKING_LIMIT)
  assert.equal(list[0].reason, `m${TRACKING_LIMIT + 3}`)
})
