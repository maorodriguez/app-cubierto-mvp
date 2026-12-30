import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_TIMEZONE, isProductionLike, sessionSecrets, timezone, trustProxy } from '../src/server/env.ts'
import type { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPlatform } from '../src/server/platform-db.ts'
import { createPlatformToken, createSessionToken, readSessionToken, sessionCookieOptions } from '../src/server/session.ts'

const env = (over: Record<string, string | undefined>) => over as unknown as NodeJS.ProcessEnv

test('timezone uses America/Bogota by default', () => {
  assert.equal(timezone({}), DEFAULT_TIMEZONE)
  assert.equal(timezone({ TIMEZONE: '  ' }), DEFAULT_TIMEZONE)
})

test('timezone accepts a valid IANA zone', () => {
  assert.equal(timezone({ TIMEZONE: 'America/Mexico_City' }), 'America/Mexico_City')
})

test('timezone rejects an invalid zone with a clear message', () => {
  assert.throws(() => timezone({ TIMEZONE: 'Marte/Olimpo' }), /Invalid TIMEZONE/)
})

test('production-like means anything but an explicit development or test NODE_ENV', () => {
  for (const NODE_ENV of ['production', 'staging', '']) assert.equal(isProductionLike(env({ NODE_ENV })), true)
  assert.equal(isProductionLike(env({})), true)
  for (const NODE_ENV of ['development', 'test']) assert.equal(isProductionLike(env({ NODE_ENV })), false)
})

test('sessionSecrets refuses to boot without SESSION_SECRET when production-like', () => {
  for (const e of [{ NODE_ENV: 'production' }, {} as Record<string, string>, { NODE_ENV: 'production', SESSION_SECRET: '' }]) {
    assert.throws(() => sessionSecrets(env(e)), /SESSION_SECRET is required/)
  }
  assert.throws(() => sessionSecrets(env({ NODE_ENV: 'production', SESSION_SECRET: 'short' })), /at least 32/)
  assert.deepEqual(sessionSecrets(env({ NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(32) })), ['a'.repeat(32)])
})

test('sessionSecrets keeps the dev default only in explicit development or test', () => {
  for (const NODE_ENV of ['development', 'test']) assert.equal(sessionSecrets(env({ NODE_ENV })).length, 1)
})

test('session cookies are Secure when production-like and plain http in development and test', () => {
  for (const e of [{ NODE_ENV: 'production' }, {} as Record<string, string>]) assert.equal(sessionCookieOptions(env(e)).secure, true)
  for (const NODE_ENV of ['development', 'test']) assert.equal(sessionCookieOptions(env({ NODE_ENV })).secure, false)
  assert.deepEqual({ ...sessionCookieOptions(env({ NODE_ENV: 'production' })), maxAge: 0 }, { httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 0 })
})

