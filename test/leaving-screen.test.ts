import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { all, expand, i18n, load, reactFakes, render, text } from './load-component.ts'

const { exportHref } = await load<any>('src/components/customers/export-link.tsx', ['exportHref'], {})

// Node picks the router's server build; the real router below needs the one the browser runs.
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec === '@tanstack/router-core/isServer' ? { ...ctx, conditions: ['browser', ...ctx.conditions] } : ctx),
})
// The little of a window its scroll handling reaches for.
Object.assign(globalThis, { self: globalThis, scrollTo: () => {}, document: { getElementById: () => null, querySelector: () => null } })

// Text typed in a filter bar reaches the URL after a pause: not once its screen, or its tab, has been left.

const bars = [
  { path: 'src/components/customers/customer-filters.tsx', name: 'CustomerFilterBar', tab: undefined, boxes: ['customer-q'] },
  { path: 'src/components/reservation-db/filters.tsx', name: 'RecordFilterBar', tab: 'bookings', boxes: ['record-q', 'record-min', 'record-max'] },
]

for (const bar of bars) {
  test(`${bar.name}: a text still waiting is dropped when the screen or the tab is left`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const otherTab = { pathname: '/customers', search: { view: bar.tab ? undefined : 'bookings' } }
    for (const [to, sent] of [[{ pathname: '/events', search: {} }, 0], [otherTab, 0], [{ pathname: '/customers', search: { view: bar.tab, customer: 3 } }, 1]] as const) {
      for (const box of bar.boxes) {
        const s = await mountSearch(bar, {}, box)
        s.type('4')
        s.go(to)
        t.mock.timers.tick(300)
        // The number boxes send `min` or `max`, not `q`: the harness counts those as a navigation without a search.
        assert.equal(s.sent.length + s.cleared(), sent, `${box} -> ${JSON.stringify(to)}`)
      }
    }
  })
}

// The search box of each bar, mounted on its real screen: what it sends, what it shows, and the address it sees. The address
// (`location`) is what was asked for; the loaded search (`answer`) stays behind it until the list arrives.
async function mountSearch(bar: (typeof bars)[number], filters: object = {}, box = bar.boxes[0]) {
  const react = reactFakes()
  const view = bar.tab
    ? { name: 'ReservationsView', data: { records: { total: 0, items: [] }, options: { zones: [], tables: [] } } }
    : { name: 'CustomersView', data: { list: { total: 0, items: [] }, summary: {}, tags: [] } }
  let loaded: Record<string, unknown> = { view: bar.tab, ...filters }
  const here = { pathname: '/customers', search: loaded }
  const location = { ...here }
  const sent: unknown[] = []
  let cleared = 0
  const router = { state: { location } }
  const fakes: Record<string, unknown> = { ...react.fakes, exportHref, useT: i18n('es'), useRouter: () => router, useRouterState: ({ select }: any) => select(router.state) }
  const { [bar.name]: Bar } = await load<any>(bar.path, [bar.name], fakes)
  const { [view.name]: View } = await load<any>('src/routes/_app.customers.tsx', [view.name], {
    ...fakes,
    [bar.name]: Bar,
    createFileRoute: () => (options: object) => ({ ...options, useSearch: () => loaded }),
    guard: () => null,
    useNavigate: () => (to: { search: (prev: object) => any }) => {
      const next = to.search(location.search)
      location.search = next
      if (next.q) sent.push({ q: next.q })
      else cleared++
      screen.rerender()
    },
  })
  const screen = react.mount<any>(() => expand(View({ data: view.data, search: loaded })))
  const shown = (match: (e: any) => boolean) => all(screen.current, match)
  const one = (id: string) => shown((e) => e.props['data-testid'] === id)[0]
  const search = () => one(bar.boxes[0])
  return {
    sent,
    one,
    box: (id = bar.boxes[0]) => one(id).props.value,
    asked: () => location.search as Record<string, unknown>,
    // As React: `onInput` hears every key, `onChange` only one that changes what the box reads.
    type: (value: string, id = box, badInput = false) => {
      const { onInput, onChange, value: before } = one(id).props
      const e = { target: { value }, currentTarget: { value, validity: { badInput } } }
      onInput?.(e)
      if (value !== before) onChange?.(e)
    },
    clear: () => one(bar.boxes[0].replace(/q$/, 'clear')).props.onClick(),
    // The "Borrar filtros" of the "Sin resultados" panel, which has no test id.
    clearFromPanel: () => shown((e) => e.type === 'button' && !e.props['data-testid'] && text(e) === i18n('es')().t('customers.clearFilters'))[0].props.onClick(),
    cleared: () => cleared,
    exported: (key = 'q') => new URL(shown((e) => String(e.props.testId).endsWith('-export'))[0].props.href, 'http://localhost').searchParams.get(key),
    unmount: screen.unmount,
    // Another screen or tab asked for, and Back to this one.
    go(to: object) {
      Object.assign(location, to)
      screen.rerender()
    },
    back() {
      Object.assign(location, here)
      screen.rerender()
    },
    // The list of this search arrives (a link, a late answer).
    answer(q: string) {
      loaded = { ...loaded, q }
      location.search = loaded
      screen.rerender()
    },
  }
}

