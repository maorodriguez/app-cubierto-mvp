import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, i18n, load, reactFakes, render, text, type Element, clearOfTheStickyRows } from './load-component.ts'
import { msg, tr, type Msg } from '../src/i18n/core.ts'

// The switch and the contact form of the "Página pública" section (src/components/config/public-page-editor.tsx).

const FILE = 'src/components/config/public-page-editor.tsx'
const LastChange = () => null
const stamped = (view: { page: () => unknown }) => all(view.page(), (e) => e.type === LastChange).map((e) => [e.props.stamp, e.props.timezone])
const by = (node: unknown, testid: string): Element | undefined => all(node, (e) => e.props['data-testid'] === testid)[0]

async function mount(name: 'PageSwitch' | 'ContactForm', initial: object, server: Record<string, unknown>, invalidate = async () => {}) {
  const react = reactFakes()
  let props: any = { timezone: 'America/Lima', ...initial }
  const mod = await load<any>(FILE, [name], { ...react.fakes, useT: () => ({ ...i18n('es')(), trFields: (fields: Record<string, Msg> = {}) => Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, tr('es', m)])) }), useRouter: () => ({ invalidate }), LastChange, Field: () => null, ...server })
  const view = react.mount<any>(() => mod[name](props))
  return {
    page: () => view.current,
    update: (next: object) => {
      props = { ...props, ...next }
      view.rerender()
    },
  }
}

const settle = () => new Promise((done) => setTimeout(done))
const OFF = { on: false, version: 0 }
const ON = { on: true, version: 2, last: { at: 2, by: 'bea@example.com' } }
const toggle = async (view: { page: () => unknown }, on: boolean) => {
  by(view.page(), 'public-switch')!.props.onChange({ target: { checked: on } })
  await settle()
}
const shown = (view: { page: () => unknown }) => ({
  on: by(view.page(), 'public-switch')?.props.checked,
  link: by(view.page(), 'public-link')?.props.href,
  status: text(by(view.page(), 'public-switch-status')),
  error: text(by(view.page(), 'public-switch-error')),
  unread: text(by(view.page(), 'public-unread')),
})
const REFUSED = { ok: false, stale: true, error: msg('error.config.changed') }
const CHANGED = 'Esta sección cambió mientras la editabas. Ya muestra lo guardado: revísalo y vuelve a intentarlo.'
const FAILED = 'No se pudo completar la operación. Intenta de nuevo.'
const lost = async () => {
  throw new Error('network')
}

test('a confirmed change shows the value, the link and the announcement; locked until the answer', async () => {
  let answer: (v: unknown) => void = () => {}
  const sent: any[] = []
  const view = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, { setPublicPage: ({ data }: any) => (sent.push(data), new Promise((done) => (answer = done))) })
  await toggle(view, true)
  assert.deepEqual([shown(view).on, by(view.page(), 'public-switch')!.props['aria-disabled']], [false, true])
  await toggle(view, true) // a second press sends nothing
  answer({ ok: true, changes: 1, page: ON })
  await settle()
  assert.deepEqual(sent, [{ on: true, seen: 0 }])
  assert.deepEqual(shown(view), { on: true, link: '/r/alfa', status: 'La página está encendida', error: '', unread: '' })
})

test('the answer the screen read itself wins over the older loader copy, and a newer loader copy still wins over it', async () => {
  const sent: any[] = []
  const view = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, {
    setPublicPage: async ({ data }: any) => (sent.push(data), REFUSED),
    getPublicProfile: async () => ({ page: ON }),
  })
  await toggle(view, true)
  // The stored value is the one asked for, and it is still a refusal, not "saved".
  assert.deepEqual(shown(view), { on: true, link: '/r/alfa', status: '', error: CHANGED, unread: '' })
  view.update({ page: { ...OFF } }) // the loader still holds what it read before
  assert.equal(shown(view).on, true)
  await toggle(view, false)
  assert.deepEqual(sent.map((d) => d.seen), [0, 2])
  view.update({ page: { on: false, version: 3 } })
  assert.deepEqual([shown(view).on, shown(view).error], [false, ''])
})

test('a lost answer reads the value again: stored as asked is saved, otherwise the failure shows', async () => {
  for (const [stored, status, error] of [[ON, 'La página está encendida', ''], [OFF, '', FAILED]] as const) {
    const view = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, { setPublicPage: lost, getPublicProfile: async () => ({ page: stored }) })
    await toggle(view, true)
    assert.deepEqual([shown(view).on, shown(view).status, shown(view).error], [stored.on, status, error])
  }
})

