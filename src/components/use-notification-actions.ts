import { useState } from 'react'
import { useT } from '../i18n/react'
import { clearNotifications, deleteNotification } from '../server/api'

// Delete one notification or clear all, with the panel's error state. The list itself updates through SSE.
export function useNotificationActions() {
  const { t } = useT()
  const [error, setError] = useState<string | null>(null)

  async function run(call: () => Promise<unknown>) {
    setError(null)
    try {
      await call()
    } catch {
      setError(t('settings.failed')) // expired session or network failure
    }
  }

  return {
    error,
    remove: (id: number) => run(() => deleteNotification({ data: { id } })),
    clearAll: () => run(() => clearNotifications()),
  }
}