for (const bar of bars) {
  test(`${bar.name}: a text typed survives another screen or tab asked for and an early Back`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const to of [{ pathname: '/events', search: {} }, { pathname: '/customers', search: { view: bar.tab ? undefined : 'bookings' } }]) {
      const s = await mountSearch(bar)
      s.type(' +57 300 ')
      s.go(to)
      t.mock.timers.tick(300)
      assert.deepEqual(s.sent, [])
      s.back()
      t.mock.timers.tick(300)
      assert.deepEqual(s.sent, [{ q: '+57 300' }], JSON.stringify(to))
      assert.equal(s.box(), ' +57 300 ')
    }
  })

  test(`${bar.name}: a late answer keeps the newer letters, a text from elsewhere replaces them, clearing cancels the waiting one`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar, { birthday: true })
    s.type('an')
    t.mock.timers.tick(300)
    s.type('ana')
    s.answer('an')
    assert.equal(s.box(), 'ana')
    s.clear()
    t.mock.timers.tick(300)
    assert.deepEqual([s.sent, s.box(), s.cleared()], [[{ q: 'an' }], '', 1])
    s.answer('José')
    assert.equal(s.box(), 'José')
  })
}

for (const bar of bars) {
  test(`${bar.name}: a text still waiting dies with its screen, even if the screen is visited again`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar)
    s.type('ana')
    s.go({ pathname: '/events', search: {} })
    t.mock.timers.tick(300)
    s.unmount()
    s.back()
    t.mock.timers.tick(300)
    assert.deepEqual(s.sent, [])
  })

  test(`${bar.name}: the export link carries what the box shows before the URL has it`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar)
    s.type(' José + 1 ')
    assert.deepEqual([s.exported(), s.sent], ['José + 1', []])
  })
}

for (const bar of bars) {
  test(`${bar.name}: a text typed over an applied search survives another screen asked for and an early Back`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar, { q: 'jose' })
    s.type('zed')
    s.go({ pathname: '/events', search: {} })
    assert.equal(s.box(), 'zed')
    t.mock.timers.tick(300)
    s.back()
    t.mock.timers.tick(300)
    assert.deepEqual([s.sent, s.box()], [[{ q: 'zed' }], 'zed'])
  })
}

for (const bar of bars) {
  test(`${bar.name}: "Borrar filtros" undone by a Back before it loads leaves the box and the export link on the applied search`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar, { q: 'jose' })
    s.clear()
    assert.equal(s.box(), '')
    s.back()
    assert.deepEqual([s.box(), s.exported()], ['jose', 'jose'])
  })

  test(`${bar.name}: the "Borrar filtros" of "Sin resultados" cancels a text still waiting`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar, { birthday: true })
    s.type('ab')
    s.clearFromPanel()
    t.mock.timers.tick(300)
    assert.deepEqual([s.sent, s.box()], [[], ''])
  })
}