test('when the value cannot be read either, a message and a retry take the place of the switch and the link', async () => {
  let down = true
  for (const first of [lost, async () => REFUSED]) {
    down = true
    const view = await mount('PageSwitch', { page: ON, slug: 'alfa' }, { setPublicPage: first, getPublicProfile: async () => (down ? lost() : { page: ON }) })
    await toggle(view, false)
    assert.deepEqual(shown(view), { on: undefined, link: undefined, status: '', error: '', unread: 'No se pudo leer si la página está encendida.' })
    down = false
    by(view.page(), 'public-retry')!.props.onClick()
    await settle()
    assert.deepEqual(shown(view), { on: true, link: '/r/alfa', status: '', error: '', unread: '' })
  }
})

const EMPTY = { address: null, phone: null, email: null }
const type = (view: { page: () => unknown }, field: string, value: string) => by(view.page(), `public-${field}`)!.props.onChange({ target: { value } })
const value = (view: { page: () => unknown }, field: string) => by(view.page(), `public-${field}`)!.props.value
const submit = (view: { page: () => unknown }) => all(view.page(), (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })

test('the form refuses an invalid email and a 41-character phone without asking the server', async () => {
  const sent: unknown[] = []
  const Field = () => null
  const view = await mount('ContactForm', { contact: EMPTY }, { Field, savePublicProfile: async (d: unknown) => sent.push(d) })
  type(view, 'email', 'sin-dominio')
  type(view, 'phone', '1'.repeat(10) + ' '.repeat(30) + '1')
  await submit(view)
  const errors = Object.fromEntries(all(view.page(), (e) => e.type === Field).map((e) => [e.props.field, e.props.error]))
  assert.deepEqual(errors, { address: undefined, phone: 'Máximo 40 caracteres', email: 'El correo no es válido' })
  assert.equal(sent.length, 0)
})

test('the form keeps what was typed when the save fails, and takes the stored values when it is refused', async () => {
  let answer: () => Promise<unknown> = lost
  let view: Awaited<ReturnType<typeof mount>>
  view = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: () => answer() }, async () => view.update({ contact: { ...EMPTY, address: 'De otra persona', last: { at: 7, by: 'bea@example.com' } } }))
  type(view, 'address', 'Calle 1')
  await submit(view)
  assert.deepEqual([value(view, 'address'), text(by(view.page(), 'form-error-public'))], ['Calle 1', FAILED])
  answer = async () => REFUSED
  await submit(view)
  assert.deepEqual([value(view, 'address'), text(by(view.page(), 'form-error-public'))], ['De otra persona', CHANGED])
})

test('the switch of a page never turned on: off, no link, no last change; a change shows who made it, turning off drops the link', async () => {
  let reloads = 0
  let next: object = ON
  const view = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, { setPublicPage: async () => ({ ok: true, changes: 1, page: next }) }, async () => void reloads++)
  const control = by(view.page(), 'public-switch')!.props
  assert.deepEqual([control.type, control.role, control.checked], ['checkbox', 'switch', false])
  assert.equal(by(view.page(), 'public-link'), undefined)
  assert.deepEqual(stamped(view), [[undefined, 'America/Lima']])
  await toggle(view, true)
  assert.deepEqual(stamped(view), [[ON.last, 'America/Lima']])
  assert.equal(by(view.page(), 'public-link')!.props.target, '_blank')
  next = { on: false, version: 3, last: { at: 3, by: 'ana@example.com' } }
  await toggle(view, false)
  assert.deepEqual(shown(view), { on: false, link: undefined, status: 'La página está apagada', error: '', unread: '' })
  assert.equal(reloads, 0) // a route reload that failed would replace the tab and lose the typed contact details
})

test('focus: the retry takes it only when the switch had it, and the switch takes it when it is back', async () => {
  const saved = (globalThis as any).document
  try {
    for (const lostFocus of [true, false]) {
      let down = true
      let focused = 0
      const body = {}
      ;(globalThis as any).document = { body, activeElement: lostFocus ? body : {} }
      const view = await mount('PageSwitch', { page: ON, slug: 'alfa' }, { setPublicPage: lost, getPublicProfile: async () => (down ? lost() : { page: ON }) })
      by(view.page(), 'public-switch')!.props.ref({ focus: () => focused++ })
      await toggle(view, false)
      assert.equal(focused, lostFocus ? 1 : 0, 'when the retry appears')
      down = false
      by(view.page(), 'public-retry')!.props.onClick()
      await settle()
      assert.equal(focused, lostFocus ? 2 : 1, 'when the switch is back')
    }
  } finally {
    ;(globalThis as any).document = saved
  }
})

