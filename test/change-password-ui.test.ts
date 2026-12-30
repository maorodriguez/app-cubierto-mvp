import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, i18n, load, reactFakes, text, type Element } from './load-component.ts'
import { msg, type Locale } from '../src/i18n/core.ts'
import { NOT_SIGNED_OUT } from './sign-out-answers.ts'

const cloneElement = (e: Element, props: object) => ({ type: e.type, props: { ...e.props, ...props } })
type Call = { data: Record<string, string>; resolve: (v: unknown) => void; reject: (e: unknown) => void }

// The real dialog with its field and focus helpers; the server call is a controllable promise, and the DOM is only what it touches.
async function mount(locale: Locale = 'en') {
  const react = reactFakes()
  const calls: Call[] = []
  const focus: string[] = []
  const listeners: Record<string, ((e: any) => void)[]> = {}
  const node = (name: string) => ({ name, focus: () => void ((document.activeElement = nodes[name]), focus.push(name)), contains: () => true })
  const nodes: Record<string, any> = {}
  for (const name of ['avatar', 'dialog', 'currentPassword', 'newPassword', 'repeatPassword', 'cancel', 'save', 'close', 'username']) nodes[name] = node(name)
  // The avatar, which opened the dialog, is the only control outside it.
  nodes.dialog.contains = (e: unknown) => e !== nodes.avatar && e !== document.body
  const document = {
    activeElement: nodes.avatar,
    body: {},
    addEventListener: (type: string, f: (e: any) => void) => void (listeners[type] ??= []).push(f),
    removeEventListener: (type: string, f: (e: any) => void) => void (listeners[type] = (listeners[type] ?? []).filter((x) => x !== f)),
  }
  ;(globalThis as any).document = document
  // Refs in the order the component declares them: dialog, current, next, repeat, close.
  const names = ['dialog', 'currentPassword', 'newPassword', 'repeatPassword', 'close']
  let refs = 0
  const useRef = (value: unknown) => {
    const ref = react.fakes.useRef(value) as { current: unknown }
    ref.current = nodes[names[refs++ % names.length]]
    return ref
  }
  let closed = 0
  // The fake JSX hands a single child over as a list; the real FormField and Field take the control itself.
  const real = await load<{ FormField: (p: object) => unknown }>('src/components/form-field.ts', ['FormField'], { ...react.fakes, useId: () => 'id', cloneElement })
  const FormField = (p: { children: unknown[] }) => real.FormField({ ...p, children: [p.children].flat()[0] })
  const { ChangePasswordDialog } = await load('src/components/change-password-dialog.tsx', ['ChangePasswordDialog'], {
    ...react.fakes,
    useRef,
    useId: () => 'id',
    FormField,
    useT: i18n(locale),
    msg,
    changePassword: ({ data }: Call) => new Promise((resolve, reject) => void calls.push({ data, resolve, reject })),
  })
  const view = react.mount<any>(() => ((refs = 0), expand(ChangePasswordDialog({ email: 'ana@example.com', onClose: () => void closed++ }))))
  const elements = (match: (e: Element) => boolean) => all(view.current, match)
  const find = (testId: string) => elements((e) => e.props['data-testid'] === testId)[0]
  const input = (name: string) => elements((e) => e.type === 'input' && e.props.name === name)[0]
  const type = (name: string, value: string) => input(name).props.onChange({ target: { value } })
  const fill = (current: string, next: string, repeat = next) => (type('currentPassword', current), type('newPassword', next), type('repeatPassword', repeat))
  const submit = async () => {
    await elements((e) => e.type === 'form')[0].props.onSubmit({ preventDefault: () => {} })
  }
  const settle = () => new Promise((r) => setImmediate(r))
  const alerts = () => elements((e) => e.props.role === 'alert').map((e) => [e.props['data-testid'], text(e)])
  const escape = () => (listeners.keydown ?? []).forEach((f) => f({ key: 'Escape', stopPropagation: () => {} }))
  // A press on the backdrop, or on `target` inside it; returns whether the default (moving the focus) was prevented.
  const outside = (target?: object) => {
    const backdrop = view.current as Element
    let prevented = false
    backdrop.props.onMouseDown({ target: target ?? backdrop, currentTarget: backdrop, preventDefault: () => void (prevented = true) })
    return prevented
  }
  // Tab as the dialog handles it, over the rendered controls that its selector picks.
  const tab = (from: string, shiftKey = false) => {
    nodes.dialog.querySelectorAll = (selector: string) =>
      elements((e) => (e.type === 'input' && !(selector.includes(':not([tabindex="-1"])') && e.props.tabIndex === -1)) || e.type === 'button').map((e) => nodes[e.type === 'input' ? e.props.name : e.props['data-testid'].slice('password-'.length)])
    document.activeElement = nodes[from]
    let prevented = false
    elements((e) => e.props.role === 'dialog')[0].props.onKeyDown({ key: 'Tab', shiftKey, preventDefault: () => void (prevented = true) })
    return prevented ? (document.activeElement as { name: string }).name : 'browser'
  }
  // Tab as the document hears it, wherever the focus is; returns whether the browser's own move was prevented.
  const documentTab = () => {
    let prevented = false
    ;(listeners.keydown ?? []).forEach((f) => f({ key: 'Tab', preventDefault: () => void (prevented = true) }))
    return prevented
  }
  return { documentTab, view, calls, focus, document, nodes, find, input, type, fill, submit, settle, alerts, escape, outside, tab, elements, closed: () => closed }
}

