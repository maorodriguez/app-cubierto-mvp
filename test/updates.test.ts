import { test } from 'node:test'
import assert from 'node:assert/strict'
import { booking } from './booking-fixtures.ts'
import { all, find, i18n, load, reactFakes, text, type Element } from './load-component.ts'
import { msg, tr, type Locale } from '../src/i18n/core.ts'
import { en } from '../src/i18n/en/index.ts'
import { es } from '../src/i18n/es/index.ts'
import { DEFAULT_FILTERS, filterBookings } from '../src/lib/booking-filters.ts'
import { SURVEY_TTL_MS } from '../src/lib/surveys.ts'
import { PASSWORD_MIN } from '../src/server/tenant-users.ts'
import { UNDO_RELEASE_MINUTES } from '../src/lib/undo.ts'
import { ENTRIES, SECTIONS, type Entry } from '../src/lib/updates.ts'
import { THEMES } from '../src/themes/themes.ts'

async function screen(locale: Locale = 'en', entries: readonly Entry[] = ENTRIES) {
  const react = reactFakes()
  const { Updates } = await load('src/components/updates.tsx', ['Updates'], { ...react.fakes, useT: i18n(locale), Link: 'a', ENTRIES: entries })
  return react.mount<Element>(() => Updates())
}

const byId = (view: { current: Element }, id: string) => find(view.current, (e) => e.props['data-testid'] === id)!
const title = (view: { current: Element }) => text(find(view.current, (e) => e.type === 'h2'))
const titles = (section: string, locale: Locale = 'en') => ENTRIES.filter((e) => e.section === section).map((e) => tr(locale, msg(e.titleKey)))
const count = (section: string) => ENTRIES.filter((e) => e.section === section).length
const card = (view: { current: Element }, id: string) => byId(view, `updates-card-${id}`)
const live = (view: { current: Element }) => find(view.current, (e) => e.props['aria-live'] === 'polite')!
// What React compares to keep a node mounted: type, key and position of the live container and of each of its ancestors.
const mountPath = (node: unknown): unknown[] | undefined => {
  if (Array.isArray(node)) {
    for (const [i, child] of node.entries()) {
      const rest = mountPath(child)
      if (rest) return [i, ...rest]
    }
    return undefined
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const e = node as Element
  const rest = e.props['aria-live'] === 'polite' ? [] : mountPath(e.props.children)
  return rest && [e.type, e.props.key, ...rest]
}
const press = (view: { current: Element }, key: string, mods: object = {}) => {
  let prevented = false
  byId(view, 'updates-slide').props.onKeyDown({ key, preventDefault: () => (prevented = true), ...mods })
  return prevented
}

test('entries have unique ids and belong to one of the three sections', () => {
  assert.equal(new Set(ENTRIES.map((e) => e.id)).size, ENTRIES.length)
  assert.deepEqual(SECTIONS.map((s) => s.id), ['new', 'improved', 'other_services'])
  assert.ok(ENTRIES.every((e) => SECTIONS.some((s) => s.id === e.section)))
})

test('three cards in order, each with the total of its section, which reading does not change', async () => {
  const [added, better, outside] = SECTIONS.map((s) => count(s.id))
  for (const [locale, group, counts] of [
    ['en', 'Update sections', [`What's new${added} updates✓`, `Improvements${better} updates✓`, `Other services and integrations${outside} updates✓`]],
    ['es', 'Secciones de novedades', [`Lo nuevo${added} novedades✓`, `Lo mejorado${better} novedades✓`, `Otros servicios e integraciones${outside} novedades✓`]],
  ] as const) {
    const view = await screen(locale)
    const cards = () => SECTIONS.map((s) => text(card(view, s.id)))
    assert.ok(find(view.current, (e) => e.props.role === 'group' && e.props['aria-label'] === group))
    assert.deepEqual(cards(), counts)
    for (let i = 0; i < added; i++) byId(view, 'updates-next').props.onClick()
    assert.deepEqual(cards(), counts)
  }
  assert.match(text(card(await screen('en', ENTRIES.slice(0, 1)), 'new')), /1 update✓/)
  assert.match(text(card(await screen('es', ENTRIES.slice(0, 1)), 'new')), /1 novedad✓/)
})

test('opens on the first slide of "What\'s new"; another card starts over and the current one keeps the slide', async () => {
  const view = await screen()
  assert.equal(title(view), titles('new')[0])
  byId(view, 'updates-next').props.onClick()
  byId(view, 'updates-next').props.onClick()
  card(view, 'new').props.onClick()
  assert.equal(title(view), titles('new')[2])
  card(view, 'improved').props.onClick()
  assert.equal(title(view), titles('improved')[0])
  assert.deepEqual(SECTIONS.map((s) => card(view, s.id).props['aria-pressed']), [false, true, false])
})

test('a slide is position, dots, one h2 and text, with no media and no h1', async () => {
  const view = await screen()
  byId(view, 'updates-next').props.onClick()
  assert.equal(all(view.current, (e) => e.props['data-testid'] === 'updates-dot').length, count('new'))
  assert.equal(all(view.current, (e) => e.type === 'h2').length, 1)
  assert.equal(all(view.current, (e) => ['img', 'video', 'h1'].includes(e.type as string)).length, 0)
  assert.equal(text(find(live(view), (e) => e.type === 'p')), `2 of ${count('new')}`)
  const spanish = await screen('es')
  byId(spanish, 'updates-next').props.onClick()
  assert.equal(text(find(live(spanish), (e) => e.type === 'p')), `2 de ${count('new')}`)
})

test('the ends do not wrap: the unavailable button keeps focus with aria-disabled', async () => {
  const view = await screen()
  const prev = () => byId(view, 'updates-prev').props
  const next = () => byId(view, 'updates-next').props
  assert.deepEqual([prev()['aria-disabled'], next()['aria-disabled'], prev().disabled, next().disabled], [true, false, undefined, undefined])
  prev().onClick()
  assert.equal(title(view), titles('new')[0])
  for (let i = 0; i <= count('new'); i++) next().onClick()
  assert.equal(title(view), titles('new').at(-1))
  assert.deepEqual([prev()['aria-disabled'], next()['aria-disabled']], [false, true])
  prev().onClick()
  assert.equal(title(view), titles('new').at(-2))
})

test('keys: arrows, Home and End; handled without moving at the ends; modifiers and other keys ignored', async () => {
  const view = await screen()
  const at = () => titles('new').indexOf(title(view))
  const end = count('new') - 1
  assert.deepEqual([press(view, 'ArrowLeft'), at()], [true, 0])
  assert.deepEqual([press(view, 'Home'), at()], [true, 0])
  assert.deepEqual([press(view, 'ArrowRight'), at()], [true, 1])
  assert.deepEqual([press(view, 'End'), at()], [true, end])
  assert.deepEqual([press(view, 'ArrowRight'), at()], [true, end])
  assert.deepEqual([press(view, 'End'), at()], [true, end])
  assert.deepEqual([press(view, 'ArrowLeft'), at()], [true, end - 1])
  for (const mod of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) assert.deepEqual([press(view, 'Home', { [mod]: true }), at()], [false, end - 1])
  assert.deepEqual([press(view, 'Tab'), press(view, 'ArrowDown'), at()], [false, false, end - 1])
  assert.deepEqual([press(view, 'Home'), at()], [true, 0])
})

test('screen readers: a named region and one atomic live container without the controls', async () => {
  const view = await screen()
  assert.equal(byId(view, 'updates-slide').props['aria-label'], "What's new")
  assert.equal(live(view).props['aria-atomic'], 'true')
  const mounted = mountPath(view.current)
  byId(view, 'updates-next').props.onClick()
  assert.deepEqual(mountPath(view.current), mounted)
  assert.equal(all(live(view), (e) => e.type === 'button' || e.props['data-testid'] === 'updates-dot').length, 0)
  assert.equal(text(live(view)), `2 of ${count('new')}${titles('new')[1]}${tr('en', msg(ENTRIES[1].textKey))}`)
})

test('a one-entry section has only its title and text, and the keys do nothing', async () => {
  const view = await screen('en', ENTRIES.slice(0, 1))
  assert.equal(title(view), titles('new')[0])
  assert.equal(all(view.current, (e) => ['updates-dot', 'updates-prev', 'updates-next'].includes(e.props['data-testid'])).length, 0)
  assert.equal(text(live(view)), `${titles('new')[0]}${tr('en', msg(ENTRIES[0].textKey))}`)
  assert.equal(press(view, 'ArrowRight'), false)
})

test('an empty section shows its sentence and one link to Reservations', async () => {
  const check = (view: { current: Element }, sentence: string) => {
    const slide = byId(view, 'updates-slide')
    assert.equal(text(find(slide, (e) => e.type === 'p')), sentence)
    assert.deepEqual(all(slide, (e) => e.type === 'a').map((e) => e.props.to), ['/reservations'])
    assert.equal(all(slide, (e) => e.type === 'button' || e.type === 'h2').length, 0)
  }
  const view = await screen()
  card(view, 'other_services').props.onClick()
  check(view, 'There are no integrations with other services yet.')
  const emptied = await screen('en', ENTRIES.filter((e) => e.section !== 'improved'))
  card(emptied, 'improved').props.onClick()
  check(emptied, 'There are no updates in this section yet.')
  const spanish = await screen('es')
  card(spanish, 'other_services').props.onClick()
  check(spanish, 'Todavía no hay integraciones con otros servicios.')
  const spanishEmptied = await screen('es', ENTRIES.filter((e) => e.section !== 'improved'))
  card(spanishEmptied, 'improved').props.onClick()
  check(spanishEmptied, 'Todavía no hay novedades en esta sección.')
})

const classes = (e: Element) => String(e.props.className).split(' ')

test('the entries keep their order, each with its own title and text in both languages', () => {
  assert.deepEqual(
    ENTRIES.map((e) => `${e.section}/${e.id}`),
    [
      ...['surveys', 'public_page', 'qr_metrics', 'own_password', 'events', 'sessions', 'timeline', 'blacklist', 'tags', 'csv_export', 'capacity_limits', 'schedule_exceptions', 'metrics', 'language_appearance'].map((id) => `new/${id}`),
      ...['walk_in_picker', 'panel', 'metrics_csv', 'last_change', 'search_vip', 'table_cancelled', 'blacklist_count', 'stale_actions', 'move_table', 'block_ranges', 'rotation_rules', 'zone_hours', 'undo'].map((id) => `improved/${id}`),
    ],
  )
  for (const locale of ['es', 'en'] as const) {
    const texts = ENTRIES.flatMap((e) => [tr(locale, msg(e.titleKey)), tr(locale, msg(e.textKey))])
    assert.equal(new Set(texts).size, ENTRIES.length * 2)
    assert.ok(ENTRIES.every((e) => !tr(locale, msg(e.titleKey)).endsWith('.')))
  }
})

test('each entry takes its title and text from the keys named after its id', () => {
  // A title borrowed from another entry would still be unique on screen and pass every other check.
  for (const { id, titleKey, textKey } of ENTRIES) {
    const name = id.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())
    assert.deepEqual([titleKey, textKey], [`updates.${name}.title`, `updates.${name}.text`], id)
  }
})

