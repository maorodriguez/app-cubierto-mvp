import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODULES, can, capabilityOf, visibleModules, type Capability } from '../src/lib/permissions.ts'

const ALL: Capability[] = ['self', 'floor', 'customers', 'metrics', 'settings', 'extras']

test('matrix: the administrator can do everything and the host only the floor', () => {
  for (const c of ALL) assert.equal(can('admin', c), true, `admin ${c}`)
  assert.equal(can('host', 'floor'), true)
  assert.equal(can('host', 'self'), true) // everyone manages their own account
  for (const c of ALL.filter((x) => x !== 'floor' && x !== 'self')) assert.equal(can('host', c), false, `host ${c}`)
})

test('each module requires its permission', () => {
  assert.deepEqual(Object.fromEntries(MODULES.map((m) => [m.to, m.capability])), {
    '/reservations': 'floor',
    '/customers': 'customers',
    '/events': 'extras',
    '/metrics': 'metrics',
    '/surveys': 'extras',
    '/settings': 'settings',
    '/updates': 'extras',
  })
})

test('capabilityOf: with and without subroute and with parameters', () => {
  assert.equal(capabilityOf('/reservations'), 'floor')
  assert.equal(capabilityOf('/customers'), 'customers')
  assert.equal(capabilityOf('/customers/detail'), 'customers')
  assert.equal(capabilityOf('/customers?view=bookings'), 'customers')
  assert.equal(capabilityOf('/settings?tab=tracking'), 'settings')
  assert.equal(capabilityOf('/metrics#grafico'), 'metrics')
  for (const p of ['/events', '/surveys', '/updates']) assert.equal(capabilityOf(p), 'extras')
})

test('capabilityOf: a route that is not a module is not restricted and similar prefixes do not match', () => {
  for (const p of ['/', '/login', '/healthz', '/platform', '/reservations-extra', '/customersx', '/api/events']) assert.equal(capabilityOf(p), null, p)
})

test('visible modules: the host only Reservas and the administrator all seven', () => {
  assert.deepEqual(visibleModules('host'), ['/reservations'])
  assert.deepEqual(visibleModules('admin'), ['/reservations', '/customers', '/events', '/metrics', '/surveys', '/settings', '/updates'])
})