for (const [locale, words] of [
  ['es', { title: 'Cambiar contraseña', body: 'Se cerrará tu sesión en los demás dispositivos.', labels: ['Contraseña actual', 'Contraseña nueva (mínimo 8 caracteres)', 'Repite la contraseña'], buttons: ['Cancelar', 'Guardar contraseña'] }],
  ['en', { title: 'Change password', body: 'Your other devices will be signed out.', labels: ['Current password', 'New password (minimum 8 characters)', 'Repeat the password'], buttons: ['Cancel', 'Save password'] }],
] as const) {
  test(`dialog in ${locale}: title, sentence, labels, buttons and what password managers read`, async () => {
    const d = await mount(locale)
    assert.equal(text(d.elements((e) => e.type === 'h2')[0]), words.title)
    assert.ok(d.elements((e) => e.type === 'p').some((p) => text(p) === words.body))
    assert.deepEqual(d.elements((e) => e.type === 'label').map(text), words.labels)
    assert.deepEqual(d.elements((e) => e.type === 'button').map(text), words.buttons)
    assert.deepEqual(d.elements((e) => e.type === 'input').map((e) => [e.props.name, e.props.type, e.props.autoComplete]), [
      ['username', 'text', 'username'],
      ['currentPassword', 'password', 'current-password'],
      ['newPassword', 'password', 'new-password'],
      ['repeatPassword', 'password', 'new-password'],
    ])
    const user = d.input('username')
    assert.deepEqual([user.props.value, user.props.tabIndex, user.props['aria-hidden'], user.props.readOnly], ['ana@example.com', -1, 'true', true])
  })
}

test('focus starts on the current password, Tab and Shift+Tab stay inside and skip the hidden username', async () => {
  const d = await mount()
  assert.deepEqual(d.focus, ['currentPassword'])
  assert.equal(d.tab('save'), 'currentPassword')
  assert.equal(d.tab('currentPassword', true), 'save')
  assert.equal(d.tab('dialog', true), 'save')
  assert.equal(d.tab('newPassword'), 'browser')
  d.document.activeElement = d.nodes.currentPassword
  d.view.unmount()
  assert.equal(d.focus.at(-1), 'avatar', 'closing returns the focus to where it was opened from')
})

