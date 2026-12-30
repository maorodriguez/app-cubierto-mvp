import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, notFound } from '@tanstack/react-router'
import { all, expand, fakes, find, i18n, idle, load, reactFakes, render, text, type Element } from './load-component.ts'
import { msg } from '../src/i18n/core.ts'
import { booking, walkin } from './booking-fixtures.ts'
import { card } from './survey-card-harness.ts'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const flush = () => new Promise((r) => setImmediate(r))
const byId = (tree: unknown, id: string) => find(tree, (e) => e.props['data-testid'] === id)
const MINUTE = 60_000
const finished = (ago: number, over = {}) => booking({ status: BookingStatus.finished, finishedAt: Date.now() - ago * MINUTE, ...over })

const ARRIVED = () => [booking({ status: BookingStatus.seated, seatedAt: 1 }), finished(5), finished(11), finished(3 * 24 * 60)]
const NOT_ARRIVED = () => [booking(), booking({ status: BookingStatus.cancelled }), walkin(), walkin({ status: BookingStatus.finished, finishedAt: Date.now() - 5 * MINUTE })]

test('the card offers "Encuesta" on reservations that arrived, however long ago, and on nothing else', async () => {
  const card = (b: unknown) => {
    let asked = 0
    return render('src/components/reservations/reservation-card.tsx', 'ReservationCard', { booking: b, canSeat: true, busy: false, onSurvey: () => asked++ }).then((view) => ({ view, asked: () => asked }))
  }
  for (const b of ARRIVED()) {
    const { view, asked } = await card(b)
    const button = byId(view, `survey-${b.id}`)!
    assert.equal(text(button), 'Survey', `${b.status} ${b.finishedAt}`)
    button.props.onClick()
    assert.equal(asked(), 1)
  }
  for (const b of NOT_ARRIVED()) assert.equal(byId((await card(b)).view, `survey-${b.id}`), undefined, `${b.type} ${b.status}`)
})

test('the List offers it in the "…" menu, also on rows finished long ago, without "Deshacer" there', async (ctx) => {
  const react = reactFakes()
  const asked: number[] = []
  const { BookingList } = await load('src/components/reservations/booking-list.tsx', ['BookingList'], fakes({ ...react.fakes, useDismiss: () => {} }))
  for (const [index, b] of [...ARRIVED(), ...NOT_ARRIVED().slice(1)].entries()) {
    const view = react.mount<any>(() => expand(BookingList({ items: [b], zones: [], today: '2026-10-19', date: '2026-10-19', now: Date.now, actions: idle, filters: DEFAULT_FILTERS, onFilters: () => {}, onSurvey: (x: { id: number }) => asked.push(x.id) })))
    ctx.after(() => view.unmount())
    const menu = () => find(view.current, (e) => e.props['aria-haspopup'] === 'menu')
    const arrived = index < 4
    if (!arrived) {
      // A cancelled row and a walk-in finished 5 minutes ago (it keeps its undo, and nothing else).
      if (menu()) menu()!.props.onClick()
      assert.equal(byId(view.current, `survey-${b.id}`), undefined, `${b.type} ${b.status}`)
    } else {
      menu()!.props.onClick()
      const undo = byId(view.current, `undo-${b.id}`)
      if (b.status === BookingStatus.finished) assert.equal(!!undo, Date.now() - b.finishedAt! <= 10 * MINUTE)
      byId(view.current, `survey-${b.id}`)!.props.onClick()
      assert.equal(asked.at(-1), b.id)
    }
  }
  assert.equal(asked.length, 4)
})

