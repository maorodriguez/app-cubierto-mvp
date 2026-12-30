import { useRouteContext } from '@tanstack/react-router'
import { useT } from '../../i18n/react'
import { ACCOUNT_PARAM } from '../../lib/screen-account'

// "Exportar CSV": a plain link to the server route with the criteria on screen (no page, no open customer). No `download` attribute: the
// route answers with `Content-Disposition: attachment`, and without it an expired session shows the text answer instead of a broken file.
export function exportHref(kind: 'customers' | 'reservations' | 'metrics' | 'surveys', criteria: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(criteria)) if (value !== undefined && value !== '') params.set(key, String(value))
  const query = params.toString()
  return `/api/export/${kind}${query ? `?${query}` : ''}`
}

export function ExportLink({ href, testId }: { href: string; testId: string }) {
  const { t } = useT()
  // The account of this screen, from the route so that the server render has it too: the link of a stale one is refused.
  const account = useRouteContext({ strict: false, select: (c: { user?: { account?: string } }) => c.user?.account })
  const own = account ? `${href}${href.includes('?') ? '&' : '?'}${ACCOUNT_PARAM}=${encodeURIComponent(account)}` : href
  return (
    <a href={own} data-testid={testId} className="touch-target inline-flex items-center rounded-control bg-background px-4 text-sm font-medium text-ink hover:bg-ink/5">
      {t('export.action')}
    </a>
  )
}
