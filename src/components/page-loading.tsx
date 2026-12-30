import { useT } from '../i18n/react'

// A screen's content while its first answer is on its way. `framed`: inside a frame that already has the side padding.
export function PageLoading({ framed }: { framed?: boolean }) {
  const { t } = useT()
  return (
    <p role="status" className={`${framed ? '' : 'px-4 '}py-16 text-center text-sm text-muted`}>
      {t('common.loading')}
    </p>
  )
}
