import { CHIPS_IN_LIST, type TagInfo } from '../../lib/tags'
import { useT } from '../../i18n/react'

// A tag as a text chip (neutral role colors; the name is the information, never the color).
export function TagChip({ name, testId }: { name: string; testId?: string }) {
  return (
    <span className="inline-block max-w-40 truncate rounded-full bg-ink/10 px-2 py-0.5 align-middle text-xs font-medium" title={name} data-testid={testId}>
      {name}
    </span>
  )
}

// The tags of a customer; with `max`, the first ones and a "+N" chip that names the hidden ones for assistive technology and on hover.
export function TagChips({ tags, max = CHIPS_IN_LIST, testId }: { tags: TagInfo[]; max?: number; testId?: string }) {
  const { t } = useT()
  const shown = tags.slice(0, max)
  const hidden = tags.slice(max)
  if (tags.length === 0) return null
  return (
    <span className="flex flex-wrap items-center gap-1" data-testid={testId}>
      {shown.map((tag) => (
        <TagChip key={tag.id} name={tag.name} />
      ))}
      {hidden.length > 0 && (
        <span
          role="img"
          className="rounded-full bg-ink/10 px-2 py-0.5 text-xs font-medium"
          title={hidden.map((h) => h.name).join(', ')}
          aria-label={t('customers.tags.moreAria', { count: hidden.length, names: hidden.map((h) => h.name).join(', ') })}
          data-testid={testId ? `${testId}-more` : undefined}
        >
          {t('customers.tags.more', { count: hidden.length })}
        </span>
      )}
    </span>
  )
}
