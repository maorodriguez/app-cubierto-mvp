import { Link, useLocation } from '@tanstack/react-router'
import { useT } from '../i18n/react'
import { isPublicPath, notFoundTarget } from '../lib/not-found'

export function NotFound() {
  const { t } = useT()
  const pathname = useLocation({ select: (l) => l.pathname })
  return (
    <section className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <h2 className="text-xl font-semibold">{t('notFound.title')}</h2>
      <p className="text-sm text-muted">{t('notFound.text')}</p>
      {!isPublicPath(pathname) && (
        <Link to={notFoundTarget(pathname)} className="touch-target mt-2 inline-flex items-center rounded-control bg-primary px-4 text-sm font-medium text-on-primary">
          {t('notFound.cta')}
        </Link>
      )}
    </section>
  )
}
