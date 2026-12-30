import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bootPlatform } from '../src/server/boot.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import { createTenant } from '../src/server/tenants.ts'

// Runs the real login handlers (src/server/api.ts, platform-api.ts) and reads the Set-Cookie they produce.
// The server sources use extensionless imports that only the bundler resolves; this hook lets node load them.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && !/\.[a-z]+$/.test(spec) && ctx.parentURL) {
      const u = new URL(`${spec}.ts`, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
    return next(spec, ctx)
  },
})
const api = await import('../src/server/api.ts')
const platformApi = await import('../src/server/platform-api.ts')

const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
after(() => rmSync(dir, { recursive: true, force: true }))

// platformDb() is a process-wide singleton: seed it with a super-admin and a restaurant user.
const platform = openPlatform(':memory:')
const g = globalThis as unknown as { __platform?: unknown }
g.__platform = platform
const ADMIN = { email: 'root@x.co', password: 'larga-clave' }
bootPlatform(platform, { NODE_ENV: 'test', DATABASE_PATH: join(dir, 'none.db'), PLATFORM_ADMIN_EMAIL: ADMIN.email, PLATFORM_ADMIN_PASSWORD: ADMIN.password } as unknown as NodeJS.ProcessEnv)
assert.ok(createTenant(platform, { name: 'Alfa', adminEmail: 'admin@alfa.co', adminPassword: 'secreto123' }, { tenantsDir: join(dir, 'tenants'), defaultTimezone: 'America/Bogota' }).ok)

// Calls a server function the way the server runtime does and returns its session Set-Cookie header.
async function sessionCookie(nodeEnv: string | undefined, call: () => Promise<unknown>): Promise<string> {
  const start = (globalThis as Record<symbol, { run: <T>(s: unknown, f: () => T) => T }>)[Symbol.for('tanstack-start:start-storage-context')]
  const events = (globalThis as Record<symbol, { run: <T>(s: unknown, f: () => T) => T }>)[Symbol.for('tanstack-start:event-storage')]
  const event: { request: Request; responseState?: { headers: Headers } } = { request: new Request('http://localhost/') }
  const prev = { ...process.env }
  try {
    if (nodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = nodeEnv
    process.env.SESSION_SECRET = 'x'.repeat(40)
    await start.run({}, () => events.run(event, call))
  } finally {
    process.env = prev
  }
  const cookie = event.responseState?.headers.getSetCookie().find((c) => /^(session|platform_session)=/.test(c))
  assert.ok(cookie, 'the handler sets a session cookie')
  return cookie
}

// Outside the bundler's compiler plugin the server function runs the handler body directly; its return value is dropped,
// so success is judged by the cookie the body sets (a failed login sets none).
const handlers = {
  'restaurant login': () => api.login({ data: { email: 'admin@alfa.co', password: 'secreto123' } }),
  'platform login': () => platformApi.platformLogin({ data: ADMIN }),
}

for (const [name, call] of Object.entries(handlers)) {
  test(`${name}: the session cookie is Secure and HttpOnly in production and when NODE_ENV is unset`, async () => {
    for (const env of ['production', undefined]) {
      const c = await sessionCookie(env, call)
      assert.match(c, /;\s*Secure/i)
      assert.match(c, /;\s*HttpOnly/i)
    }
  })

  test(`${name}: the session cookie works over plain http in development and test`, async () => {
    for (const env of ['development', 'test']) assert.doesNotMatch(await sessionCookie(env, call), /;\s*Secure/i)
  })
}
