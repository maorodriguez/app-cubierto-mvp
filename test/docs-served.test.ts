import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const server = resolve('.output/server/index.mjs')
const built = existsSync(server) && existsSync('.output/public/docs/index.html')

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => done(port))
    })
  })

test('the built server serves the documentation site at /docs', { skip: built ? false : 'no built docs: DOCS_BASE=/docs pnpm build in docs-site/, then pnpm build' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-served-'))
  const port = await freePort()
  // Only these variables: no mail settings, no .env (the folder is empty), a throwaway database.
  const child = spawn(process.execPath, [server], {
    cwd: dir,
    env: { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), DATABASE_PATH: join(dir, 'app.db'), SESSION_SECRET: 'x'.repeat(40), TRUST_PROXY: '0', PLATFORM_ADMIN_EMAIL: 'admin@example.com', PLATFORM_ADMIN_PASSWORD: 'made-up-password' },
    stdio: 'ignore',
  })
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill()
      await new Promise((done) => child.once('exit', done))
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' })
  for (let i = 0; i < 100 && !(await get('/healthz').then((r) => r.ok, () => false)); i++) await sleep(100)

  for (const [path, file] of [['/docs', 'index.html'], ['/docs/', 'index.html'], ['/docs/uso/reservas/', 'uso/reservas/index.html'], ['/docs/uso/reservas', 'uso/reservas/index.html'], ['/docs/pagefind/pagefind.js', 'pagefind/pagefind.js']]) {
    const res = await get(path)
    assert.equal(res.status, 200, path)
    assert.equal(await res.text(), readFileSync(join('.output/public/docs', file), 'utf8'), path)
    assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'none'", path)
  }
  // Built with the /docs base: a page asks for its styles there, and they are served.
  const css = /href="(\/docs\/_astro\/[^"]+\.css)"/.exec(await (await get('/docs/')).text())?.[1]
  assert.ok(css, 'a stylesheet under /docs/_astro/')
  // nosniff is on: a browser runs a script or applies a stylesheet only when its type says so.
  for (const [path, type] of [[css, /^text\/css/], ['/docs/pagefind/pagefind.js', /javascript/]] as const) {
    const res = await get(path)
    assert.equal(res.status, 200, path)
    assert.match(res.headers.get('content-type') ?? '', type, path)
  }
  // Typed in capitals, the address still arrives.
  assert.equal((await get('/DOCS/')).headers.get('location'), '/docs/')
  // A wrong address gets the app's not-found page, not Nitro's JSON error.
  // Redirects are followed: the app's router drops a trailing slash before it answers.
  for (const path of ['/docs/uso', '/docs/no-such-page', '/docs/no-such-page/']) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`)
    assert.equal(res.status, 404, path)
    assert.match(res.headers.get('content-type') ?? '', /^text\/html/, path)
  }
})
