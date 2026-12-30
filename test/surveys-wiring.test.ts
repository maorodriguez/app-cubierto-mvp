import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { expand, fakes, find, i18n, idle, load, reactFakes, text } from './load-component.ts'
import { booking } from './booking-fixtures.ts'
import { DEFAULT_FILTERS } from '../src/lib/booking-filters.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

// From a booking to the dialog, and what the answer page does with what it receives.
const flush = () => new Promise((r) => setImmediate(r))
const arrived = booking({ id: 7, status: BookingStatus.seated, seatedAt: 1 })

async function reservations(ctx: TestContext, view: string) {
  const react = reactFakes()
  const plan = { zones: [], tables: [] }
  const day = { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items: [] }
  const names = ['KpiStrip', 'Tabs', 'PlanView', 'ReservationPanel', 'Timeline', 'BookingList', 'SurveyDialog']
  const { Route } = await load('src/routes/_app.reservations.tsx', ['Route'], {
    ...react.fakes,
    ...Object.fromEntries(names.map((n) => [n, n])),
    useT: i18n(),
    createFileRoute: () => (options: object) => ({ ...options, fullPath: '/reservations', useLoaderData: () => ({ plan, day }), useSearch: () => ({ view }) }),
    useNavigate: () => () => {},
    z: {},
    usePlan: () => ({ plan, now: Date.now, refresh: async () => {}, setOccupation: () => {} }),
    useReservations: () => ({ items: [], refresh: async () => {}, todayNow: () => '2026-10-19' }),
    useBookingActions: () => ({}),
  })
  const screen = react.mount<any>(() => {
    const page = Route.component()
    return page.type(page.props)
  })
  ctx.after(() => screen.unmount())
  return (name: string) => find(screen.current, (e) => e.type === name)
}

test('the panel, the List and the Timeline open the survey dialog of the chosen booking, and closing removes it', async (ctx) => {
  for (const [view, source] of [['map', 'ReservationPanel'], ['list', 'BookingList'], ['timeline', 'Timeline']]) {
    const get = await reservations(ctx, view)
    assert.equal(get('SurveyDialog'), undefined, view)
    get(source)!.props.onSurvey(arrived)
    assert.equal(get('SurveyDialog')!.props.booking, arrived, view)
    get('SurveyDialog')!.props.onClose()
    assert.equal(get('SurveyDialog'), undefined, view)
  }
})