test('the form is locked while saving, then says "Guardado" or "Sin cambios" and shows what was stored and by whom', async () => {
  const sent: any[] = []
  let answer: (v: unknown) => void = () => {}
  const last = { at: 7, by: 'ana@example.com' }
  let view: Awaited<ReturnType<typeof mount>>
  view = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: ({ data }: any) => (sent.push(data), new Promise((done) => (answer = done))) }, async () => view.update({ contact: { ...EMPTY, address: 'Calle 1', last } }))
  const locked = () => [by(view.page(), 'public-address')!.props.readOnly, by(view.page(), 'save-public')!.props.disabled]
  assert.deepEqual([value(view, 'address'), value(view, 'phone'), value(view, 'email')], ['', '', ''])
  type(view, 'address', '  Calle 1  ')
  const saving = submit(view)
  assert.deepEqual(locked(), [true, true])
  void submit(view) // a second press sends nothing
  assert.equal(sent.length, 1)
  answer({ ok: true, changes: 1 })
  await saving
  assert.deepEqual(sent, [{ seen: '0', form: { address: '  Calle 1  ', phone: '', email: '' } }])
  assert.deepEqual(locked(), [false, false])
  assert.deepEqual([value(view, 'address'), text(by(view.page(), 'saved-public'))], ['Calle 1', 'Guardado'])
  assert.deepEqual(stamped(view), [[last, 'America/Lima']])

  const again = submit(view)
  answer({ ok: true, changes: 0 })
  await again
  assert.deepEqual([sent[1].seen, text(by(view.page(), 'saved-public'))], ['7', 'Sin cambios'])
  // Someone else's values arrive: the notice is not about them.
  view.update({ contact: { ...EMPTY, address: 'De otra persona', last: { at: 9, by: 'bea@example.com' } } })
  assert.deepEqual([value(view, 'address'), text(by(view.page(), 'saved-public'))], ['De otra persona', ''])
})

test('a newer loader copy leaves unsaved details typed, and the save still names the version they were written over', async () => {
  const sent: any[] = []
  const view = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: async ({ data }: any) => (sent.push(data), { ok: true, changes: 1 }) })
  type(view, 'address', 'Calle 1')
  view.update({ contact: { ...EMPTY, address: 'De otra persona', last: { at: 7, by: 'bea@example.com' } } })
  assert.equal(value(view, 'address'), 'Calle 1')
  await submit(view)
  assert.equal(sent[0].seen, '0')
})

test('a field the server refuses shows its message under that field and no second one for the form', async () => {
  const Field = () => null
  const view = await mount('ContactForm', { contact: EMPTY }, { Field, savePublicProfile: async () => ({ ok: false, error: msg('error.settings.invalidContact'), fields: { email: msg('validation.emailInvalid') } }) })
  const errors = () => all(view.page(), (e) => e.type === Field).map((e) => e.props.error)
  await submit(view)
  assert.deepEqual(errors(), [undefined, undefined, 'El correo no es válido'])
  assert.equal(by(view.page(), 'form-error-public'), undefined)
  type(view, 'email', 'otra@example.com')
  assert.deepEqual(errors(), [undefined, undefined, undefined])
})

test('the switch takes no click until the scripts run: the server-rendered one is disabled', async () => {
  // `render` runs no effect, as on the server: what a browser shows before the scripts load.
  const before = await render(FILE, 'PageSwitch', { page: ON, slug: 'alfa', timezone: 'America/Lima' }, { LastChange })
  assert.equal(by(before, 'public-switch')!.props.disabled, true)
  assert.equal(by(before, 'public-switch')!.props.autoComplete, 'off') // or Firefox restores an earlier state over it on reload
  const view = await mount('PageSwitch', { page: ON, slug: 'alfa' }, {})
  assert.equal(by(view.page(), 'public-switch')!.props.disabled, false)
})

