// The answer of the Encuestas check, for the navigation it starts: __root takes the language and look from it, _app the person and the
// list's loader the list asked along with it, so none is asked again (docs/surveys.md). Only the browser keeps one: the server shares
// this module between everybody.
import type { SurveyPage } from '../server/survey-list.ts'

// The data of the Encuestas list, as its loader answers it.
export type ListData = SurveyPage & { view: 'list'; key: string; account: string; asked: number }

let loads = 0 // root loads asked for (routes/__root.tsx)
let saves = 0 // server functions that save, counted when sent and again when answered
let saving = 0
let kept: { user: object; ahead?: ListData; loads: number; saves: number } | undefined

export const newRootLoad = () => ++loads
export const rootLoads = () => loads

export async function countSave<T>(save: () => Promise<T>): Promise<T> {
  saves++
  saving++
  try {
    return await save()
  } finally {
    saving--
    saves++
  }
}

// Call when the check is sent. The function it returns keeps the answer for the next root load, and gives back the way to forget it.
export function checkSent() {
  const at = { loads, saves }
  return (user: unknown, ahead?: ListData) => {
    // Only a person who is signed in: "unavailable", or a page in the server's place, is asked about again.
    const mine = typeof user === 'object' && user && 'account' in user ? { user, ahead, ...at } : undefined
    kept = mine
    return () => {
      if (kept === mine) kept = undefined
    }
  }
}

// Once, for the root load that is starting. Not if a newer load was asked for, or something was saved, since the check was sent:
// the answer may hold the language or the look from before, and the list may lack the change.
export function takeChecked<T>(): { user: T; ahead?: ListData } | undefined {
  const answer = kept
  kept = undefined
  return answer && !saving && answer.loads === loads && answer.saves === saves ? { user: answer.user as T, ahead: answer.ahead } : undefined
}