test('the panel hands its card\'s booking over', async (ctx) => {
  const react = reactFakes()
  const asked: unknown[] = []
  const { ReservationPanel } = await load('src/components/reservations/panel.tsx', ['ReservationPanel'], {
    ...fakes(),
    ...react.fakes,
    useDismiss: () => {},
    useBookingActions: () => ({ ...idle, clearErrors: () => {} }),
    ReservationCard: 'ReservationCard',
  })
  const view = react.mount<any>(() =>
    expand(ReservationPanel({ day: { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', items: [] }, items: [arrived], upsert: () => {}, refresh: async () => {}, filters: DEFAULT_FILTERS, onFilters: () => {}, zones: [], onDate: () => {}, onNew: () => {}, onEdit: () => {}, onMove: () => {}, onSurvey: (b: unknown) => asked.push(b), collapsed: false, onToggle: () => {} })),
  )
  ctx.after(() => view.unmount())
  find(view.current, (e) => e.props['data-testid'] === 'tab-seated')!.props.onClick()
  find(view.current, (e) => e.type === 'ReservationCard')!.props.onSurvey()
  assert.deepEqual(asked, [arrived])
})

test('the Timeline closes its booking card and hands the booking over', async (ctx) => {
  const react = reactFakes()
  const asked: unknown[] = []
  const { Timeline } = await load('src/components/reservations/timeline.tsx', ['Timeline'], {
    ...fakes(),
    ...react.fakes,
    useDismiss: () => {},
    ReservationCard: 'ReservationCard',
    SLOT_PX: 40,
    LANE_PX: 40,
  })
  const at = booking({ id: 7, status: BookingStatus.seated, seatedAt: 1, date: '2026-10-19', time: '12:00', tableId: 'A' })
  const view = react.mount<any>(() =>
    expand(Timeline({ plan: { zones: [{ id: 1, name: 'Salón' }], tables: [{ id: 'A', zoneId: 1, maxPax: 4, block: null }] }, day: { date: '2026-10-19', today: '2026-10-19', timezone: 'America/Bogota', rotationMinutes: 120, rotationRules: [], window: null }, items: [at], zones: [], now: Date.now, actions: idle, filters: DEFAULT_FILTERS, onFilters: () => {}, onDate: () => {}, onNew: () => {}, onEdit: () => {}, onMove: () => {}, onSurvey: (b: unknown) => asked.push(b) })),
  )
  ctx.after(() => view.unmount())
  const card = () => find(view.current, (e) => e.type === 'ReservationCard')
  find(view.current, (e) => 'onOpen' in e.props)!.props.onOpen({ focus() {} })
  card()!.props.onSurvey()
  assert.deepEqual(asked, [at])
  assert.equal(card(), undefined)
})

test('the dialog shows the expiry of the link it just created', async (ctx) => {
  const react = reactFakes()
  ;(globalThis as any).document = { activeElement: null, addEventListener() {}, removeEventListener() {} }
  ;(globalThis as any).window = { location: { origin: 'https://app.test' } }
  const { SurveyDialog } = await load('src/components/surveys/survey-dialog.tsx', ['SurveyDialog'], {
    ...react.fakes,
    useT: i18n('es'),
    useModalFocus: () => {},
    getSurveyLink: async () => ({ ok: true, link: { state: 'none' }, timezone: 'America/Bogota' }),
    createSurveyLink: async () => ({ ok: true, path: '/r/casa/survey/tok', expiresAt: 1234567, publicAddress: { available: false } }),
  })
  const view = react.mount<any>(() => expand(SurveyDialog({ booking: arrived, onClose: () => {} })))
  ctx.after(() => view.unmount())
  await flush()
  find(view.current, (e) => e.props['data-testid'] === 'survey-create')!.props.onClick()
  await flush()
  assert.match(text(view.current), /1234567/)
})

test('the answer page passes the address\'s origin to the form', async () => {
  const { Route } = await load('src/routes/_public.r.$slug.survey.$token.tsx', ['Route'], {
    createFileRoute: () => (options: object) => ({ ...options, useParams: () => ({ slug: 'casa', token: 'tok' }), useSearch: () => ({ src: 'qr' }), useLoaderData: () => ({ state: 'open', name: 'Casa' }) }),
    SurveyPage: 'SurveyPage',
    publicPageSearchSchema: {},
  })
  const { props } = Route.component()
  assert.deepEqual(props, { answer: { state: 'open', name: 'Casa' }, slug: 'casa', token: 'tok', src: 'qr' })
})

test('a refusal of the server over a field shows that field\'s message and keeps the form', async () => {
  const react = reactFakes()
  const { SurveyPage } = await load('src/components/surveys/survey-page.tsx', ['SurveyPage'], {
    ...react.fakes,
    useT: i18n('es'),
    submitPublicSurvey: async () => ({ state: 'invalid', fields: { comment: { key: 'survey.error.comment', params: { max: 1000 } } } }),
  })
  const view = react.mount<any>(() => expand(SurveyPage({ answer: { state: 'open', name: 'Casa' }, slug: 'casa', token: 'tok', src: undefined })))
  const real = globalThis.FormData
  globalThis.FormData = class {
    get = (key: string) => (key === 'comment' ? 'x' : '5')
  } as unknown as typeof FormData
  try {
    find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {}, currentTarget: { querySelector: () => null } })
    await flush()
    assert.match(text(find(view.current, (e) => e.props['data-testid'] === 'error-comment')), /1000/)
    assert.equal(find(view.current, (e) => e.type === 'button')!.props.disabled, false)
  } finally {
    globalThis.FormData = real
  }
})
