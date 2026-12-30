import type { TestContext } from 'node:test'
import { expand, find, i18n, load, reactFakes } from './load-component.ts'
import type { Locale } from '../src/i18n/core.ts'
import { surveysSearchSchema } from '../src/lib/route-search.ts'
import { drawAccount } from '../src/lib/screen-account.ts'

// The administrators' screen: what /surveys shows, what its controls write in the address and what a card does.
export const flush = () => new Promise((r) => setImmediate(r))
export const byId = (tree: unknown, id: string) => find(tree, (e) => e.props['data-testid'] === id)

export const summary = (over: object = {}) => ({ food: null, ambience: null, experience: null, service: null, overall: null, ratings: 0, comments: 0, customers: 0, ...over })

export async function screen(ctx: TestContext, search: Record<string, unknown> = {}, data: object = {}, server?: Record<string, unknown>, realBox = false, locale: Locale = 'es') {
  const react = reactFakes()
  const navigations: any[] = []
  const loaded = { view: 'list', asked: 0, today: '2026-10-19', timezone: 'America/Bogota', items: [], kept: [], total: 0, page: 1, pages: 1, pageSize: 10, any: true, general: summary({ overall: 3 }), period: summary({ overall: 5 }), key: JSON.stringify(search), ...data }
  // `fetching`: the address on screen is being read again, after the navigation itself has settled.
  // `up`: the server answers; `connected`: the live connection; `path`: where the address is.
  const state = { resets: 0, invalidations: 0, how: [] as unknown[], reload: () => {}, up: true, user: {} as object | null, check: undefined as undefined | (() => Promise<object | null>), list: undefined as undefined | (() => Promise<unknown>), navigated: undefined as undefined | (() => Promise<unknown>), connected: false, fetching: false, path: '/surveys', typed: [] as string[], box: undefined as undefined | { value: string; apply: (text: string) => void } }
  const asked: unknown[] = []
  const location = {
    get pathname() {
      return state.path
    },
    set pathname(path: string) {
      state.path = path
    },
    search,
    // What the address says, whole, as the router's `href` does.
    get href() {
      return state.path + JSON.stringify(search)
    },
  }
  let current = loaded
  drawAccount((loaded as { account?: string }).account!) // as the `_app` layout does before the screen is drawn
  // A reading of the list arrives: a new data object, with what the test changes in it.
  const arrive = (next: object = {}) => ((current = { ...current, ...next }), view.rerender())
  // The stale notice's focus check reads the document.
  const globals = globalThis as { document?: unknown }
  globals.document ??= { activeElement: null }
  const router = {
    state: {
      location,
      // The list of another address is on its way.
      get isLoading() {
        return JSON.stringify(search) !== current.key
      },
      get matches() {
        return [{ isFetching: state.fetching && 'loader' }]
      },
    },
    invalidate: async (how: unknown) => (state.invalidations++, state.how.push(how), state.reload()),
  }
  const { Route } = await load<any>('src/routes/_app.surveys.index.tsx', ['Route'], {
    ...react.fakes,
    useT: i18n(locale),
    createFileRoute: () => (options: object) => ({ options, fullPath: '/surveys/', useLoaderData: () => current }),
    useNavigate: () => (to: unknown) => (navigations.push(to), state.navigated?.()),
    useRouter: () => router,
    useLive: () => ({ connected: state.connected }),
    getMe: async () => {
      if (state.check) return state.check()
      if (!state.up) throw new Error('down')
      return state.user
    },
    listSurveys: async ({ data }: { data: unknown }) => (asked.push(data), state.list ? state.list() : {}),
    useRouterState: ({ select }: { select: (s: object) => string }) => select({ location }),
    // With `realBox`, the loader takes the real hook from the source.
    ...(realBox ? {} : { useSearchText: (value: string, apply: (text: string) => void) => ((state.box = { value, apply }), { text: 'en la caja', type: (v: string) => void state.typed.push(v), reset: () => state.resets++, revert: () => {} }) }),
    surveysSearchSchema,
    SummaryCard: 'SummaryCard',
    IconSearch: 'IconSearch',
    StaleNotice: (await load<any>('src/components/stale-notice.tsx', ['StaleNotice'], { useT: i18n('es') })).StaleNotice,
    Pagination: 'Pagination',
    // Given a card's server functions, the screen renders the real card.
    SurveyCard: server ? (await load<any>('src/components/surveys/survey-card.tsx', ['SurveyCard'], { ...react.fakes, useT: i18n('es'), ...server })).SurveyCard : 'SurveyCard',
  })
  // `page`: what the route's component returns, before the list is drawn in it: its key is what React remounts by.
  let page: any
  const view = react.mount<any>(() => expand((page = Route.options.component())))
  ctx.after(() => view.unmount())
  const control = (id: string) => byId(view.current, id)!.props
  const set = (id: string, value: string) => control(id).onChange({ target: { value } })
  // What the last navigation writes over an address that was on page 3.
  const written = () => JSON.parse(JSON.stringify(navigations.at(-1).search({ ...search, page: 3 })))
  return { view, page: () => page, navigations, arrive, get loaded() { return current }, state, control, set, written, Route, asked, location }
}
