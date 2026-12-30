import { useT } from '../i18n/react'

// A public page that answers with a refusal. Not LoadError: its "unavailable" screen has a button that leads to the staff sign-in.
export function PublicRefusal({ state }: { state: 'throttled' | 'unavailable' }) {
  const { t } = useT()
  return (
    <p role="alert" className="py-16 text-center text-base font-medium">
      {t(state === 'throttled' ? 'public.throttled' : 'error.tenant.unavailable')}
    </p>
  )
}