test('each section opens on the first entry of the latest batch', async () => {
  for (const [locale, added, better] of [
    ['es', 'Encuestas a tus clientes', 'Sentar un walk-in más rápido'],
    ['en', 'Customer surveys', 'Faster walk-ins'],
  ] as const) {
    const view = await screen(locale)
    assert.equal(title(view), added)
    card(view, 'improved').props.onClick()
    assert.equal(title(view), better)
  }
})

test('the texts stay slide-sized and plain', () => {
  // shortcut: 220 is just above the longest text the owner approved (216); raise it if a longer one is approved.
  for (const locale of ['es', 'en'] as const)
    for (const e of ENTRIES) {
      const [heading, body] = [tr(locale, msg(e.titleKey)), tr(locale, msg(e.textKey))]
      assert.ok(heading.length <= 40 && body.length <= 220, `${locale} ${e.id}: too long`)
      assert.doesNotMatch(heading + body, /[—–!]/, `${locale} ${e.id}`)
    }
})

test('no updates text calls customers "usuarios" or "users"', () => {
  for (const texts of [es, en]) {
    const wrong = Object.entries(texts).filter(([key, value]) => key.startsWith('updates.') && /usuario|\busers?\b/i.test(value))
    assert.deepEqual(wrong, [])
  }
})

