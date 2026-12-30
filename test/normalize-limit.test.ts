import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { ERR_INVALID_TENANT, createTenant, deleteTenant, listTenants } from '../src/server/tenants.ts'
import { esFields } from './helpers.ts'

const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  return { platform: openPlatform(':memory:'), cfg: { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' } }
}

// 80,001 characters whose combining marks come out of canonical order, which makes `normalize` quadratic.
const LONG = 'a' + '\u0301\u0323'.repeat(40_000)
const LIMIT_MS = 500

const timed = <T>(run: () => T): [T, number] => {
  const start = performance.now()
  const result = run()
  return [result, performance.now() - start]
}

const input = (over: Record<string, unknown> = {}) => ({ name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123', ...over })

test('create without identifier: an over-long name is refused for its length only, without normalizing it', () => {
  const s = setup()
  const [res, ms] = timed(() => createTenant(s.platform, input({ name: LONG }), s.cfg))
  assert.equal(res.ok, false)
  assert.deepEqual(esFields(res.ok ? {} : res.fields), { name: 'Máximo 80 caracteres' })
  assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms`)
})

test('create: an array body is refused as a whole, without normalizing the name it carries', () => {
  const s = setup()
  const [res, ms] = timed(() => createTenant(s.platform, Object.assign([], input({ name: LONG })), s.cfg))
  assert.deepEqual(res, { ok: false, error: ERR_INVALID_TENANT, fields: {} })
  assert.deepEqual(listTenants(s.platform), [])
  assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms`)
})

test('delete: an over-long confirmation name is refused without normalizing it', () => {
  const s = setup()
  const t = createTenant(s.platform, input(), s.cfg)
  assert.ok(t.ok)
  const [res, ms] = timed(() => deleteTenant(s.platform, t.tenant.id, 1, { confirmName: LONG }))
  assert.equal(res.ok, false)
  assert.deepEqual(Object.keys((res.ok ? {} : res.fields) ?? {}), ['confirmName'])
  assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms`)
})

test('delete: the longest valid name typed decomposed still matches', () => {
  const s = setup()
  const name = '\u1f82'.repeat(80) // one code point that decomposes into four
  const t = createTenant(s.platform, input({ name, slug: 'largo' }), s.cfg)
  assert.ok(t.ok)
  s.platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@x.co', 'x', 1)").run()
  assert.ok(deleteTenant(s.platform, t.tenant.id, 1, { confirmName: ` ${name.normalize('NFD')} ` }).ok)
})
