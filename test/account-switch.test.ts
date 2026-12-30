import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load, reactFakes } from './load-component.ts'
import { isOtherAccount } from '../src/lib/screen-account.ts'

// First: the drawn account is the document's, and this file is one document.
test('a server render records no account, so one request never blanks the next one', async () => {
  let account = '1:1'
  const { AppLayout } = await load('src/routes/_app.tsx', ['AppLayout'], {
    useEffect: () => {}, // effects do not run on the server
    createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ user: { account } }) }),
    Shell: 'shell',
  })
  assert.equal((AppLayout() as { type: unknown }).type, 'shell')
  account = '2:1'
  assert.equal((AppLayout() as { type: unknown } | null)?.type, 'shell')
})

// The hook both layouts share. A screen asks from its own effect, which runs after every layout effect of the same drawing.
test('the account is stated by the time any screen asks for something: before the ordinary effects run', async () => {
  const layout: (() => void)[] = []
  const { AppLayout } = await load('src/routes/_app.tsx', ['AppLayout'], {
    useLayoutEffect: (effect: () => void) => layout.push(effect),
    useEffect: () => {}, // held back: nothing has run yet
    createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ user: { account: '1:1' } }) }),
    Shell: 'shell',
  })
  AppLayout()
  layout.forEach((effect) => effect())
  assert.ok(isOtherAccount('2:1'), 'drawn')
})

test('under another account nothing of the last one is drawn and the document loads again', async (t) => {
  let reloads = 0
  const reload = (to: string) => (assert.equal(to, '/surveys', 'the screen, without its query'), reloads++)
  Object.assign(globalThis, { window: { location: { pathname: '/surveys', search: '?q=ana', replace: reload } } })
  t.after(() => delete (globalThis as { window?: unknown }).window)
  const react = reactFakes()
  let user = { account: '1:1', email: 'ana@example.com', tenantName: 'Alfa', role: 'admin' }
  const { AppLayout } = await load('src/routes/_app.tsx', ['AppLayout'], {
    ...react.fakes,
    createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ user }) }),
    Shell: 'shell',
  })
  const view = react.mount<any>(() => AppLayout())
  view.rerender()
  assert.equal(view.current.type, 'shell', 'the same account keeps its shell through a reload of the data')
  assert.equal(reloads, 0)
  user = { ...user, account: '2:1', email: 'bea@example.com', tenantName: 'Beta' } // user ids repeat from restaurant to restaurant
  view.rerender()
  assert.equal(view.current, null)
  assert.equal(reloads, 1)
  // Also after a sign-out and another sign-in in the same tab, which mounts the layout anew.
  assert.equal(react.mount<any>(() => AppLayout()).current, null)
})
