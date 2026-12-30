import { useT } from '../i18n/react'
import { MODES, THEMES, type Mode, type Theme } from '../themes/themes'
import { useChooseAppearance } from '../themes/react'
import type { Appearance } from '../themes/cookies'

// Appearance selector: four theme swatches (each painted with its own colors) and the mode. Applies at once;
// `persist` saves it on the account when there is a session.
export function AppearanceSwitch({ persist }: { persist?: (look: Appearance) => Promise<unknown> }) {
  const { t } = useT()
  const { appearance, choose, failed } = useChooseAppearance(persist)
  const press = (on: boolean) => `touch-target rounded-control px-2 text-sm ${on ? 'bg-primary text-on-primary' : 'text-muted hover:bg-ink/5'}`
  return (
    <div className="space-y-2" data-testid="appearance-switch">
      <div role="group" aria-label={t('theme.label')} className="theme-grid grid gap-1">
        {THEMES.map((th: Theme) => (
          <button
            key={th}
            type="button"
            data-theme={th}
            data-testid={`theme-${th}`}
            aria-pressed={appearance.theme === th}
            onClick={() => void choose({ theme: th })}
            className={`touch-target flex min-w-0 flex-wrap items-center gap-x-2 rounded-control px-2 text-sm text-ink hover:bg-ink/5 ${appearance.theme === th ? 'outline outline-2 outline-primary' : ''}`}
          >
            <span aria-hidden="true" className="flex shrink-0 -space-x-1">
              <span className="size-4 rounded-full border border-surface bg-primary" />
              <span className="size-4 rounded-full border border-surface bg-secondary" />
              <span className="size-4 rounded-full border border-surface bg-tertiary" />
            </span>
            <span className="min-w-0 break-words">
              {appearance.theme === th && <span aria-hidden="true">✓ </span>}
              {t(`theme.${th}`)}
            </span>
          </button>
        ))}
      </div>
      <div role="group" aria-label={t('mode.label')} className="flex flex-wrap gap-1 rounded-control bg-background p-1">
        {MODES.map((m: Mode) => (
          <button key={m} type="button" data-testid={`mode-${m}`} aria-pressed={appearance.mode === m} onClick={() => void choose({ mode: m })} className={`flex-auto whitespace-nowrap ${press(appearance.mode === m)}`}>
            {appearance.mode === m && <span aria-hidden="true">✓ </span>}
            {t(`mode.${m}`)}
          </button>
        ))}
      </div>
      <p role="status" data-testid="appearance-failed" className="px-1 text-xs text-cancelada empty:m-0 empty:p-0">
        {failed ? t('appearance.saveFailed') : ''}
      </p>
    </div>
  )
}