test('a save before the scripts run is a POST: what was typed never goes into the address bar', async () => {
  for (const [file, name, props] of [
    [FILE, 'ContactForm', { contact: EMPTY }],
    ['src/components/config/rules-editor.tsx', 'RulesEditor', { rules: { rotationMinutes: 90, anticipationMinutes: 60, maxAdvanceDays: null }, stamps: {} }],
  ] as const) {
    const page = await render(file, name, { ...props, timezone: 'America/Lima' }, { Field: () => null })
    assert.equal(all(page, (e) => e.type === 'form')[0].props.method, 'post', name)
  }
})

const formProps = (view: { page: () => unknown }) => all(view.page(), (e) => e.type === 'form')[0].props
const newer = (address: string) => ({ contact: { ...EMPTY, address, last: { at: 7, by: 'bea@example.com' } } })

test('a reload does not refill the form under a focused field, and does once the focus leaves', async () => {
  const saved = (globalThis as any).document
  try {
    ;(globalThis as any).document = { activeElement: {} }
    const view = await mount('ContactForm', { contact: EMPTY }, {})
    const field = { tagName: 'INPUT' }
    formProps(view).onFocus({ target: field })
    view.update(newer('De otra persona'))
    assert.equal(value(view, 'address'), '')
    formProps(view).onBlur({ target: field, currentTarget: { contains: () => false }, relatedTarget: null })
    assert.equal(value(view, 'address'), 'De otra persona')
  } finally {
    ;(globalThis as any).document = saved
  }
})

test('the Save button gives up the focus before it is disabled', async () => {
  const log: string[] = []
  const view = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: async () => (log.push('save'), { ok: true, changes: 1 }) })
  formProps(view).onFocus({ target: { tagName: 'BUTTON', blur: () => log.push('blur') } })
  await submit(view)
  assert.deepEqual(log.slice(0, 2), ['blur', 'save'])
})

test('saving with Enter keeps the focus, unless the stored values are not the ones on screen', async () => {
  let stored = 'Calle 1'
  let at = 6
  let blurred = 0
  let view: Awaited<ReturnType<typeof mount>>
  view = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: async () => ({ ok: true, changes: 1 }) }, async () => view.update({ contact: { ...EMPTY, address: stored, last: { at: ++at, by: 'ana@example.com' } } }))
  formProps(view).onFocus({ target: { tagName: 'INPUT', blur: () => blurred++ } })
  type(view, 'address', '  Calle 1  ')
  await submit(view)
  assert.deepEqual([value(view, 'address'), blurred], ['Calle 1', 0])
  stored = 'De otra persona'
  await submit(view)
  assert.deepEqual([value(view, 'address'), blurred], ['De otra persona', 1])
})

test('after "Sin cambios" the form shows the stored trimmed values', async () => {
  const view = await mount('ContactForm', { contact: { ...EMPTY, address: 'Calle 1', last: { at: 7, by: 'ana@example.com' } } }, { savePublicProfile: async () => ({ ok: true, changes: 0 }) })
  type(view, 'address', '  Calle 1  ')
  await submit(view)
  assert.deepEqual([value(view, 'address'), text(by(view.page(), 'saved-public'))], ['Calle 1', 'Sin cambios'])
})

test('the section holds the explanation, the switch and the contact form, each with its stored value', async () => {
  const { PublicPageEditor, PageSwitch, ContactForm } = await load<Record<string, (p: object) => any>>(FILE, ['PublicPageEditor', 'PageSwitch', 'ContactForm'], fakes({ useT: i18n('es') }))
  const section = PublicPageEditor({ profile: { slug: 'alfa', page: ON, contact: EMPTY }, timezone: 'America/Lima' })
  assert.ok(text(section).includes(tr('es', msg('settings.public.explain'))))
  assert.deepEqual(all(section, (e) => e.type === PageSwitch).map((e) => e.props), [{ page: ON, slug: 'alfa', timezone: 'America/Lima' }])
  assert.deepEqual(all(section, (e) => e.type === ContactForm).map((e) => e.props), [{ contact: EMPTY, timezone: 'America/Lima' }])
})