// The people minimum and maximum of Base de reservas behave like its search box.
for (const key of ['min', 'max'] as const) {
  const bar = bars[1]
  const id = `record-${key}`

  test(`${id}: a number typed survives another screen or tab asked for and an early Back`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const filters of [{}, { [key]: 2 }]) {
      for (const to of [{ pathname: '/events', search: {} }, { pathname: '/customers', search: {} }]) {
        const s = await mountSearch(bar, filters, id)
        s.type('4')
        s.go(to)
        t.mock.timers.tick(300)
        assert.equal(s.cleared(), 0, 'nothing is sent from the other screen')
        s.back()
        t.mock.timers.tick(300)
        assert.deepEqual([s.asked()[key], s.box(id), s.exported(key), s.cleared()], [4, '4', '4', 1], JSON.stringify([filters, to]))
      }
    }
  })

  test(`${id}: "Borrar filtros", in the bar or in "Sin resultados", cancels a number still waiting`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const clear of ['clear', 'clearFromPanel'] as const) {
      const s = await mountSearch(bar, { birthday: true }, id)
      s.type('4')
      s[clear]()
      t.mock.timers.tick(300)
      assert.deepEqual([s.asked()[key], s.box(id), s.exported(key), s.cleared()], [undefined, '', null, 1], clear)
    }
  })

  test(`${id}: "Borrar filtros" undone by a Back before it loads leaves the box and the export link on the applied number`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const s = await mountSearch(bar, { [key]: 2 }, id)
    s.clear()
    assert.equal(s.box(id), '')
    s.back()
    assert.deepEqual([s.box(id), s.exported(key)], ['2', '2'])
  })

  test(`${id}: a number typed and undone, or typed back to the applied one, keeps the page`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const [filters, back] of [[{ page: 3 }, ''], [{ page: 3, [key]: 2 }, '2']] as const) {
      const s = await mountSearch(bar, filters, id)
      s.type('4')
      s.type(back)
      t.mock.timers.tick(300)
      assert.equal(s.asked().page, 3, back)
    }
  })
}

test('Clientes and Base de reservas: the same search keeps its page; another one, or clearing without a search, starts at the first', async () => {
  for (const [name, view, data] of [
    ['CustomersView', undefined, { list: { total: 0, items: [] }, summary: {}, tags: [] }],
    ['ReservationsView', 'bookings', { records: { total: 0, items: [] }, options: { zones: [], tables: [] } }],
  ] as const) {
    let asked: any
    let prev: Record<string, unknown> = { view, q: 'ana ', page: 3 } // a hand-written address may carry spaces
    const page = await render('src/routes/_app.customers.tsx', name, { data, search: prev }, {
      createFileRoute: () => (options: object) => ({ ...options, useSearch: () => prev }),
      guard: () => null,
      useNavigate: () => (to: { search: (p: object) => any }) => (asked = to.search(prev)),
      useRouterState: ({ select }: any) => select({ location: { search: prev } }),
    })
    const [bar] = all(page, (e) => !!e.props.filters && !!e.props.onChange)
    bar.props.onChange({ q: 'ana' })
    assert.deepEqual(asked, prev, name)
    bar.props.onChange({ q: 'bo' })
    assert.deepEqual([asked.q, asked.page], ['bo', undefined], name)
    prev = { view, birthday: true, page: 3 }
    bar.props.onClear()
    assert.deepEqual([asked.birthday, asked.page], [undefined, undefined], name)
  }
})

test('Base de reservas: a number waits 300 ms, shows in the export link meanwhile, and starts at the first page; emptying its box removes it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const key of ['min', 'max'] as const) {
    const s = await mountSearch(bars[1], { page: 3 }, `record-${key}`)
    s.type('4')
    t.mock.timers.tick(299)
    assert.deepEqual([s.asked()[key], s.asked().page, s.exported(key)], [undefined, 3, '4'], key)
    t.mock.timers.tick(1)
    assert.deepEqual([s.asked()[key], s.asked().page], [4, undefined], key)
    s.type('')
    t.mock.timers.tick(300)
    assert.deepEqual([s.asked()[key], s.box(`record-${key}`), s.exported(key)], [undefined, '', null], key)
  }
})