test('Escape and Cancel close; pressing outside closes only while every field is empty', async () => {
  const d = await mount()
  assert.equal(d.outside(d.nodes.dialog), false)
  assert.equal(d.closed(), 0, 'a press inside is not a press outside')
  assert.equal(d.outside(), true, 'the focus never leaves the dialog')
  d.escape()
  d.find('password-cancel').props.onClick()
  assert.equal(d.closed(), 3)
  d.type('repeatPassword', 'x')
  assert.equal(d.outside(), true)
  assert.equal(d.closed(), 3)
})

for (const [locale, rows] of [
  ['es', ['Escribe la contraseña', 'Mínimo 8 caracteres', 'Máximo 500 caracteres', 'La contraseña actual no es correcta', 'Las contraseñas no coinciden.']],
  ['en', ['Enter the password', 'Minimum 8 characters', 'Maximum 500 characters', 'The current password is not correct', 'The passwords do not match.']],
] as const) {
  test(`field errors in ${locale}: one message, on its field, with the focus there; editing clears it`, async () => {
    const d = await mount(locale)
    const [required, min, max, wrong, mismatch] = rows
    const cases = [
      ['currentPassword', msg('validation.passwordRequired'), required],
      ['newPassword', msg('validation.passwordRequired'), required],
      ['newPassword', msg('validation.passwordMin', { min: 8 }), min],
      ['newPassword', msg('validation.passwordMax', { max: 500 }), max],
      ['currentPassword', msg('error.auth.currentPassword'), wrong],
    ] as const
    for (const [name, message, shown] of cases) {
      d.fill('old-password', 'new-password')
      const sent = d.submit()
      d.calls.at(-1)!.resolve({ ok: false, error: message, fields: { [name]: message } })
      await sent
      assert.deepEqual(d.alerts(), [[`error-${name}`, shown]])
      assert.equal(d.input(name).props['aria-invalid'], true)
      assert.equal(d.focus.at(-1), name)
      assert.equal(d.input(name).props.value, name === 'currentPassword' ? 'old-password' : 'new-password', 'typed values stay')
      d.type(name, 'z')
      assert.deepEqual(d.alerts(), [])
    }
    const count = d.calls.length
    d.fill('old-password', 'new-password', 'new-passwore')
    await d.submit()
    assert.deepEqual(d.alerts(), [['error-repeatPassword', mismatch]])
    assert.equal(d.focus.at(-1), 'repeatPassword')
    assert.equal(d.calls.length, count, 'nothing is sent')
  })
}

test('with errors on two fields the focus goes to the first one', async () => {
  const d = await mount()
  const sent = d.submit()
  const required = msg('validation.passwordRequired')
  d.calls[0].resolve({ ok: false, error: required, fields: { newPassword: required, currentPassword: required } })
  await sent
  assert.equal(d.alerts().length, 2)
  assert.equal(d.focus.at(-1), 'currentPassword')
})

test('an empty new password is sent, so the server answers that it is required', async () => {
  const d = await mount()
  d.fill('old-password', '', 'something')
  d.submit()
  assert.deepEqual(d.calls.map((c) => c.data), [{ currentPassword: 'old-password', newPassword: '' }])
})

test('saving: one request, marked busy, and the dialog cannot be closed', async () => {
  const d = await mount()
  d.fill('old-password', 'new-password')
  d.submit()
  d.submit()
  assert.equal(d.calls.length, 1)
  const save = d.find('password-save')
  assert.deepEqual([save.props['aria-disabled'], save.props.disabled, text(save)], [true, undefined, 'Loading…'])
  d.escape()
  d.find('password-cancel').props.onClick()
  d.outside()
  assert.equal(d.closed(), 0)
})

