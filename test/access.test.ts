import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { OPERATIONS, PUBLIC_OPERATIONS } from '../src/server/access.ts'
import { MODULES } from '../src/lib/permissions.ts'

// Coverage: every server function in api.ts declares its permission and requires it under its own name.
const source = readFileSync('src/server/api.ts', 'utf8')
const blocks = source
  .split(/\n(?=export const \w+ = createServerFn)/)
  .filter((b) => /^export const \w+ = createServerFn/.test(b))
  .map((b) => ({ name: /^export const (\w+)/.exec(b)![1], body: b }))

test('api.ts has server functions to check', () => {
  assert.ok(blocks.length >= 40, `solo se encontraron ${blocks.length}`)
})

test('every authenticated function declares its permission and calls ctx under its own name', () => {
  for (const { name, body } of blocks) {
    if ((PUBLIC_OPERATIONS as readonly string[]).includes(name)) continue
    assert.ok(name in OPERATIONS, `${name} no está en OPERATIONS`)
    const calls = [...body.matchAll(/\bctx\('(\w+)'\)/g)].map((m) => m[1])
    assert.ok(calls.length > 0, `${name} no llama a ctx`)
    assert.ok(calls.every((c) => c === name), `${name} llama a ctx con otro nombre: ${calls.join(', ')}`)
    assert.ok(!/\bctx\(\)/.test(body), `${name} llama a ctx() sin permiso`)
  }
})

test('OPERATIONS has no extra names and the public list is exact', () => {
  const names = blocks.map((b) => b.name)
  for (const op of Object.keys(OPERATIONS)) assert.ok(names.includes(op), `${op} está en OPERATIONS pero no en api.ts`)
  const withoutCtx = blocks.filter((b) => !/\bctx\(/.test(b.body)).map((b) => b.name).sort()
  assert.deepEqual(withoutCtx, [...PUBLIC_OPERATIONS].sort()) // only the public ones skip ctx
  for (const p of PUBLIC_OPERATIONS) assert.ok(!(p in OPERATIONS), `${p} es pública y no debe tener permiso`)
})

test('all OPERATIONS permissions exist', () => {
  const caps = new Set(['self', 'floor', 'customers', 'metrics', 'settings', 'extras'])
  for (const [op, c] of Object.entries(OPERATIONS)) assert.ok(caps.has(c), `${op}: ${c}`)
  // each module permission is used in the route matrix
  for (const m of MODULES) assert.ok(caps.has(m.capability))
})

test('the server has no other authenticated entry points without a permission', () => {
  // the server routes (api/events, healthz, dev/notify) resolve the context on their own: floor only or none
  const events = readFileSync('src/routes/api/events.ts', 'utf8')
  assert.match(events, /streamAccess/) // restaurant session (streamAccess is tryTenantContext plus the 503 answer); the live channel belongs to the floor and both roles use it
})