test('Base de reservas: search, minimum and maximum waiting together all survive an early Back, none erasing another', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await mountSearch(bars[1])
  s.type('ana', 'record-q')
  s.type('2', 'record-min')
  s.type('6', 'record-max')
  s.go({ pathname: '/events', search: {} })
  t.mock.timers.tick(300)
  s.back()
  t.mock.timers.tick(300)
  const keys = ['q', 'min', 'max']
  assert.deepEqual(keys.map((k) => s.asked()[k]), ['ana', 2, 6])
  assert.deepEqual(keys.map((k) => s.box(`record-${k}`)), ['ana', '2', '6'])
  assert.deepEqual(keys.map((k) => s.exported(k)), ['ana', '2', '6'])
})

test('Base de reservas: a pair that does not fit keeps both numbers in the URL, the boxes and the export link', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const holds = (s: Awaited<ReturnType<typeof mountSearch>>, min: number, max: number, step: string) => {
    assert.deepEqual([s.asked().min, s.asked().max], [min, max], `URL, ${step}`)
    assert.deepEqual([s.box('record-min'), s.box('record-max')], [String(min), String(max)], `boxes, ${step}`)
    assert.deepEqual([s.exported('min'), s.exported('max')], [String(min), String(max)], `export link, ${step}`)
  }
  const corrected = await mountSearch(bars[1], { max: 2 }, 'record-min')
  corrected.type('4')
  t.mock.timers.tick(300)
  holds(corrected, 4, 2, 'minimum typed over the maximum')
  corrected.type('6', 'record-max')
  t.mock.timers.tick(300)
  holds(corrected, 4, 6, 'maximum corrected')

  const back = await mountSearch(bars[1], { max: 2 }, 'record-min')
  back.type('4')
  back.go({ pathname: '/events', search: {} })
  t.mock.timers.tick(300)
  back.back()
  t.mock.timers.tick(300)
  holds(back, 4, 2, 'early Back')

  const slow = await mountSearch(bars[1], { min: 4 }, 'record-max')
  slow.type('1')
  t.mock.timers.tick(500)
  holds(slow, 4, 1, 'first digit of 10')
  slow.type('10')
  t.mock.timers.tick(300)
  holds(slow, 4, 10, '10 typed')

  const over = await mountSearch(bars[1], { min: 2, max: 4 }, 'record-min')
  over.type('6')
  t.mock.timers.tick(300)
  holds(over, 6, 4, 'minimum over an applied 2 to 4')
})

test('Base de reservas: what is not a number of people leaves the box, the list and the export link alike', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [box, key] of [['record-min', 'min'], ['record-max', 'max']] as const) {
    for (const typed of ['-3', '1.5', '0', '100000000000000000000']) {
      for (const applied of [{}, { [key]: 2 }]) {
        const s = await mountSearch(bars[1], applied, box)
        s.type(typed)
        assert.equal(s.exported(key), null, `export link, ${typed}, before the pause`)
        t.mock.timers.tick(300)
        assert.deepEqual([s.asked()[key], s.box(box), s.exported(key)], [undefined, '', null], `${box} ${typed} over ${JSON.stringify(applied)}`)
      }
    }
  }
})

test('Base de reservas: a text that is no number, which the box reads as empty, does not stay in it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const box of ['record-min', 'record-max']) {
    for (const [applied, visible] of [[{}, '-'], [{ min: 2, max: 2 }, '2-4'], [{ min: 2, max: 2 }, '3e']] as const) {
      const s = await mountSearch(bars[1], applied, box)
      const input = { value: visible } // the document's own box, which the fake React does not attach
      const { ref } = s.one(box).props
      if (ref) ref.current = input
      s.type('', box, true)
      t.mock.timers.tick(999)
      assert.equal(input.value, visible, 'it may be a number half typed')
      t.mock.timers.tick(1)
      assert.deepEqual([input.value, s.asked()[box.slice(7)], s.exported(box.slice(7))], ['', undefined, null], `${box} ${visible}`)
    }
  }
})