async function dialog(answers: unknown[], create: (data: unknown) => unknown = () => ({ ok: true, path: '/r/casa/survey/tok', expiresAt: 0, publicAddress: { available: false } }), copy = async (_: string) => {}, opener: object | null = null) {
  const react = reactFakes()
  const calls: unknown[] = []
  const state = { closed: 0 }
  const keydown = new Set<(e: object) => void>()
  ;(globalThis as any).document = { activeElement: opener, addEventListener: (_: string, f: (e: object) => void) => keydown.add(f), removeEventListener: (_: string, f: (e: object) => void) => keydown.delete(f) }
  ;(globalThis as any).window = { location: { origin: 'https://app.test' } }
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: copy } }, configurable: true })
  const { SurveyDialog } = await load('src/components/surveys/survey-dialog.tsx', ['SurveyDialog'], {
    ...react.fakes,
    useT: i18n('es'),
    useModalFocus: () => {},
    getSurveyLink: async () => {
      const next = answers.length > 1 ? answers.shift() : answers[0]
      if (next instanceof Error) throw next
      return next
    },
    createSurveyLink: async ({ data }: { data: unknown }) => (calls.push(data), create(data)),
  })
  const b = booking({ id: 9, status: BookingStatus.finished })
  const onClose = () => void state.closed++
  const view = react.mount<any>(() => expand(SurveyDialog({ booking: b, onClose })))
  await flush()
  const press = async (id: string) => (byId(view.current, id)!.props.onClick(), flush())
  const escape = () => keydown.forEach((f) => f({ key: 'Escape', stopPropagation() {} }))
  // Returns whether the press was cancelled, which is what keeps the focus inside.
  const backdrop = () => {
    let cancelled = false
    const target = {}
    find(view.current, (e) => 'onMouseDown' in e.props)!.props.onMouseDown({ target, currentTarget: target, preventDefault: () => (cancelled = true) })
    return cancelled
  }
  const closeButton = () => find(view.current, (e) => e.props['aria-label'] === 'Cerrar')!
  return { view, calls, state, press, escape, backdrop, closeButton, get: (id: string) => byId(view.current, id), says: () => text(byId(view.current, 'survey-dialog')) }
}
const info = (link: object) => ({ ok: true, link, timezone: 'America/Bogota' })
const at = Date.UTC(2026, 9, 26, 17, 0)

test('the dialog creates the link once, shows it with the browser origin and copies it', async () => {
  const copied: string[] = []
  const d = await dialog([info({ state: 'none' })], undefined, async (s) => void copied.push(s))
  assert.match(d.says(), /todavía no tiene enlace/)
  await d.press('survey-create')
  assert.deepEqual(d.calls, [{ bookingId: 9, seen: null }])
  assert.equal(d.get('survey-link')!.props.value, 'https://app.test/r/casa/survey/tok')
  assert.equal(d.get('survey-create'), undefined)
  await d.press('survey-copy')
  assert.deepEqual(copied, ['https://app.test/r/casa/survey/tok'])
  assert.equal(text(d.get('survey-copy-status')), 'Enlace copiado')
})

test('a clipboard that fails says so and leaves the link to select', async () => {
  const d = await dialog([info({ state: 'none' })], undefined, async () => Promise.reject(new Error('denied')))
  await d.press('survey-create')
  await d.press('survey-copy')
  assert.match(text(d.get('survey-copy-status')), /No se pudo copiar/)
  assert.equal(d.get('survey-link')!.props.readOnly, true)
})

test('a working or expired link asks to confirm before replacing it, and names the one it saw', async () => {
  for (const state of ['active', 'expired']) {
    const d = await dialog([info({ state, createdAt: 77, expiresAt: at })])
    assert.ok(d.says().includes(`el ${at}.`), 'the expiry is shown (the harness formats a date as its number)')
    await d.press('survey-replace')
    assert.match(d.says(), /dejará de funcionar/)
    assert.deepEqual(d.calls, [])
    await d.press('survey-replace-confirm')
    assert.deepEqual(d.calls, [{ bookingId: 9, seen: 77 }])
  }
})

test('answered, refused and failed: what each says, with retry only for the failure', async () => {
  const answered = await dialog([info({ state: 'answered', createdAt: 1, expiresAt: 2 })])
  assert.match(answered.says(), /ya respondió/)
  assert.equal(answered.get('survey-create') ?? answered.get('survey-replace'), undefined)

  const refused = await dialog([{ ok: false, error: { key: 'survey.error.booking' }, timezone: 'America/Bogota' }])
  assert.match(refused.says(), /solo para reservas que ya llegaron/)

  const failed = await dialog([new Error('network'), info({ state: 'none' })])
  assert.match(failed.says(), /No se pudo cargar/)
  await failed.press('survey-retry')
  assert.ok(failed.get('survey-create'))

  // Another device made one meanwhile: the message stays and the dialog shows the new state.
  const raced = await dialog([info({ state: 'none' }), info({ state: 'active', createdAt: 5, expiresAt: at })], () => ({ ok: false, error: { key: 'survey.error.changed' } }))
  await raced.press('survey-create')
  assert.match(text(raced.get('survey-error')), /Ya existe otro enlace/)
  assert.ok(raced.get('survey-replace'))
})

