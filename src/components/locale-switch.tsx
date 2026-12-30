import { useChooseLocale } from '../i18n/react'
import { useT } from '../i18n/react'
import type { Locale } from '../i18n/core'

// Language selector: a segmented control that applies at once. `persist` saves it on the account when there is a session.
export function LocaleSwitch({ persist, className = '' }: { persist?: (locale: Locale) => Promise<unknown>; className?: string }) {
  const { t } = useT()
  const { locale, choose, locales } = useChooseLocale(persist)
  return (
    <div role="group" aria-label={t('locale.label')} data-testid="locale-switch" className={`flex flex-wrap gap-1 rounded-control bg-background p-1 ${className}`}>
      {locales.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={locale === l}
          data-testid={`locale-${l}`}
          onClick={() => void choose(l)}
          className={`touch-target flex-auto whitespace-nowrap rounded-control px-3 text-sm ${locale === l ? 'bg-primary text-on-primary' : 'text-muted hover:bg-ink/5'}`}
        >
          {locale === l && <span aria-hidden="true">✓ </span>}
          {t(`locale.${l}`)}
        </button>
      ))}
    </div>
  )
}
