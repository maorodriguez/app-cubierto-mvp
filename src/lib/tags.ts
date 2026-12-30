import { z } from 'zod'
import { normalize } from './text.ts'
import { zmsg, type Msg } from '../i18n/core.ts'

// Customer tags: pure rules shared by the server and the interface.

export const TAG_NAME_MAX = 30
export const MAX_TAGS = 30 // per restaurant
export const MAX_TAGS_PER_CUSTOMER = 10
export const CHIPS_IN_LIST = 3 // chips shown in a list row before "+N"

export type TagInfo = { id: number; name: string }
export type TagUsage = TagInfo & { customers: number }

const collapse = (s: string) => s.trim().replace(/\s+/g, ' ')

// NFKC first so compatibility forms (fullwidth letters, ligatures, non-breaking spaces) count as their plain version.
const compat = (s: string) => collapse(s.normalize('NFKC'))

// Identity of a tag name: compatibility-normalized, no accents, lowercase, single spaces ("Cumpleaños" and "cumpleanos" are the same tag).
export const tagKey = (name: string): string => normalize(compat(name))

export const tagNameSchema = z.object({
  name: z
    .string(zmsg('validation.nameRequired'))
    .transform(collapse)
    .pipe(z.string().min(1, zmsg('validation.nameRequired')).max(TAG_NAME_MAX, zmsg('validation.maxChars', { max: TAG_NAME_MAX }))),
})

// What the customer form sends as `tagIds`: nothing unless the picker was touched (absent = leave the customer's tags alone), and only
// ids that still exist (the tag list plus the ones created in this form), without duplicates.
export function tagIdsToSend(touched: boolean, tagIds: number[], allTags: TagInfo[], createdIds: number[]): number[] | undefined {
  if (!touched) return undefined
  const alive = (id: number) => allTags.some((t) => t.id === id) || createdIds.includes(id)
  return [...new Set(tagIds.filter(alive))]
}

// The server answered that a tag of the set does not exist (deleted elsewhere): the form reloads its tag list. The "too many tags" error is not this one.
export const isMissingTagError = (m: Msg | undefined): boolean => m?.key === 'error.tag.missing'