test('a refusal that the dialog then reads again is said once', async () => {
  const gone = { ok: false, error: { key: 'survey.error.booking' } }
  const d = await dialog([info({ state: 'none' }), { ...gone, timezone: 'America/Bogota' }], () => gone)
  await d.press('survey-create')
  assert.equal(d.says().split(i18n('es')().t('survey.error.booking')).length - 1, 1)
  assert.equal(text(d.get('survey-error')), i18n('es')().t('survey.error.booking'))
})

test('a refusal followed by a different one says both', async () => {
  const refusal = (key: string) => ({ ok: false, error: { key } })
  const d = await dialog([info({ state: 'none' }), { ...refusal('survey.error.booking'), timezone: 'America/Bogota' }], () => refusal('survey.error.changed'))
  await d.press('survey-create')
  assert.equal(text(d.get('survey-error')), i18n('es')().t('survey.error.changed'))
  assert.ok(d.says().includes(i18n('es')().t('survey.error.booking')))
})

test('a fresh link stays through Escape and the backdrop; the close button closes it', async () => {
  const d = await dialog([info({ state: 'none' })])
  await d.press('survey-create')
  assert.equal(d.backdrop(), true)
  assert.equal(d.state.closed, 0, 'the backdrop closed a fresh link')
  d.escape()
  assert.equal(d.state.closed, 0, 'Escape closed a fresh link')
  d.closeButton().props.onClick()
  assert.equal(d.state.closed, 1)
})

test('without a fresh link, Escape, the backdrop and the close button close the dialog', async () => {
  const link = { createdAt: 77, expiresAt: at }
  for (const [name, answer] of [
    ['none', info({ state: 'none' })],
    ['active', info({ state: 'active', ...link })],
    ['expired', info({ state: 'expired', ...link })],
    ['answered', info({ state: 'answered', ...link })],
    ['refused', { ok: false, error: { key: 'survey.error.booking' }, timezone: 'America/Bogota' }],
    ['failed', new Error('network')],
  ] as const) {
    const d = await dialog([answer])
    d.escape()
    assert.equal(d.state.closed, 1, `Escape: ${name}`)
    d.backdrop()
    assert.equal(d.state.closed, 2, `backdrop: ${name}`)
    d.closeButton().props.onClick()
    assert.equal(d.state.closed, 3, `close button: ${name}`)
  }
  const asking = await dialog([info({ state: 'active', ...link })])
  await asking.press('survey-replace')
  asking.escape()
  assert.equal(asking.state.closed, 1, 'Escape: replace question')
})

test('while the link is being created, neither Escape, the backdrop nor the close button closes the dialog', async () => {
  const d = await dialog([info({ state: 'none' })], () => new Promise(() => {}))
  await d.press('survey-create')
  d.escape()
  d.backdrop()
  assert.equal(d.state.closed, 0)
  assert.equal(d.closeButton().props.disabled, true)
})

test('Tab stays inside the dialog: it wraps at both ends and nowhere else', async () => {
  const d = await dialog([info({ state: 'none' })])
  const focused: string[] = []
  const item = (name: string) => ({ focus: () => void focused.push(name) })
  const [first, middle, last] = [item('first'), item('middle'), item('last')]
  let items = [first, middle, last]
  const node = { querySelectorAll: () => items }
  find(d.view.current, (e) => e.props.role === 'dialog')!.props.ref.current = node
  // What the press does: whether the browser's own move is cancelled, and where the focus is sent.
  const press = (from: object, shiftKey = false, key = 'Tab') => {
    ;(globalThis as any).document.activeElement = from
    let cancelled = false
    find(d.view.current, (e) => 'onKeyDown' in e.props)!.props.onKeyDown({ key, shiftKey, preventDefault: () => (cancelled = true) })
    return [cancelled, ...focused.splice(0)]
  }
  assert.deepEqual(press(last), [true, 'first'])
  assert.deepEqual(press(first, true), [true, 'last'])
  assert.deepEqual(press(node, true), [true, 'last'])
  for (const [from, shift] of [[first, false], [middle, false], [middle, true], [last, true]] as const) assert.deepEqual(press(from, shift), [false])
  assert.deepEqual(press(last, false, 'Enter'), [false])
  items = [] // everything is disabled while the link is being created
  assert.deepEqual(press(node), [true])
})