test('too many attempts, a refusal without a field and no answer show above the buttons and leave the dialog open', async () => {
  for (const [locale, throttled, unconfirmed, unavailable] of [
    ['es', 'Demasiados intentos fallidos. Intenta de nuevo en 14 min', 'No pudimos confirmar el cambio. Si te pide ingresar y la contraseña nueva no funciona, usa la anterior.', 'Restaurante no disponible temporalmente. Inténtalo más tarde'],
    ['en', 'Too many failed attempts. Try again in 14 min', 'We could not confirm the change. If you are asked to sign in and the new password does not work, use the previous one.', 'Restaurant temporarily unavailable. Try again later'],
  ] as const) {
    const d = await mount(locale)
    d.fill('old-password', 'new-password')
    const answers: [(c: Call) => void, string][] = [
      [(c) => c.reject(new Response('Too many attempts', { status: 429, headers: { 'Retry-After': '800' } })), throttled],
      [(c) => c.resolve({ ok: false, error: msg('error.tenant.unavailable') }), unavailable],
      [(c) => c.reject(new Error('network')), unconfirmed],
      [(c) => c.reject(new Error('No autenticado')), unconfirmed],
    ]
    for (const [answer, shown] of answers) {
      const sent = d.submit()
      answer(d.calls.at(-1)!)
      await sent
      assert.deepEqual(d.alerts(), [['password-error', shown]])
      assert.equal(d.find('password-save').props['aria-disabled'], false)
    }
    assert.equal(d.calls.length, answers.length, 'it can be sent again')
    assert.equal(d.closed(), 0)
  }
})

test('done: the message is announced, "Close" takes the focus and no typed password is left', async () => {
  const d = await mount('es')
  d.fill('old-password', 'new-password')
  const sent = d.submit()
  d.calls[0].resolve({ ok: true })
  await sent
  await d.settle()
  assert.equal(text(d.elements((e) => e.props.role === 'status')[0]), 'Contraseña actualizada')
  assert.equal(d.elements((e) => e.type === 'input' || e.type === 'form').length, 0)
  assert.equal(d.focus.at(-1), 'close')
  assert.equal(text(d.find('password-close')), 'Cerrar')
  d.outside()
  d.find('password-close').props.onClick()
  assert.equal(d.closed(), 2)
})

for (const [locale, words] of [['es', ['Cambiar contraseña', 'Salir', 'Perfil']], ['en', ['Change password', 'Sign out', 'Profile']]] as const) {
  test(`profile menu in ${locale}: the line sits above "${words[1]}", closes the menu, leaves the focus on the avatar and opens the dialog`, async () => {
    const react = reactFakes()
    const steps: string[] = []
    let refs = 0
    const useRef = (value: unknown) => {
      const ref = react.fakes.useRef(value) as { current: unknown }
      if (refs++ % 2 === 1) ref.current = { focus: () => void steps.push('avatar') } // second ref: the avatar button
      return ref
    }
    const { Topbar } = await load('src/components/topbar.tsx', ['Topbar'], {
      ...react.fakes,
      useRef,
      useT: i18n(locale),
      useLive: () => ({ connected: true }),
      useRouterState: () => '/reservations',
      titleKeyFor: () => undefined,
      useDismiss: () => {},
    })
    const view = react.mount<any>(() => ((refs = 0), expand(Topbar({ email: 'ana@example.com', restaurant: 'Alfa', unseen: 0, onChangePassword: () => void steps.push('open') }))))
    const menu = () => all(view.current, (e) => e.type === 'div' && e.props.role === 'dialog')
    all(view.current, (e) => e.type === 'button' && e.props['aria-label'] === words[2])[0].props.onClick()
    const lines = all(menu()[0], (e) => e.type === 'button')
    assert.deepEqual(lines.map(text), [words[0], words[1]])
    assert.match(lines[0].props.className, /\btouch-target\b/)
    assert.equal(lines[0].props.className, lines[1].props.className)
    lines[0].props.onClick()
    assert.deepEqual(steps, ['avatar', 'open'])
    assert.equal(menu().length, 0)
  })
}

