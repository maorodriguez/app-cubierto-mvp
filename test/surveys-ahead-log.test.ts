// The list asked along with the Encuestas check (docs/surveys.md), on the real server function: what reaches the server log.
import { corrupt, platform, restaurant, type House } from './survey-harness.ts'
import { test, mock, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { byId, flush, screen } from './surveys-screen-harness.ts'
import { clientMessage } from '../src/lib/client-errors.ts'
import { createSessionToken } from '../src/server/session.ts'
import { ERR_UNAUTHENTICATED, TenantUnavailableError } from '../src/server/context.ts'
import { ERR_FORBIDDEN } from '../src/server/access.ts'
import { ACCOUNT_HEADER } from '../src/lib/screen-account.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'

const g = globalThis as { __platform?: unknown; __session?: string; __headers?: Record<string, string> }
g.__platform = platform
const { listSurveys } = (await import('../src/server/api.ts')) as unknown as { listSurveys: (o: { data: unknown }) => Promise<unknown> }

// A change of filter with the list answered by the server. What it throws reaches the log as in the app: the serialization
// adapter of start.ts hands it to `clientMessage`.
async function change(ctx: TestContext, h: House, prepare: () => void, user: (account: string) => object | null) {
  g.__session = createSessionToken(h.userId, h.id)
  const account = `${h.id}:${h.userId}`
  const s = await screen(ctx, {}, { account })
  s.state.user = user(account)
  s.state.list = async () => {
    try {
      return await listSurveys({ data: s.asked.at(-1) })
    } catch (err) {
      clientMessage(err as Error)
      throw new Error('')
    }
  }
  prepare()
  const log = mock.method(console, 'error', () => {})
  try {
    s.set('survey-status-filter', 'new')
    await flush()
    await flush()
    return { lines: log.mock.calls.map((c) => c.arguments.map(String).join(' ')), navigations: s.navigations.length, stale: !!byId(s.view.current, 'surveys-stale') }
  } finally {
    log.mock.restore()
  }
}

const signedIn = (account: string) => ({ account, role: 'admin' })
const endSession = (h: House) => () => void h.db.prepare('UPDATE users SET sessions_valid_after = ?').run(Date.now() + 1000)

test('with the session over the change goes on to sign-in and the server logs no error', async (ctx) => {
  const h = restaurant('salida')
  assert.deepEqual(await change(ctx, h, endSession(h), () => null), { lines: [], navigations: 1, stale: false })
})

test('a session that ends between the check and the list leaves the notice, and no error either', async (ctx) => {
  const h = restaurant('entretanto')
  assert.deepEqual(await change(ctx, h, endSession(h), signedIn), { lines: [], navigations: 0, stale: true })
})

test('a real failure of that list is still logged', async (ctx) => {
  const h = restaurant('averiada')
  const { lines, ...after } = await change(ctx, h, () => h.db.exec('ALTER TABLE surveys RENAME TO surveys_gone'), signedIn)
  assert.deepEqual([lines.length, after], [1, { navigations: 0, stale: true }])
  assert.match(lines[0], /no such table: .*surveys/)
})

// Past the screen: what the handler itself absorbs, and only when the request says it went along with the check.
test('however the session ended, the early request gets an empty answer and any other one is refused', async () => {
  const ways: Record<string, (h: House) => void> = {
    'no cookie': () => void (g.__session = undefined),
    'password changed': (h) => endSession(h)(),
    'user deactivated': (h) => void h.db.exec('UPDATE users SET active = 0'),
    'restaurant suspended': (h) => void platform.prepare('UPDATE tenants SET status = ? WHERE id = ?').run(TenantStatus.suspended, h.id),
    'restaurant deleted': (h) => void platform.prepare('UPDATE tenants SET deleted_at = 1 WHERE id = ?').run(h.id),
  }
  for (const [i, [way, end]] of Object.entries(ways).entries()) {
    const h = restaurant(`fin-${i}`)
    g.__session = createSessionToken(h.userId, h.id)
    end(h)
    assert.equal(await listSurveys({ data: { ahead: true } }), null, way)
    for (const data of [{}, { ahead: false }]) await assert.rejects(listSurveys({ data }), { message: ERR_UNAUTHENTICATED }, way)
  }
})

test('no other refusal of the early request is turned into an empty answer', async (ctx) => {
  const h = restaurant('rechazos')
  g.__session = createSessionToken(h.userId, h.id)
  const early = () => listSurveys({ data: { ahead: true } })
  ctx.after(() => delete g.__headers)
  g.__headers = { [ACCOUNT_HEADER]: `${h.id}:${h.userId + 1}` }
  await assert.rejects(early(), (err) => err instanceof Response && err.status === 409, 'another account signed in')
  delete g.__headers
  h.db.exec("UPDATE users SET role = 'host'")
  await assert.rejects(early(), { message: ERR_FORBIDDEN }, 'the role no longer allows the list')
  corrupt(h)
  await assert.rejects(early(), TenantUnavailableError, 'the database cannot be opened')
})

test('the early mark is a boolean or nothing', () => {
  const parse = (ahead?: unknown) => (listSurveys as unknown as { validate: { parse: (data: unknown) => { ahead?: boolean } } }).validate.parse({ ahead }).ahead
  assert.deepEqual([parse(true), parse(false), parse()], [true, false, undefined])
  for (const bad of ['true', 1, null]) assert.throws(() => parse(bad), JSON.stringify(bad))
})
