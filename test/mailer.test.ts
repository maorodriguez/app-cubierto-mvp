import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createMailer, mailConfig, recentMail } from '../src/server/mailer.ts'

const env = (o: Record<string, string> = {}) => ({ NODE_ENV: 'development', ...o }) as unknown as NodeJS.ProcessEnv // dev unless a case says otherwise

test('defaults in development: console driver and a local app address', () => {
  const c = mailConfig(env())
  assert.equal(c.driver, 'console')
  assert.equal(c.appUrl, 'http://localhost:3000')
  assert.deepEqual(c.warnings, [])
})

test('production without a driver starts, with a warning (and one about the missing app address)', () => {
  const c = mailConfig(env({ NODE_ENV: 'production' }))
  assert.equal(c.driver, 'console')
  assert.equal(c.warnings.length, 2)
  assert.match(c.warnings[0], /only logged/)
  assert.deepEqual(mailConfig(env({ NODE_ENV: 'production', APP_URL: 'https://app.example.com/' })).warnings.length, 1)
})

test('APP_URL: no localhost default when production-like (NODE_ENV unset or staging), the default applies in test', () => {
  const bare = (NODE_ENV?: string) => ({ ...(NODE_ENV && { NODE_ENV }) }) as unknown as NodeJS.ProcessEnv
  for (const NODE_ENV of [undefined, 'staging']) {
    const c = mailConfig(bare(NODE_ENV))
    assert.equal(c.appUrl, '', String(NODE_ENV))
    assert.equal(c.warnings.length, 2, String(NODE_ENV))
    assert.match(c.warnings[0], /only logged/)
    assert.match(c.warnings[1], /APP_URL is not set/)
    assert.throws(() => mailConfig({ ...bare(NODE_ENV), MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'https://x.io', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'a@b.co' }), /requires APP_URL/, String(NODE_ENV))
    const set = mailConfig({ ...bare(NODE_ENV), APP_URL: 'https://app.example.com/' })
    assert.equal(set.appUrl, 'https://app.example.com')
    assert.equal(set.warnings.length, 1)
  }
  const t = mailConfig(bare('test'))
  assert.equal(t.appUrl, 'http://localhost:3000')
  assert.deepEqual(t.warnings, [])
  assert.equal(mailConfig({ ...bare('test'), APP_URL: 'https://app.example.com/' }).appUrl, 'https://app.example.com')
})

test('APP_URL edges: blank counts as unset, the http driver accepts APP_URL when production-like, development keeps the localhost default', () => {
  const bare = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv
  assert.equal(mailConfig(bare({ APP_URL: '   ' })).appUrl, '')
  assert.equal(mailConfig(bare({ NODE_ENV: 'staging', APP_URL: '   ' })).appUrl, '')
  assert.equal(mailConfig(bare({ NODE_ENV: 'test', APP_URL: '   ' })).appUrl, 'http://localhost:3000')
  assert.equal(mailConfig(bare({ NODE_ENV: 'development' })).appUrl, 'http://localhost:3000')
  const http = { MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'https://x.io', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'a@b.co', APP_URL: 'https://app.example.com/' }
  for (const NODE_ENV of [undefined, 'staging']) assert.equal(mailConfig(bare({ ...http, ...(NODE_ENV && { NODE_ENV }) })).appUrl, 'https://app.example.com', String(NODE_ENV))
})

test('the http driver requires its variables', () => {
  assert.throws(() => mailConfig(env({ MAIL_DRIVER: 'http' })), /MAIL_HTTP_URL, MAIL_HTTP_TOKEN, MAIL_FROM/)
  assert.throws(() => mailConfig(env({ MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'https://x.io', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'a@b.co', NODE_ENV: 'production' })), /APP_URL/)
  assert.throws(() => mailConfig(env({ MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'nope', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'a@b.co' })), /Invalid MAIL_HTTP_URL/)
  const ok = mailConfig(env({ MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'https://x.io/send', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'App <a@b.co>', APP_URL: 'https://app.example.com' }))
  assert.deepEqual([ok.driver, ok.http, ok.from], ['http', { url: 'https://x.io/send', token: 't' }, 'App <a@b.co>'])
})

test('an unknown driver is refused', () => {
  assert.throws(() => mailConfig(env({ MAIL_DRIVER: 'smtp' })), /Invalid MAIL_DRIVER/)
})

test('the console driver logs the message and keeps it in memory', async () => {
  const lines: string[] = []
  const m = createMailer(mailConfig(env()), { log: (l) => lines.push(l) })
  await m.send({ to: 'a@x.co', subject: 'Hola', text: 'cuerpo' })
  assert.match(lines[0], /\[mail\] to a@x\.co: Hola/)
  assert.deepEqual(recentMail().at(-1), { to: 'a@x.co', subject: 'Hola', text: 'cuerpo' })
})

test('the console outbox is bounded', async () => {
  const m = createMailer(mailConfig(env()), { log: () => {} })
  for (let i = 0; i < 80; i++) await m.send({ to: 'a@x.co', subject: String(i), text: '' })
  assert.ok(recentMail().length <= 50)
  assert.equal(recentMail().at(-1)?.subject, '79')
})

test('the http driver posts JSON with a bearer token to the provider', async () => {
  const seen: { auth?: string; type?: string; body?: unknown } = {}
  const server = createServer((req, res) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => {
      Object.assign(seen, { auth: req.headers.authorization, type: req.headers['content-type'], body: JSON.parse(data) })
      res.writeHead(200).end('{}')
    })
  })
  await new Promise<void>((r) => server.listen(0, r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`
  try {
    const m = createMailer(mailConfig(env({ MAIL_DRIVER: 'http', MAIL_HTTP_URL: url, MAIL_HTTP_TOKEN: 'secret', MAIL_FROM: 'App <a@b.co>', APP_URL: 'https://x' })))
    await m.send({ to: 'u@x.co', subject: 'S', text: 'T' })
  } finally {
    server.close()
  }
  assert.equal(seen.auth, 'Bearer secret')
  assert.equal(seen.type, 'application/json')
  assert.deepEqual(seen.body, { from: 'App <a@b.co>', to: 'u@x.co', subject: 'S', text: 'T' })
})

test('a provider error makes send throw', async () => {
  const m = createMailer(mailConfig(env({ MAIL_DRIVER: 'http', MAIL_HTTP_URL: 'https://x.io', MAIL_HTTP_TOKEN: 't', MAIL_FROM: 'a@b.co', APP_URL: 'https://x' })), {
    fetch: (async () => new Response('no', { status: 503 })) as typeof fetch,
  })
  await assert.rejects(m.send({ to: 'u@x.co', subject: 'S', text: 'T' }), /503/)
})

test('APP_URL must be an http or https address', () => {
  assert.throws(() => mailConfig({ APP_URL: 'javascript:alert(1)' } as NodeJS.ProcessEnv), /Invalid APP_URL/)
  assert.throws(() => mailConfig({ APP_URL: 'no-es-url' } as NodeJS.ProcessEnv), /Invalid APP_URL/)
  assert.equal(mailConfig({ APP_URL: 'https://app.example.com/' } as NodeJS.ProcessEnv).appUrl, 'https://app.example.com')
})