test('the shell renders the dialog outside the top bar, only while open, so reopening starts empty', async () => {
  const react = reactFakes()
  const { ShellFrame } = await load('src/components/shell.tsx', ['ShellFrame'], {
    ...react.fakes,
    useRouter: () => ({}),
    useNavigate: () => () => {},
    useNotifications: () => ({ items: [], unseen: 0 }),
    Topbar: 'topbar',
    ChangePasswordDialog: 'password-dialog',
    useT: i18n('es'),
  })
  const view = react.mount<any>(() => ShellFrame({ email: 'ana@example.com', restaurant: 'Alfa', role: 'host' }))
  const one = (type: string) => all(view.current, (e) => e.type === type)[0]
  assert.equal(one('password-dialog'), undefined)
  one('topbar').props.onChangePassword()
  // A direct child of the page: inside the blurred header a fixed overlay would be trapped in the bar.
  assert.ok([view.current.props.children].flat().includes(one('password-dialog')))
  assert.equal(one('password-dialog').props.email, 'ana@example.com')
  one('password-dialog').props.onClose()
  assert.equal(one('password-dialog'), undefined)
})

test('the focus does not stay outside: a lost focus and a Tab from outside go back to the current password', async () => {
  const d = await mount()
  d.document.activeElement = d.document.body
  d.type('newPassword', 'x') // renders
  await new Promise((resolve) => setTimeout(resolve)) // the hook looks one tick later
  assert.equal(d.document.activeElement, d.nodes.currentPassword)
  d.document.activeElement = d.nodes.avatar
  assert.equal(d.documentTab(), true)
  assert.equal(d.document.activeElement, d.nodes.currentPassword)
  d.document.activeElement = d.nodes.newPassword
  assert.equal(d.documentTab(), false, 'inside the dialog the Tab is its own')
  assert.equal(d.document.activeElement, d.nodes.newPassword)
})

test('pressing outside does not close an empty dialog while it is saving', async () => {
  const d = await mount()
  d.submit() // all fields empty: the server answers that they are required
  assert.equal(d.calls.length, 1)
  d.outside()
  assert.equal(d.closed(), 0)
})

test('sending again clears the earlier message, on a field or above the buttons, while the answer is on its way', async () => {
  const d = await mount()
  d.fill('old-password', 'new-password')
  const wrong = msg('error.auth.currentPassword')
  for (const answer of [(c: Call) => c.resolve({ ok: false, error: wrong, fields: { currentPassword: wrong } }), (c: Call) => c.reject(new Error('network'))]) {
    const sent = d.submit()
    answer(d.calls.at(-1)!)
    await sent
    assert.equal(d.alerts().length, 1)
    const again = d.submit()
    assert.deepEqual(d.alerts(), [])
    d.calls.at(-1)!.resolve({ ok: false, error: wrong })
    await again
  }
})

test('"Salir" with the server out of reach says so, stays, and works on the next press', async () => {
  Object.assign(globalThis, { document: { activeElement: null, body: {}, querySelector: () => null } })
  for (const locale of ['es', 'en'] as const) {
    const react = reactFakes()
    let up = false
    const went: unknown[] = []
    const { ShellFrame } = await load('src/components/shell.tsx', ['ShellFrame'], {
      ...react.fakes,
      useRouter: () => ({ invalidate: async () => {} }),
      useNavigate: () => (to: unknown) => void went.push(to),
      useNotifications: () => ({ items: [], unseen: 0 }),
      logout: async () => {
        if (!up) throw new Error('network')
        return { signedOut: true }
      },
      Topbar: 'topbar',
      TabBar: 'tabbar',
      useT: i18n(locale),
    })
    const view = react.mount<any>(() => ShellFrame({ email: 'ana@example.com', restaurant: 'Alfa', role: 'host' }))
    const logout = () => all(view.current, (e) => e.type === 'topbar')[0].props.onLogout()
    const notice = () => all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed')[0]
    const underNotice = () => all(view.current, (e) => e.type === 'tabbar')[0].props.underNotice
    assert.deepEqual([notice(), underNotice()], [undefined, false])
    await logout()
    assert.equal(notice().props.role, 'alert')
    assert.equal(underNotice(), true, 'the "Más" sheet is told to end below it')
    assert.ok(notice().props.className.startsWith('fixed inset-x-3 top-2 '), 'the app shell keeps it at the top of the screen')
    assert.equal(text(notice()), locale === 'es' ? 'No se pudo cerrar la sesión. Intenta de nuevo.' : 'Could not sign out. Try again.')
    all(notice(), (e) => e.type === 'button')[0].props.onClick()
    assert.equal(notice(), undefined)
    await logout()
    up = true
    await logout()
    assert.equal(notice(), undefined)
    assert.deepEqual(went, [{ to: '/login' }])
  }
})