test('the word the VIP search entry tells people to type finds VIP bookings', () => {
  const guest = (vip: boolean) => booking({ customer: { id: 1, name: 'Ana Pétest', countryCode: '+57', phone: '3001234567', vip, blocked: false } })
  const items = [guest(true), guest(false)]
  for (const locale of ['es', 'en'] as const) {
    const typed = tr(locale, msg('updates.searchVip.text')).match(/[«"]([^»"]+)[»"]/)![1]
    assert.deepEqual(filterBookings(items, { ...DEFAULT_FILTERS, q: typed }).map((b) => b.id), [items[0].id], locale)
  }
})

test('the texts name screens and buttons as the interface labels them', () => {
  // A renamed label must not leave an entry pointing at a name that is no longer on screen.
  const cited = {
    surveys: ['survey.action', 'nav.reservations', 'nav.surveys'],
    public_page: ['nav.settings', 'settings.tab.information', 'settings.public.title'],
    qr_metrics: ['nav.metrics', 'metrics.tab.qr'],
    own_password: ['recovery.reset.submit'],
    events: ['nav.events', 'events.upcoming'],
    sessions: ['nav.settings', 'settings.tab.sessions'],
    walk_in_picker: ['nav.reservations', 'reservations.view.map', 'reservations.view.timeline', 'reservations.walkInPlus'],
    panel: ['nav.reservations', 'reservations.view.map', 'reservations.statusPlural.seated', 'reservations.statusPlural.finished'],
    metrics_csv: ['nav.metrics', 'nav.customers', 'export.action'],
    last_change: ['nav.settings', 'settings.tab.information', 'settings.lastChange'],
    search_vip: ['nav.reservations', 'reservations.view.map', 'reservations.view.list', 'reservations.view.timeline'],
    table_cancelled: ['nav.reservations', 'reservations.view.map'],
    blacklist_count: ['nav.customers', 'customers.summary.blocked'],
    stale_actions: ['reservations.action.moveTable', 'reservations.action.undo'],
    timeline: ['nav.reservations', 'reservations.view.timeline'],
    blacklist: ['nav.customers'],
    tags: ['nav.customers'],
    csv_export: ['export.action', 'nav.customers'],
    capacity_limits: ['nav.settings', 'settings.tab.information'],
    schedule_exceptions: ['nav.settings', 'settings.tab.information'],
    metrics: ['nav.metrics'],
    language_appearance: ['shell.more'],
    block_ranges: ['floor.blockSchedule'],
    rotation_rules: ['nav.settings', 'settings.tab.information'],
    zone_hours: ['nav.settings', 'settings.tab.information'],
    undo: ['reservations.statusPlural.upcoming'],
  } as const
  for (const locale of ['es', 'en'] as const)
    for (const [id, keys] of Object.entries(cited)) {
      const body = tr(locale, msg(ENTRIES.find((e) => e.id === id)!.textKey))
      for (const key of keys) assert.ok(body.includes(tr(locale, msg(key))), `${locale} ${id}: ${key}`)
    }
})

test('the sentences that set a limit or say where to go stay in their entry', () => {
  // The label check alone misses these: "Events" opens another sentence, and the other two cite no label.
  for (const [locale, key, sentence] of [
    ['es', 'updates.events.text', 'Los eventos no cambian las reservas ni la disponibilidad.'],
    ['en', 'updates.events.text', 'Events do not change bookings or availability.'],
    ['es', 'updates.events.text', 'Está en Eventos.'],
    ['en', 'updates.events.text', 'It is in Events.'],
    ['es', 'updates.walkInPicker.text', 'Solo para hoy.'],
    ['en', 'updates.walkInPicker.text', 'Today only.'],
    ['es', 'updates.surveys.text', 'Cubierto no lo envía.'],
    ['en', 'updates.surveys.text', 'Cubierto does not send it.'],
    ['es', 'updates.publicPage.text', 'No toma reservas.'],
    ['en', 'updates.publicPage.text', 'It takes no bookings.'],
    ['es', 'updates.qrMetrics.text', 'Solo se cuentan con la página encendida.'],
    ['en', 'updates.qrMetrics.text', 'They count only while the page is on.'],
    ['es', 'updates.surveys.text', 'Con Encuesta, en Reservas,'],
    ['en', 'updates.surveys.text', 'With Survey, in Reservations,'],
    ['es', 'updates.publicPage.text', 'solo los datos que hayas llenado'],
    ['en', 'updates.publicPage.text', 'only the details you have filled in'],
    ['es', 'updates.qrMetrics.text', 'El código QR de tu página pública está disponible si la dirección web de la app lo permite.'],
    ['en', 'updates.qrMetrics.text', "The QR code of your public page is available if the app's web address allows it."],
    ['es', 'updates.ownPassword.text', 'Cambia la tuya en el menú de perfil'],
    ['en', 'updates.ownPassword.text', 'Change yours in the profile menu'],
    ['es', 'updates.ownPassword.text', 'dos veces la nueva'],
    ['en', 'updates.ownPassword.text', 'the new one twice'],
  ] as const)
    assert.ok(tr(locale, msg(key)).includes(sentence), `${locale} ${key}: ${sentence}`)
})

test('the undo entry says that an undone seated walk-in is deleted', () => {
  // Not "released": undoing a released walk-in seats it again (src/lib/undo.ts).
  assert.ok(tr('es', msg('updates.undo.text')).endsWith('Un walk-in sentado que se deshace se borra.'))
  assert.ok(tr('en', msg('updates.undo.text')).endsWith('A seated walk-in that is undone is deleted.'))
})

test('the numbers in the texts match the app', () => {
  assert.equal(SURVEY_TTL_MS, 7 * 24 * 60 * 60_000)
  assert.ok(tr('es', msg('updates.surveys.text')).includes('en 7 días'))
  assert.ok(tr('en', msg('updates.surveys.text')).includes('in 7 days'))
  assert.ok(tr('es', msg('updates.ownPassword.text')).includes(`${PASSWORD_MIN} caracteres`))
  assert.ok(tr('en', msg('updates.ownPassword.text')).includes(`${PASSWORD_MIN} characters`))
  assert.equal(THEMES.length, 4)
  assert.ok(tr('es', msg('updates.languageAppearance.text')).includes('cuatro temas'))
  assert.ok(tr('en', msg('updates.languageAppearance.text')).includes('four themes'))
  assert.ok(tr('es', msg('updates.undo.text')).includes(`${UNDO_RELEASE_MINUTES} minutos`))
  assert.ok(tr('en', msg('updates.undo.text')).includes(`${UNDO_RELEASE_MINUTES} minutes`))
})

test('the chosen card and the current dot differ by more than color', async () => {
  const view = await screen()
  card(view, 'improved').props.onClick()
  const marks = SECTIONS.map((s) => find(card(view, s.id), (e) => e.props['aria-hidden'] === 'true')!)
  assert.deepEqual(marks.map((m) => classes(m).includes('invisible')), [true, false, true])
  const weights = SECTIONS.map((s) => classes(find(card(view, s.id), (e) => e.type === 'span')!.props.children[0]).join(' '))
  assert.equal(new Set(weights).size, 1)

  byId(view, 'updates-next').props.onClick()
  const dots = all(view.current, (e) => e.props['data-testid'] === 'updates-dot')
  assert.deepEqual(dots.map((d) => classes(d).includes('w-6')), Array.from({ length: count('improved') }, (_, i) => i === 1))
  const row = find(view.current, (e) => e.props['aria-hidden'] === 'true' && classes(e).includes('flex-wrap'))!
  assert.equal(all(row, (e) => e.props['data-testid'] === 'updates-dot').length, count('improved'))
})

test('controls come before the text, look unavailable when they are, and only one action is filled', async () => {
  const view = await screen()
  const order = all(view.current, (e) => e.props['data-testid'] === 'updates-prev' || e.props['data-testid'] === 'updates-next' || e.props['aria-live'] === 'polite')
  assert.deepEqual(order.map((e) => e.props['data-testid'] ?? 'text'), ['updates-prev', 'updates-next', 'text'])
  assert.deepEqual(order.slice(0, 2).map(text), ['Previous', 'Next'])
  for (const button of order.slice(0, 2)) {
    assert.ok(classes(button).includes('aria-disabled:opacity-60'))
    assert.ok(classes(button).includes('touch-target'))
    assert.ok(!classes(button).some((c) => c.startsWith('disabled:')))
  }
  // The unavailable "Previous" cancels its hover; the filled "Next" has none to cancel.
  assert.ok(classes(order[0]).includes('aria-disabled:hover:bg-ink/5'))
  assert.ok(!classes(order[1]).some((c) => c.includes('hover:')))
  // A row that wraps: a button never shrinks below its label when text is large.
  const row = find(view.current, (e) => e.type === 'div' && !!e.props.children?.includes?.(order[0]))!
  assert.ok(classes(row).includes('flex-wrap'))
  assert.ok(classes(live(view)).includes('break-words'))
  const filled = () => all(byId(view, 'updates-slide'), (e) => classes(e).includes('bg-primary') && classes(e).includes('text-on-primary'))
  assert.deepEqual(filled().map(text), ['Next'])
  card(view, 'other_services').props.onClick()
  assert.equal(filled().length, 1)
  assert.equal(press(view, 'ArrowRight'), false)
  assert.equal(byId(view, 'updates-slide').props['aria-label'], 'Other services and integrations')
})

test('the route shows the screen to the admin only and loads no data of its own', async () => {
  const Updates = () => null
  const { Route } = await load('src/routes/_app.updates.tsx', ['Route'], { Updates, createFileRoute: () => (options: unknown) => options, redirect: (to: unknown) => to })
  assert.equal(Route.component, Updates)
  assert.equal(Route.loader, undefined)
  const visit = (role: string) => () => Route.beforeLoad({ context: { user: { role } } })
  assert.doesNotThrow(visit('admin'))
  assert.throws(visit('host'), { to: '/reservations' })
})
