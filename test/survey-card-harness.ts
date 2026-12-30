import { expand, find, i18n, load, reactFakes, text } from './load-component.ts'

// One survey card, mounted: what it asked the server, how often it reloaded and what took the focus.
const flush = () => new Promise((r) => setImmediate(r))
export const SURVEY = { id: 3, customer: null, status: 'new', origin: null, linkDate: '2026-10-19', bookingDate: null, answerDate: null, lapsed: false, comment: null, ratings: null, average: null, notes: [] }

export async function card(over: object = {}, saved: () => unknown = () => ({ ok: true })) {
  const react = reactFakes()
  const calls: [string, unknown][] = []
  const state = { reloads: 0, focused: [] as string[], marked: 0, released: 0 }
  const keep = () => (state.marked++, (outcome: string) => void (outcome === 'leaves' && state.released++))
  ;(globalThis as any).document = { getElementById: (id: string) => ({ focus: () => void state.focused.push(id) }) }
  const call = (name: string) => async ({ data }: { data: unknown }) => (calls.push([name, data]), saved())
  const { SurveyCard } = await load('src/components/surveys/survey-card.tsx', ['SurveyCard'], { ...react.fakes, useT: i18n('es'), setSurveyStatus: call('status'), addSurveyComment: call('add'), deleteSurveyComment: call('delete') })
  const view = react.mount<any>(() => expand(SurveyCard({ survey: { ...SURVEY, ...over } as any, timezone: 'America/Bogota', criteria: '{}', keep, unkeep: () => {}, reload: async () => void state.reloads++ })))
  const press = async (id: string) => (find(view.current, (e) => e.props['data-testid'] === id)!.props.onClick(), flush())
  const link = (label: string) => find(view.current, (e) => e.type === 'a' && text(e) === label)!
  return { view, calls, state, press, link }
}