test('"Página pública" is the first section of the tab and the first link of its row, and gets the loaded profile', async () => {
  const PublicPageEditor = () => null
  const profile = { slug: 'alfa', page: OFF, contact: EMPTY }
  const { JumpRow, SettingsPage } = await load<Record<string, (p?: object) => any>>('src/routes/_app.settings.tsx', ['JumpRow', 'SettingsPage'], fakes({
    createFileRoute: () => () => ({ useLoaderData: () => ({ tab: 'information', rules: { stamps: {}, timezone: 'America/Lima' }, exceptions: {}, limits: {}, zoneHours: {}, rotation: {}, publicProfile: profile }) }),
    PublicPageEditor,
  }))
  const page = expand(SettingsPage())
  assert.equal(all(page, (e) => e.type === 'div' && /^sec-/.test(e.props.id ?? ''))[0].props.id, 'sec-public')
  assert.deepEqual(all(page, (e) => e.type === PublicPageEditor).map((e) => [e.props.profile, e.props.timezone]), [[profile, 'America/Lima']])
  const [first] = all(expand(JumpRow()), (e) => e.type === 'a')
  assert.deepEqual([first.props.href, first.props['aria-current']], ['#sec-public', 'true'])
})

test('a click on Save keeps the focus in the form: the button takes it itself', async () => {
  const view = await mount('ContactForm', { contact: EMPTY }, {})
  const log: string[] = []
  by(view.page(), 'save-public')!.props.onMouseDown({ preventDefault: () => log.push('prevent'), currentTarget: { focus: () => log.push('focus') } })
  assert.deepEqual(log, ['prevent', 'focus'])
})

test('after a refused save the form starts over: what is typed next is not flagged until it is sent', async () => {
  const Field = () => null
  const view = await mount('ContactForm', { contact: EMPTY }, { Field, savePublicProfile: async () => REFUSED })
  const errors = () => all(view.page(), (e) => e.type === Field).map((e) => e.props.error)
  await submit(view)
  type(view, 'email', 'sin-dominio')
  assert.deepEqual(errors(), [undefined, undefined, undefined])
  await submit(view)
  assert.deepEqual(errors(), [undefined, undefined, 'El correo no es válido'])
})

test('only the phone has a hint', async () => {
  const Field = () => null
  const view = await mount('ContactForm', { contact: EMPTY }, { Field })
  assert.deepEqual(all(view.page(), (e) => e.type === Field).map((e) => e.props.hint), [undefined, tr('es', msg('settings.public.phoneHint')), undefined])
})

test('accessibility: the section is named by its title, results are announced and a wait is said on the control', async () => {
  const { PublicPageEditor } = await load<any>(FILE, ['PublicPageEditor'], fakes({ useT: i18n('es') }))
  const section = PublicPageEditor({ profile: { slug: 'alfa', page: ON, contact: EMPTY }, timezone: 'America/Lima' })
  const title = all(section, (e) => e.type === 'h2')[0]
  assert.equal(section.props['aria-labelledby'], title.props.id)
  assert.ok(title.props.id)

  let answer: () => Promise<unknown> = lost
  let read: () => Promise<unknown> = async () => ({ page: OFF })
  const page = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, { setPublicPage: () => answer(), getPublicProfile: () => read() })
  const role = (view: { page: () => unknown }, id: string) => by(view.page(), id)!.props.role
  assert.equal(role(page, 'public-switch-status'), 'status')
  await toggle(page, true)
  assert.equal(role(page, 'public-switch-error'), 'alert')
  read = lost
  await toggle(page, true)
  assert.equal(role(page, 'public-unread'), 'alert')
  read = () => new Promise(() => {})
  by(page.page(), 'public-retry')!.props.onClick()
  await settle()
  assert.equal(by(page.page(), 'public-retry')!.props['aria-disabled'], true)

  let saved: () => Promise<unknown> = () => new Promise(() => {})
  const waiting = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: () => saved() })
  const readonly = () => ['address', 'phone', 'email'].map((f) => by(waiting.page(), `public-${f}`)!.props['aria-readonly'])
  assert.equal(role(waiting, 'saved-public'), 'status')
  assert.deepEqual(readonly(), [false, false, false])
  void submit(waiting)
  assert.deepEqual(readonly(), [true, true, true])
  saved = lost
  const failed = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: () => saved() })
  await submit(failed)
  assert.equal(role(failed, 'form-error-public'), 'alert')
})

test('both refusals stop under the top bar and the settings links when brought into view', async () => {
  const flipped = await mount('PageSwitch', { page: OFF, slug: 'alfa' }, { setPublicPage: lost, getPublicProfile: async () => ({ page: OFF }) })
  await toggle(flipped, true)
  clearOfTheStickyRows(by(flipped.page(), 'public-switch-error')!.props.className, 'switch')
  const form = await mount('ContactForm', { contact: EMPTY }, { savePublicProfile: lost })
  await submit(form)
  clearOfTheStickyRows(by(form.page(), 'form-error-public')!.props.className, 'contact form')
})
