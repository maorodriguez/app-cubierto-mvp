import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountFetch } from '../src/lib/screen-account.ts'
import { startInstance } from '../src/start.ts'

// Without it no request states the screen's account, and nothing is ever refused (lib/screen-account.ts).
test('every server function goes through the fetch that states the account', async () => {
  assert.equal((await startInstance.getOptions()).serverFns?.fetch, accountFetch)
})

test('an error sent to the browser loses its text, except the unavailable marker', async (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  const options = await startInstance.getOptions()
  const [adapter] = options.serializationAdapters!
  const send = (error: Error) => {
    assert.ok(adapter.test(error))
    return (adapter.fromSerializable(adapter.toSerializable(error) as never) as Error).message
  }
  class Custom extends Error {}
  for (const error of [new Error('MARKER no such table: customers'), new TypeError('MARKER /srv/data/app.db'), new Custom('MARKER')]) assert.equal(send(error), '')
  assert.equal(logged.mock.callCount(), 3, 'the detail stays in the server log')
  assert.equal(send(new Error('tenant_unavailable')), 'tenant_unavailable')
})

// Declaring start.ts drops Start's own CSRF check: the one declared there is what protects server functions.
test('a cross-site call to a server function is refused, a same-origin one passes', async () => {
  const { requestMiddleware } = await startInstance.getOptions()
  const [csrf] = requestMiddleware as unknown as { options: { server: (ctx: object) => unknown } }[]
  const call = async (headers: Record<string, string>) => {
    const request = new Request('http://app.test/_serverFn/x', { method: 'POST', headers })
    const answer = await csrf.options.server({ request, handlerType: 'serverFn', next: () => 'passed' })
    return answer instanceof Response ? answer.status : answer
  }
  assert.equal(await call({ 'Sec-Fetch-Site': 'cross-site', Origin: 'http://evil.test' }), 403)
  assert.equal(await call({ Origin: 'http://evil.test' }), 403)
  assert.equal(await call({}), 403)
  assert.equal(await call({ 'Sec-Fetch-Site': 'same-origin' }), 'passed')
  assert.equal(await call({ Origin: 'http://app.test' }), 'passed')
})
