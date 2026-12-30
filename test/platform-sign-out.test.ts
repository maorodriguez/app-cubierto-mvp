import './api-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { all, expand, i18n, load, reactFakes, text } from './load-component.ts'
import { NOT_SIGNED_OUT } from './sign-out-answers.ts'

test('the platform sign-out confirms that it signed out', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.PLATFORM_DB_PATH = join(dir, 'platform.db')
  const { platformLogout } = await import('../src/server/platform-api.ts')
  assert.deepEqual(await (platformLogout as () => Promise<unknown>)(), { signedOut: true })
})

async function mount(answer: () => Promise<unknown>, locale: 'es' | 'en' = 'es', pointerPress = false) {
  const focused: string[] = []
  // The button as the browser hands it to the layout: focused, drawn, outside any menu.
  const button = { getClientRects: () => [1], focus: () => void focused.push('Cerrar sesión'), closest: () => null }
  // A pointer press that leaves nothing focused (Safari) has only the header's own menu button to return to.
  const nearby = { getClientRects: () => [1], focus: () => void focused.push('header menu') }
  const body = { closest: () => null }
  Object.assign(globalThis, { document: { activeElement: pointerPress ? body : button, body, querySelector: (s: string) => (s === 'header [aria-haspopup]' ? nearby : null) } })
  const react = reactFakes()
  const went: unknown[] = []
  const { PlatformLayout } = await load('src/routes/_platform.tsx', ['PlatformLayout'], {
    ...react.fakes,
    createFileRoute: () => (options: object) => ({ ...options, useRouteContext: () => ({ admin: { email: 'root@example.com' } }) }),
    useNavigate: () => (to: unknown) => void went.push(to),
    useRouter: () => ({ invalidate: async () => {} }),
    useDismiss: () => {},
    platformLogout: answer,
    useT: i18n(locale),
  })
  const view = react.mount<any>(() => expand(PlatformLayout()))
  const one = (id: string) => all(view.current, (e) => e.props['data-testid'] === id)[0]
  const header = () => all(view.current, (e) => e.type === 'header')[0]
  return { went, focused, header, press: () => one('platform-logout').props.onClick(), notice: () => one('sign-out-failed') }
}

test('"Cerrar sesión" leaves for the sign-in only when the server confirms it', async () => {
  const p = await mount(async () => ({ signedOut: true }))
  await p.press()
  assert.equal(p.notice(), undefined)
  assert.deepEqual(p.went, [{ to: '/platform/login' }])
})

test('"Cerrar sesión" with any other answer shows the notice, stays, and hands focus back when it is closed', async () => {
  for (const locale of ['es', 'en'] as const) {
    for (const [name, answer] of NOT_SIGNED_OUT) {
      const p = await mount(answer, locale)
      await p.press()
      assert.equal(p.notice().props.role, 'alert', name)
      assert.equal(text(p.notice()), locale === 'es' ? 'No se pudo cerrar la sesión. Intenta de nuevo.' : 'Could not sign out. Try again.', name)
      assert.deepEqual(p.went, [], name)
      all(p.notice(), (e) => e.type === 'button')[0].props.onClick()
      assert.equal(p.notice(), undefined, name)
      assert.deepEqual(p.focused, ['Cerrar sesión'], name)
    }
  }
})

test('the notice hangs below the platform header, so it covers none of its controls', async () => {
  const p = await mount(async () => ({}))
  await p.press()
  assert.equal(all(p.header(), (e) => e.props['data-testid'] === 'sign-out-failed').length, 1)
  assert.ok(p.header().props.className.split(' ').includes('relative'))
  const classes = p.notice().props.className.split(' ')
  assert.ok(classes.includes('absolute') && classes.includes('top-full') && !classes.includes('fixed'))
})

test('the open "Apariencia" panel sits above the notice, which stays up underneath', async () => {
  const p = await mount(async () => ({}))
  await p.press()
  const toggle = () => all(p.header(), (e) => e.props['aria-haspopup'] === 'dialog')[0].props.onClick()
  const layer = (e: { props: Record<string, any> }) => Number(/(?:^| )z-(\d+)/.exec(e.props.className)![1])
  toggle()
  assert.ok(layer(all(p.header(), (e) => e.props.role === 'dialog')[0]) > layer(p.notice()))
  toggle()
  assert.ok(p.notice())
})

test('"Cerrar sesión" pressed with nothing focused hands focus to a control of the header', async () => {
  const p = await mount(async () => ({}), 'es', true)
  assert.equal(all(p.header(), (e) => !!e.props['aria-haspopup']).length, 1, 'the header has the control the fallback looks for')
  await p.press()
  all(p.notice(), (e) => e.type === 'button')[0].props.onClick()
  assert.deepEqual(p.focused, ['header menu'])
})

test('"Cerrar sesión" pressed again drops the notice while it asks, and leaves once the server confirms', async () => {
  let answer: () => Promise<unknown> = async () => ({ error: 'unavailable' })
  const p = await mount(() => answer())
  await p.press()
  assert.ok(p.notice())
  let confirm = () => {}
  answer = () => new Promise((done) => (confirm = () => done({ signedOut: true })))
  const retry = p.press()
  assert.equal(p.notice(), undefined)
  assert.deepEqual(p.went, [], 'not before the answer')
  confirm()
  await retry
  assert.deepEqual([p.notice(), p.went], [undefined, [{ to: '/platform/login' }]])
})