test('"Salir" counts only when the server confirms it: any other answer shows the notice and stays', async () => {
  Object.assign(globalThis, { document: { activeElement: null, body: {}, querySelector: () => null } })
  for (const [name, answer] of [...NOT_SIGNED_OUT, ['the confirmation', async () => ({ signedOut: true })] as const]) {
    const react = reactFakes()
    const went: unknown[] = []
    const { ShellFrame } = await load('src/components/shell.tsx', ['ShellFrame'], {
      ...react.fakes,
      useRouter: () => ({ invalidate: async () => {} }),
      useNavigate: () => (to: unknown) => void went.push(to),
      useNotifications: () => ({ items: [], unseen: 0 }),
      logout: answer,
      Topbar: 'topbar',
      useT: i18n('es'),
    })
    const view = react.mount<any>(() => ShellFrame({ email: 'ana@example.com', restaurant: 'Alfa', role: 'host' }))
    await all(view.current, (e) => e.type === 'topbar')[0].props.onLogout()
    const confirmed = name === 'the confirmation'
    assert.equal(all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed').length, confirmed ? 0 : 1, name)
    assert.deepEqual(went, confirmed ? [{ to: '/login' }] : [], name)
  }
})

test('closing the "Salir" notice hands focus back to what opened it, or to what stands in for it', async () => {
  const focused: string[] = []
  const node = (name: string, drawn: () => boolean) => ({ getClientRects: () => (drawn() ? [1] : []), focus: () => void focused.push(name) })
  let menuOpen = true
  const more = node('Más', () => true)
  const avatar = node('avatar', () => true)
  const menu = { contains: () => false, parentElement: { querySelectorAll: () => [more] } }
  const row = { ...node('Salir in the sheet', () => menuOpen), closest: () => menu }
  const rail = { ...node('Salir in the rail', () => true), closest: () => null }
  const body = { closest: () => null }
  const document = { activeElement: null as unknown, body, querySelector: () => avatar }
  Object.assign(globalThis, { document })
  const react = reactFakes()
  const { ShellFrame } = await load('src/components/shell.tsx', ['ShellFrame'], {
    ...react.fakes,
    useRouter: () => ({ invalidate: async () => {} }),
    useNavigate: () => () => {},
    useNotifications: () => ({ items: [], unseen: 0 }),
    logout: async () => Promise.reject(new Error('network')),
    Topbar: 'topbar',
    useT: i18n('es'),
  })
  const view = react.mount<any>(() => ShellFrame({ email: 'ana@example.com', restaurant: 'Alfa', role: 'host' }))
  for (const [from, open, expected] of [
    [rail, true, 'Salir in the rail'],
    [row, true, 'Salir in the sheet'],
    [row, false, 'Más'],
    [body, true, 'avatar'],
  ] as const) {
    document.activeElement = from
    menuOpen = true
    await all(view.current, (e) => e.type === 'topbar')[0].props.onLogout()
    menuOpen = open
    const notice = all(view.current, (e) => e.props['data-testid'] === 'sign-out-failed')[0]
    all(notice, (e) => e.type === 'button')[0].props.onClick()
    assert.equal(focused.at(-1), expected)
  }
  assert.equal(focused.length, 4)
})
