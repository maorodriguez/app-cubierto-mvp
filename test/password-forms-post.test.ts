import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { all, expand, fakes, load, reactFakes, render, type Element } from './load-component.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'

// A submit before the scripts load is a native one, and a form without a method sends it as a GET: the password would end up in the
// address, the browser history and any proxy log.

const forms = (node: unknown) => all(node, (e) => e.type === 'form')
const input = (type: string) => (e: Element) => e.type === 'input' && e.props.type === type

// The one form that holds such a field, so a lookup that renders the wrong screen fails instead of passing empty.
function assertPost(node: unknown, type = 'password') {
  const found = forms(node).filter((f) => all(f, input(type)).length > 0)
  assert.equal(found.length, 1, `one form with a ${type} field is on screen`)
  assert.equal(found[0].props.method, 'post')
}

const route = { createFileRoute: () => (options: object) => ({ ...options, useSearch: () => ({ token: 'fake-token' }), useLoaderData: () => ({ valid: true }) }), z }

for (const [file, name] of [
  ['login', 'Login'],
  ['platform.login', 'PlatformLogin'],
  ['reset-password', 'ResetPassword'],
]) {
  test(`${file}: the form sends a POST before the scripts load`, async () => {
    assertPost(await render(`src/routes/${file}.tsx`, name, {}, route))
  })
}

test('change password: the form sends a POST', async () => {
  // FormField is replaced by its child, so the password inputs stay on the tree.
  assertPost(await render('src/components/change-password-dialog.tsx', 'ChangePasswordDialog', { email: 'ana@example.com', onClose: () => {} }, { FormField: (p: { children: unknown }) => p.children }))
})

async function mount(path: string, name: string, props: object, open: string) {
  const react = reactFakes()
  const mod = await load<Record<string, (p: object) => unknown>>(path, [name], fakes(react.fakes))
  const view = react.mount<unknown>(() => expand(mod[name](props)))
  if (open) all(view.current, (e) => e.props['data-testid'] === open)[0].props.onClick()
  return view.current
}

const tenant = { id: 7, name: 'Alfa', slug: 'alfa', status: TenantStatus.active }
const users = (list: object[]) => ({ tenant, users: list, deletedUsers: [] })

test('platform, new user: the form sends a POST before the scripts load', async () => {
  assertPost(await mount('src/components/platform/users-panel.tsx', 'UsersPanel', users([]), ''))
})

test('platform, user password reset: the form sends a POST', async () => {
  const page = await mount('src/components/platform/users-panel.tsx', 'UsersPanel', users([{ id: 1, email: 'host@example.com', role: 'host', active: true }]), 'user-reset-host@example.com')
  // The "new user" form is on the same screen; this is the reset one.
  assertPost(all(page, (e) => e.props['data-testid'] === 'user-reset-form-host@example.com'))
})

test('platform, new restaurant: the form sends a POST', async () => {
  assertPost(await mount('src/components/platform/tenants-panel.tsx', 'TenantsPanel', { tenants: [], deleted: [], defaultTimezone: 'America/Bogota' }, 'tenant-new'))
})

// The POST the browser sends before the scripts load reaches a page route, which only renders: nothing reads the body.
// A server handler on a page route would change that, so a new one has to be looked at.
const SERVER_HANDLER = /\bserver\s*:/ // however its value is written: inline or a name

test('no page route has a server handler, so a native POST stores and changes nothing', () => {
  for (const source of ['server: { handlers: {} }', 'server: handlers,']) assert.match(source, SERVER_HANDLER)
  const pages = readdirSync('src/routes', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('api/'))
  assert.deepEqual(pages.filter((f) => SERVER_HANDLER.test(readFileSync(`src/routes/${f}`, 'utf8'))), ['healthz.ts'])
})

// No password here, but an e-mail address is personal data: it stays out of the address and the history too.
test('forgot-password: the form sends a POST before the scripts load', async () => {
  assertPost(await render('src/routes/forgot-password.tsx', 'ForgotPassword', {}, route), 'email')
})
