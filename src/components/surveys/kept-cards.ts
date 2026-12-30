import type { SurveyItem } from '../../server/survey-list'
import { KEPT_MAX } from '../../lib/surveys'

// The cards of the survey list that stay even if a reading of it leaves them out (docs/surveys.md). A module of its own, so that the
// route's loader and the screen share one copy if the build splits them. Events, effects and the loader in the browser
// write here: a server render leaves it untouched.
// `pinned`: its action has not ended, or was refused or failed, so new criteria do not let go of it: the message keeps its card.
// `commented`: a comment saved or deleted on it while off the list holds it until closed.
// `emptied`: its box was erased while off the list, so the next reading lets it go.
export type Mark = { survey: SurveyItem; at: number; pinned?: boolean; commented?: boolean; emptied?: boolean }
// How an action ends its mark.
export type Outcome = 'leaves' | 'stays' | 'commented' | 'failed'

export const kept = {
  // Whose list the marks belong to.
  account: '',
  // The criteria of the list the marks belong to.
  criteria: '',
  marks: new Map<number, Mark>(),
  // An action ended and the list could not be read after it: the server did not answer. Holds how many loads had been asked for by then.
  owed: null as number | null,
  // How many times the list has been asked for.
  loads: 0,
  // How many times the live connection has come up.
  connections: 0,
  pinned: (marks: Map<number, Mark>) => new Map([...marks].filter(([, mark]) => mark.pinned)),
  // The marks that hold for a list of these criteria.
  of: (criteria: string) => (kept.criteria === criteria ? kept.marks : kept.pinned(kept.marks)),
  // The newest marks, as many as the server accepts.
  ids: (criteria: string) => [...kept.of(criteria).keys()].slice(-KEPT_MAX),
}
