import { getMe } from '../server/api'
import { getPlatformMe } from '../server/platform-api'

// Does the server answer at all? Without that, `router.invalidate()` would replace the screen with the error page. What it says of
// who is signed in is null or an object. Something in its place comes through as the Response itself (a page) or as undefined (JSON
// that is not the server's): no answer either.
const isAnswer = (me: unknown) => typeof me === 'object' && !(me instanceof Response)

// With `signedIn`, a session that is over counts as no answer too. `answered` receives who the server says is signed in.
export const serverAnswers = (signedIn = false, answered?: (user: unknown) => void) =>
  getMe().then(
    (user) => (answered?.(user), isAnswer(user) && (!signedIn || !!user)),
    () => false,
  )

// `serverAnswers` for the platform panel.
export const platformAnswers = () => getPlatformMe().then(isAnswer, () => false)

// After a save: what is on screen is read again, unless the server is silent, which would take what was typed with it.
export async function reloadUnlessSilent(answered: boolean, reload: () => unknown, answers: () => Promise<boolean> = serverAnswers) {
  if (answered || (await answers())) await reload()
}
