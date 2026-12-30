import { useState, type KeyboardEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useT } from '../i18n/react'
import { ENTRIES, SECTIONS, type SectionId } from '../lib/updates'

const button = 'touch-target rounded-control px-4 text-sm font-medium aria-disabled:opacity-60'

// The "Updates" screen: a card per section and, for the chosen one, one text slide at a time.
export function Updates() {
  const { t } = useT()
  const [shown, setShown] = useState<{ section: SectionId; index: number }>({ section: 'new', index: 0 })
  const section = SECTIONS.find((s) => s.id === shown.section)!
  const entries = ENTRIES.filter((e) => e.section === section.id)
  const entry = entries[shown.index]
  const last = entries.length - 1
  const many = last > 0
  const go = (index: number) => setShown({ section: section.id, index: Math.max(0, Math.min(last, index)) })

  // The four keys are handled at the ends too, so the page never scrolls under a slide that stays put.
  function onKeyDown(e: KeyboardEvent) {
    if (!many || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const to = { ArrowLeft: shown.index - 1, ArrowRight: shown.index + 1, Home: 0, End: last }[e.key]
    if (to === undefined) return
    e.preventDefault()
    go(to)
  }

  return (
    <div className="mx-auto grid max-w-5xl items-start gap-4 p-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div role="group" aria-label={t('updates.sections')} className="grid gap-2">
        {SECTIONS.map((s) => {
          const on = s.id === section.id
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={on}
              data-testid={`updates-card-${s.id}`}
              // Pressing the current card keeps the slide.
              onClick={() => !on && setShown({ section: s.id, index: 0 })}
              className={`touch-target flex items-center gap-3 rounded-card border-2 bg-surface px-4 py-3 text-left ${on ? 'border-primary' : 'border-transparent hover:bg-ink/5'}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{t(s.titleKey)}</span>
                <span className="text-sm text-muted tabular-nums">{t('updates.count', { count: ENTRIES.filter((e) => e.section === s.id).length })}</span>
              </span>
              <span aria-hidden="true" className={on ? 'text-primary' : 'invisible'}>
                ✓
              </span>
            </button>
          )
        })}
      </div>

      <section aria-label={t(section.titleKey)} onKeyDown={onKeyDown} data-testid="updates-slide" className="min-w-0 rounded-card bg-surface p-4 sm:p-6">
        {!entry ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted">{t(section.emptyKey)}</p>
            <Link to="/reservations" className="touch-target inline-flex items-center rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
              {t('module.empty.cta')}
            </Link>
          </div>
        ) : (
          <>
            {/* Dots and buttons come first so that they do not move when texts differ in length. */}
            {many && (
              <div className="mb-4 space-y-3">
                <div aria-hidden="true" className="flex flex-wrap items-center gap-1.5">
                  {entries.map((e, i) => (
                    <span key={e.id} data-testid="updates-dot" className={`h-2 rounded-full ${i === shown.index ? 'w-6 bg-primary' : 'w-2 bg-ink/25'}`} />
                  ))}
                </div>
                {/* Wraps: touch-target's min-width would otherwise let large text shrink a button below its label. */}
                <div className="flex flex-wrap gap-2">
                  <button type="button" aria-disabled={shown.index === 0} onClick={() => go(shown.index - 1)} data-testid="updates-prev" className={`${button} bg-ink/5 hover:bg-ink/10 aria-disabled:hover:bg-ink/5`}>
                    {t('customers.pagination.prev')}
                  </button>
                  <button type="button" aria-disabled={shown.index === last} onClick={() => go(shown.index + 1)} data-testid="updates-next" className={`${button} bg-primary text-on-primary`}>
                    {t('customers.pagination.next')}
                  </button>
                </div>
              </div>
            )}
            {/* Stays mounted between slides, so each change is announced as position, title and text. */}
            <div aria-live="polite" aria-atomic="true" className="space-y-2 break-words">
              {many && <p className="text-sm text-muted tabular-nums">{t('updates.position', { position: shown.index + 1, total: entries.length })}</p>}
              <h2 className="text-lg font-semibold">{t(entry.titleKey)}</h2>
              <p className="text-sm">{t(entry.textKey)}</p>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