test('Base de reservas: "-3" typed slowly is dropped whole, not turned into 3', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await mountSearch(bars[1], { min: 2 }, 'record-min')
  const input = { value: '-' }
  const { ref } = s.one('record-min').props
  if (ref) ref.current = input
  s.type('', 'record-min', true)
  t.mock.timers.tick(450)
  assert.equal(input.value, '-')
  s.type('-3')
  t.mock.timers.tick(300)
  assert.deepEqual([s.asked().min, s.box('record-min'), s.exported('min')], [undefined, '', null])
})

test('Base de reservas: "Borrar filtros" empties a box that holds no number at once', async () => {
  const s = await mountSearch(bars[1], { min: 2 }, 'record-max')
  const input = { value: '3e' }
  const { ref } = s.one('record-max').props
  if (ref) ref.current = input
  s.type('', 'record-max', true)
  s.clear()
  assert.equal(input.value, '')
})

test('Base de reservas: a pair that does not fit and nothing to list reads as an empty restaurant, and can still be cleared', async () => {
  const s = await mountSearch(bars[1], { min: 7, max: 3 })
  assert.equal(s.one('records-no-results'), undefined)
  assert.equal(text(s.one('records-empty')), i18n('es')().t('records.empty'), 'no "Borrar filtros" in the panel')
  assert.ok(s.one('record-clear'), '"Borrar filtros" of the filter bar')
  const filtered = await mountSearch(bars[1], { min: 7, max: 3, q: 'ana' })
  assert.ok(filtered.one('records-no-results'))
})

// Encuestas has two tabs and the shared search box of Eventos.
test('useSearchText: in Encuestas a text still waiting is dropped on the way to "Métricas" or another screen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [to, expected] of [
    [{ pathname: '/surveys', search: { view: 'metrics' } }, []],
    [{ pathname: '/reservations', search: {} }, []],
    // Not a tab: the address still shows the list.
    [{ pathname: '/surveys', search: { view: 'nope', status: 'new' } }, ['ana']],
  ] as const) {
    const react = reactFakes()
    const location = { pathname: '/surveys', search: {} as object }
    const sent: string[] = []
    const { useSearchText } = await load<any>('src/components/events/use-search-text.ts', ['useSearchText'], { ...react.fakes, useRouter: () => ({ state: { location } }) })
    const view = react.mount<any>(() => useSearchText('', (q: string) => sent.push(q)))
    view.current.type('ana')
    Object.assign(location, to)
    t.mock.timers.tick(300)
    assert.deepEqual(sent, expected, JSON.stringify(to))
  }
})

// What the hook, and the reload of Eventos, rely on: the router's location is the destination as soon as it is asked for, while
// the screen being left is still up.
test('useStillHere: with the real router, a screen or tab is left as soon as the navigation starts, not once it has loaded', async () => {
  const { createRouter, createRootRoute, createRoute, createMemoryHistory } = await import('@tanstack/react-router')
  for (const to of [{ to: '/customers' }, { to: '/events', search: { view: 'metrics' } }]) {
    let release = () => {}
    let held: Promise<void> | undefined // the destination's load, once set
    const root = createRootRoute()
    const history = createMemoryHistory({ initialEntries: ['/events'] })
    const loader = () => held
    const router = createRouter({
      routeTree: root.addChildren(
        ['/events', '/customers'].map((path) => createRoute({ getParentRoute: () => root, path, loader, shouldReload: true, validateSearch: (s: { view?: string }) => s })),
      ),
      history,
      origin: 'http://localhost',
    })
    assert.equal(router.isServer, false)
    history.subscribe(router.load) // as the app's Transitioner does
    await router.load()
    const react = reactFakes()
    const { useStillHere } = await load<any>('src/components/use-still-here.ts', ['useStillHere'], { ...react.fakes, useRouter: () => router })
    const stillHere: () => boolean = react.mount<any>(() => useStillHere()).current
    assert.equal(stillHere(), true)
    held = new Promise((done) => (release = done))
    const leaving = router.navigate(to as any)
    // Before the destination has loaded: what ends now, such as a save, must already see that the screen was left.
    assert.equal(stillHere(), false, JSON.stringify(to))
    assert.equal(router.state.status, 'pending')
    release()
    await leaving
    assert.equal(stillHere(), false)
  }
})