test('closing gives the focus back to what opened the dialog', async () => {
  let focused = 0
  const d = await dialog([info({ state: 'none' })], undefined, undefined, { focus: () => focused++ })
  assert.equal(focused, 0)
  d.view.unmount()
  assert.equal(focused, 1)
})

test('a create whose answer is lost reads the link again, so the next press names the one that is there', async () => {
  const d = await dialog([info({ state: 'none' }), info({ state: 'active', createdAt: 5, expiresAt: at })], () => {
    throw new Error('network')
  })
  await d.press('survey-create')
  assert.equal(text(d.get('survey-error')), i18n('es')().t('settings.failed'))
  assert.equal(d.get('survey-create'), undefined)
  await d.press('survey-replace')
  await d.press('survey-replace-confirm')
  assert.deepEqual(d.calls, [{ bookingId: 9, seen: null }, { bookingId: 9, seen: 5 }])
})

async function page(answer: object) {
  const { PublicRefusal } = await load('src/components/public-refusal.tsx', ['PublicRefusal'], { useT: i18n('es') })
  return render('src/components/surveys/survey-page.tsx', 'SurveyPage', { answer, slug: 'casa', token: 'tok' }, { useT: i18n('es'), PublicRefusal })
}

test('used and expired: the name and one sentence, no form, button or link', async () => {
  for (const [state, sentence] of [['used', 'Ya respondiste esta encuesta'], ['expired', 'Este enlace venció']]) {
    const view = await page({ state, name: 'Casa' })
    assert.equal(text(view), `Casa${sentence}`)
    assert.equal(find(view, (e) => ['form', 'button', 'a'].includes(e.type as string)), undefined)
  }
})

test('a refused survey link is one announced sentence, with no name, form, button or link', async () => {
  for (const [state, sentence] of [
    ['throttled', 'Demasiadas visitas seguidas. Inténtalo de nuevo en un minuto.'],
    ['unavailable', 'Restaurante no disponible temporalmente. Inténtalo más tarde'],
  ]) {
    const view = await page({ state })
    assert.equal(text(view), sentence)
    assert.ok(find(view, (e) => e.props.role === 'alert'), state)
    assert.equal(find(view, (e) => ['h1', 'form', 'button', 'a'].includes(e.type as string)), undefined)
  }
})

test('the form: four groups of five radios, the notice, a button disabled until the scripts run and no script sentence', async () => {
  const view = await page({ state: 'open', name: 'Casa' })
  const radios = all(view, (e) => e.type === 'input' && e.props.type === 'radio')
  assert.equal(radios.length, 20)
  assert.ok(radios.every((r) => r.props.checked === undefined && r.props.value !== undefined), 'uncontrolled: what was chosen before hydration stays')
  assert.deepEqual(all(view, (e) => e.type === 'legend').map(text), ['Comida', 'Ambiente', 'Experiencia', 'Servicio'])
  assert.equal(find(view, (e) => e.type === 'textarea')!.props.maxLength, 1000)
  assert.equal(find(view, (e) => e.type === 'button')!.props.disabled, true)
  assert.equal(find(view, (e) => e.type === 'form')!.props.method, 'post')
  assert.match(text(find(view, (e) => e.type === 'noscript')), /necesita JavaScript/)
  assert.match(text(view), /junto con tu reserva/)
})