test('session tokens are never signed with the public dev secret when production-like', () => {
  const prev = process.env.NODE_ENV
  const prevSecret = process.env.SESSION_SECRET
  try {
    delete process.env.SESSION_SECRET
    process.env.NODE_ENV = 'production'
    assert.throws(() => createSessionToken(1, 1), /SESSION_SECRET is required/)
    assert.throws(() => createPlatformToken(1), /SESSION_SECRET is required/)
    assert.throws(() => readSessionToken('x.y'), /SESSION_SECRET is required/) // reading cannot fall back to the dev secret either
  } finally {
    process.env.NODE_ENV = prev
    if (prevSecret === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = prevSecret
  }
})

test('the startup plugin fails fast on missing secrets or admin credentials in production, and boots with them', async () => {
  const startup = (await import('../server/plugins/startup.ts')).default as unknown as () => void
  const g = globalThis as unknown as { __platform?: DatabaseSync }
  const saved = { ...process.env }
  const prevDb = g.__platform
  const platform = (g.__platform = openPlatform(':memory:'))
  const admins = () => (platform.prepare('SELECT COUNT(*) AS n FROM platform_admins').get() as { n: number }).n
  try {
    for (const k of ['SESSION_SECRET', 'PLATFORM_ADMIN_EMAIL', 'PLATFORM_ADMIN_PASSWORD']) delete process.env[k]
    process.env.NODE_ENV = 'production'
    process.env.DATABASE_PATH = join(tmpdir(), 'cubierto-startup-none', 'app.db') // does not exist: nothing is imported
    assert.throws(() => startup(), /SESSION_SECRET is required/)
    process.env.SESSION_SECRET = 'a'.repeat(32)
    for (const v of [undefined, '', 'true', '2']) {
      if (v === undefined) delete process.env.TRUST_PROXY
      else process.env.TRUST_PROXY = v
      assert.throws(() => startup(), /TRUST_PROXY must be 0 or 1/)
    }
    process.env.TRUST_PROXY = '0'
    assert.throws(() => startup(), /PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD/)
    assert.equal(admins(), 0) // no default admin
    process.env.PLATFORM_ADMIN_EMAIL = 'root@x.co'
    process.env.PLATFORM_ADMIN_PASSWORD = 'larga-clave'
    const warn = mock.method(console, 'warn', () => {})
    startup()
    assert.equal(admins(), 1)
    assert.equal(warn.mock.calls.filter((c) => String(c.arguments[0]).startsWith('[auth] TRUST_PROXY')).length, 0) // the refusal above replaced the startup warning
    process.env.TRUST_PROXY = '1'
    startup() // 0 and 1 both boot
  } finally {
    mock.restoreAll()
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    g.__platform = prevDb
  }
})

test('sessionSecrets rejects the public dev secret when production-like, alone or in a rotation list', () => {
  const dev = sessionSecrets(env({ NODE_ENV: 'test' }))[0]
  assert.throws(() => sessionSecrets(env({ NODE_ENV: 'production', SESSION_SECRET: dev })), /public development secret/)
  assert.throws(() => sessionSecrets(env({ NODE_ENV: 'production', SESSION_SECRET: `${'a'.repeat(32)},${dev}` })), /public development secret/)
  assert.deepEqual(sessionSecrets(env({ NODE_ENV: 'test', SESSION_SECRET: dev })), [dev]) // still fine in test
})

test('trustProxy: production-like refuses to start unless TRUST_PROXY is exactly 0 or 1; development and test never do', () => {
  for (const NODE_ENV of ['production', undefined, 'staging']) {
    for (const TRUST_PROXY of [undefined, '', ' ', 'true', '2', 'yes', '01']) {
      assert.throws(() => trustProxy(env({ NODE_ENV, TRUST_PROXY })), /TRUST_PROXY must be 0 or 1.*0 = no proxy.*1 = exactly one trusted reverse proxy/)
    }
    assert.equal(trustProxy(env({ NODE_ENV, TRUST_PROXY: '0' })), false)
    assert.equal(trustProxy(env({ NODE_ENV, TRUST_PROXY: '1' })), true)
  }
  for (const NODE_ENV of ['development', 'test']) assert.equal(trustProxy(env({ NODE_ENV })), false) // no .env needed
})

// Every variable the server reads is documented in .env.example, and the file no longer says the Docker image sets TRUST_PROXY.
test('.env.example documents every environment variable the server reads', () => {
  const read = new Set<string>()
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name))
      else if (/\.tsx?$/.test(e.name)) for (const m of readFileSync(join(d, e.name), 'utf8').matchAll(/\benv\.([A-Z][A-Z0-9_]{2,})\b/g)) read.add(m[1])
    }
  }
  walk('src/server')
  walk('server')
  read.add('SESSION_SECRET') // read through sessionSecrets(env)
  const listed = new Set([...readFileSync('.env.example', 'utf8').matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]))
  assert.deepEqual([...read].filter((v) => !listed.has(v)), [])
  assert.ok(read.has('TRUST_PROXY') && read.has('PLATFORM_ADMIN_PASSWORD')) // the scan itself works
  assert.ok(!/imagen Docker ya fija TRUST_PROXY|Docker image already sets TRUST_PROXY/i.test(readFileSync('.env.example', 'utf8')))
})