test('sending: a missing rating takes the focus and sends nothing; each refusal keeps the form and says why', async () => {
  const react = reactFakes()
  const sent: unknown[] = []
  let answer: object | Error = { state: 'used' }
  const { SurveyPage } = await load('src/components/surveys/survey-page.tsx', ['SurveyPage'], {
    ...react.fakes,
    useT: i18n('es'),
    submitPublicSurvey: async ({ data }: { data: unknown }) => {
      sent.push(data)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  const view = react.mount<any>(() => expand(SurveyPage({ answer: { state: 'open', name: 'Casa' }, slug: 'casa', token: 'tok', src: 'qr' })))
  const values: Record<string, string> = { food: '5', ambience: '4', service: '3', comment: ' rico ' }
  const real = globalThis.FormData
  globalThis.FormData = class {
    get = (key: string) => values[key] ?? null
  } as unknown as typeof FormData
  const focused: string[] = []
  const form = { querySelector: (selector: string) => ({ focus: () => void focused.push(selector) }) }
  const submit = async () => {
    find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {}, currentTarget: form })
    await flush()
  }
  try {
    assert.equal(find(view.current, (e) => e.type === 'button')!.props.disabled, false, 'enabled once the scripts run')
    await submit()
    assert.deepEqual([sent, focused], [[], ['[name="experience"]']])
    assert.ok(byId(view.current, 'error-experience'))

    values.experience = '2'
    for (const [next, message] of [
      [{ state: 'used' }, 'Ya respondiste esta encuesta'],
      [{ state: 'expired' }, 'Este enlace venció'],
      [{ state: 'not-found' }, 'Este enlace ya no recibe respuestas.'],
      [{ state: 'throttled' }, 'Demasiados intentos seguidos. Inténtalo de nuevo en unos minutos.'],
      [{ state: 'unavailable' }, 'Restaurante no disponible temporalmente. Inténtalo más tarde'],
      [new Error('network'), 'No se pudo enviar. Inténtalo de nuevo.'],
    ] as const) {
      answer = next
      await submit()
      assert.equal(text(byId(view.current, 'survey-send-error')), message)
      assert.ok(find(view.current, (e: Element) => e.type === 'form'))
    }
    assert.deepEqual(sent[0], { slug: 'casa', token: 'tok', src: 'qr', food: 5, ambience: 4, experience: 2, service: 3, comment: ' rico ' })

    answer = { state: 'sent' }
    await submit()
    assert.equal(find(view.current, (e) => e.type === 'form'), undefined)
    assert.equal(text(byId(view.current, 'survey-thanks')), 'Gracias por tu respuesta.')
  } finally {
    globalThis.FormData = real
  }
})

test('the loaders answer "not found" for both addresses, and send no token when there is none', async () => {
  class NotFound {}
  const asked: unknown[] = []
  for (const [file, params, data] of [
    ['src/routes/_public.r.$slug.survey.$token.tsx', { slug: 'casa', token: 'tok' }, { slug: 'casa', token: 'tok' }],
    ['src/routes/_public.r.$slug.survey.index.tsx', { slug: 'casa' }, { slug: 'casa' }],
  ] as const) {
    let answer: object = { state: 'not-found' }
    const { Route } = await load(file, ['Route'], {
      createFileRoute: () => (options: object) => options,
      notFound: () => new NotFound(),
      getPublicSurvey: async (call: { data: unknown }) => (asked.push(call.data), answer),
      publicPageSearchSchema: {},
    })
    await assert.rejects(() => Route.loader({ params }), NotFound)
    assert.deepEqual(asked.at(-1), data)
    answer = { state: 'throttled' }
    assert.equal(await Route.loader({ params }), answer)
  }
})

const ANA = { name: 'Ana', countryCode: '+57', phone: '300 123 4567', email: null }

test('the card: "Llamar" and a plain WhatsApp link, and neither without a customer', async () => {
  const { link, view } = await card({ customer: ANA })
  assert.equal(link('Llamar').props.href, 'tel:+573001234567')
  const whatsapp = link('WhatsApp').props
  assert.deepEqual([whatsapp.href, whatsapp.target, whatsapp.rel], ['https://wa.me/573001234567', '_blank', 'noopener noreferrer'])
  assert.match(text(view.current), /Esperando respuesta.*N\/A/)
  assert.equal(all((await card({ customer: null, lapsed: true })).view.current, (e) => e.type === 'a').length, 0)
})

test('a comment that fails to save keeps what was typed and shows why', async () => {
  for (const [saved, shown] of [
    [() => Promise.reject(new Error('network')), 'survey-card-error'],
    [() => ({ ok: false, error: { key: 'survey.error.noteEmpty' }, fields: { text: { key: 'survey.error.noteEmpty' } } }), 'note-error'],
  ] as const) {
    const c = await card({}, saved)
    const box = () => find(c.view.current, (e) => e.type === 'textarea')!
    box().props.onChange({ target: { value: 'llamar mañana' } })
    find(c.view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
    await flush()
    assert.deepEqual(c.calls, [['add', { surveyId: 3, text: 'llamar mañana' }]])
    assert.equal(box().props.value, 'llamar mañana')
    assert.ok(byId(c.view.current, shown), shown)
    // A refused comment takes the focus back to its box; a lost answer leaves it where it was.
    assert.deepEqual(c.state.focused, shown === 'note-error' ? ['note-3'] : [])
  }
})

test('a status change sends the one it saw', async () => {
  const c = await card()
  byId(c.view.current, 'survey-status')!.props.onChange({ target: { value: 'replied' } })
  await flush()
  assert.deepEqual(c.calls, [['status', { id: 3, status: 'replied', seen: 'new' }]])
  assert.equal(c.state.reloads, 1)
})

// The real server router over the survey route files. A rewritten address is a 307 that the loader, which counts the visit, never sees.
test('the address without a token keeps any query and answers the counted not found; only the link drops what it does not know', async () => {
  Object.assign(globalThis, { self: globalThis }) // the router reads `self`, which Node does not have
  const root = createRootRoute()
  const asked: unknown[] = []
  const routes = []
  for (const file of readdirSync('src/routes').filter((f) => f.startsWith('_public.r.$slug.survey.'))) {
    const { Route } = await load<any>(`src/routes/${file}`, ['Route'], {
      createFileRoute: (path: string) => (options: object) => ({ ...options, path }),
      notFound,
      getPublicSurvey: async ({ data }: { data: unknown }) => (asked.push(data), { state: 'not-found' }),
    })
    const { path, caseSensitive, validateSearch, loader } = Route
    routes.push(createRoute({ getParentRoute: () => root, path: path.replace('/_public', ''), caseSensitive, validateSearch, loader }))
  }
  const routeTree = root.addChildren(routes)
  const open = async (address: string) => {
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [address] }), isServer: true, origin: 'http://localhost' } as any)
    asked.length = 0
    await router.load()
    const result = (router as any)._serverResult // what the server answers with
    return [result.type === 'redirect' ? result.redirect.options.href : result.status, asked.length]
  }
  for (const address of ['/r/casa/survey', '/r/casa/survey?src=x', '/r/casa/survey?src=qr&src=x', '/r/nadie/survey?src=x'])
    assert.deepEqual(await open(address), [404, 1], address)
  assert.deepEqual(await open('/r/casa/survey/?src=x'), ['/r/casa/survey?src=x', 0]) // only the slash goes
  assert.deepEqual(await open('/r/casa/survey/tok?src=x'), ['/r/casa/survey/tok', 0])
  assert.deepEqual(await open('/r/casa/survey/tok?src=qr'), [404, 1])
})

test('a diner answering while the link is being replaced is told once', async () => {
  const d = await dialog([info({ state: 'active', createdAt: 1, expiresAt: at }), info({ state: 'answered', createdAt: 1, expiresAt: at })], () => ({ ok: false, error: msg('survey.error.answered') }))
  await d.press('survey-replace')
  await d.press('survey-replace-confirm')
  assert.equal(d.says().split('El comensal ya respondió esta encuesta.').length - 1, 1)
})

test('a replacement that failed for another reason still says the diner answered', async () => {
  const link = { createdAt: 1, expiresAt: at }
  const d = await dialog([info({ state: 'active', ...link }), info({ state: 'answered', ...link })], () => Promise.reject(new Error('network')))
  await d.press('survey-replace')
  await d.press('survey-replace-confirm')
  assert.match(d.says(), /El comensal ya respondió esta encuesta\./)
})
