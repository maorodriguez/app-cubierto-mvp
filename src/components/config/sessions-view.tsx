import { useEffect, useRef, useState } from 'react'
import { relativeTime } from '../../lib/relative-time'
import { msg, type Msg } from '../../i18n/core'
import { useT } from '../../i18n/react'
import { closeSession, listSessions } from '../../server/api'
import type { OpenSession, SessionList } from '../../server/sessions'
import { saveAnswer } from '../../lib/save-answer'

const th = 'whitespace-nowrap py-2 pr-3 text-left font-medium last:pr-0'
const td = 'whitespace-nowrap py-2 pr-3 align-middle last:pr-0'
// The padding is on the pinned cells, not on the scroll box: there the scrolled columns would show through it.
const pinned = 'sticky left-0 z-[1] bg-surface pl-3'
const neutral = 'touch-target shrink-0 rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-ink/5 aria-disabled:opacity-60'

// "Sesiones" tab of the settings screen. It loads its own list, so that a failure stays inside the tab.
export function SessionsView() {
  const { t, tr, fmt } = useT()
  const [data, setData] = useState<SessionList | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [closing, setClosing] = useState<string[]>([])
  const [closeError, setCloseError] = useState<Msg | null>(null)
  const latest = useRef(0) // only the answer to the latest request is shown: an older one would bring a closed row back
  const inFlight = useRef(false)
  const sent = useRef(new Set<string>()) // rows whose close was sent: a second press sends nothing
  const retried = useRef(false)
  const refreshRef = useRef<HTMLButtonElement>(null)

  async function load() {
    const request = ++latest.current
    inFlight.current = true
    setLoading(true)
    try {
      const list = await listSessions()
      if (request !== latest.current) return
      setData(list)
      setLoadFailed(false)
    } catch {
      if (request !== latest.current) return
      setLoadFailed(true)
    }
    inFlight.current = false
    setLoading(false)
  }

  useEffect(() => {
    void load()
  }, [])

  // The retry button leaves the screen when it works: keyboard focus moves to "Actualizar".
  useEffect(() => {
    if (!data || !retried.current) return
    retried.current = false
    refreshRef.current?.focus()
  }, [data])

  function refresh() {
    if (inFlight.current) return
    setCloseError(null)
    if (!data) retried.current = true
    void load()
  }

  async function close(id: string) {
    if (sent.current.has(id)) return
    sent.current.add(id)
    setClosing([...sent.current])
    setCloseError(null)
    try {
      const result = saveAnswer(await closeSession({ data: { id } }))
      // Closed, or already closed elsewhere: the row is about to go, so it stays marked and the focus leaves it.
      if (!result.ok) setCloseError(result.error)
      refreshRef.current?.focus()
      void load()
    } catch {
      sent.current.delete(id) // it can be tried again; the focus is still on its button
      setClosing([...sent.current])
      setCloseError(msg('settings.sessions.closeFailed'))
    }
  }

  const word = (value: string | null) => value ?? t('settings.sessions.unknown')
  const row = (s: OpenSession, index: number, { now, timezone }: SessionList) => {
    const opened = fmt.dateTime(s.openedAt, timezone)
    return (
      <tr key={s.id} className="border-t border-line" data-testid={`session-${s.id}`}>
        <td className={`${pinned} min-w-32 max-w-40 break-all py-2 pr-3 align-middle sm:max-w-56`}>
          {s.email}
          {s.current && <span className="ml-2 inline-block rounded-full bg-secondary/15 px-2 py-0.5 text-xs font-medium text-secondary">{t('settings.sessions.you')}</span>}
        </td>
        <td className={td}>{word(s.os)}</td>
        <td className={td}>{word(s.browser)}</td>
        <td className={`${td} tabular-nums`}>{s.ip ?? t('settings.sessions.unknownIp')}</td>
        <td className={td}>{tr(relativeTime(s.lastUsedAt, now))}</td>
        <td className={`${td} tabular-nums`}>{opened}</td>
        <td className={td}>
          {!s.current && (
            <button
              type="button"
              onClick={() => void close(s.id)}
              aria-disabled={closing.includes(s.id)}
              aria-label={t('settings.sessions.closeLabel', { email: s.email, browser: word(s.browser), os: word(s.os), opened, row: index + 1 })}
              className={neutral}
              data-testid={`session-close-${s.id}`}
            >
              {t('settings.sessions.close')}
            </button>
          )}
        </td>
      </tr>
    )
  }

  // One tree for every state: the status region stays mounted and only its text changes.
  const waiting = !data && !loadFailed
  return (
    <div className="space-y-3" data-testid="sessions">
      <p role="status" className={waiting ? 'rounded-card bg-surface p-4 text-sm text-muted' : 'sr-only'}>
        {waiting ? t('common.loading') : ''}
      </p>
      {data && (
        <div className="flex justify-end">
          <button type="button" ref={refreshRef} onClick={refresh} aria-disabled={loading} className={neutral} data-testid="sessions-refresh">
            {t('settings.sessions.refresh')}
          </button>
        </div>
      )}
      {loadFailed && (
        <p role="alert" className="text-sm text-cancelada" data-testid="sessions-load-error">
          {t('settings.sessions.loadFailed')}
        </p>
      )}
      {loadFailed && !data && (
        <button type="button" onClick={refresh} aria-disabled={loading} className={neutral} data-testid="sessions-retry">
          {t('settings.sessions.retry')}
        </button>
      )}
      {closeError && (
        <p role="alert" className="text-sm text-cancelada" data-testid="sessions-close-error">
          {tr(closeError)}
        </p>
      )}
      {data && !data.items.some((s) => s.current) && (
        <p className="text-sm text-muted" data-testid="sessions-before-update">{t('settings.sessions.beforeUpdate')}</p>
      )}
      {/* `relative`: without it the screen-reader-only header escapes this scroll box and widens the page on phones. */}
      {data && data.items.length > 0 && (
        <div className="relative overflow-x-auto rounded-card bg-surface py-3 pr-3">
          <table className="w-full text-sm" aria-label={t('settings.sessions.table')}>
            <thead className="text-muted">
              <tr>
                <th className={`${th} ${pinned}`}>{t('settings.sessions.col.user')}</th>
                <th className={th}>{t('settings.sessions.col.os')}</th>
                <th className={th}>{t('settings.sessions.col.browser')}</th>
                <th className={th}>{t('settings.sessions.col.ip')}</th>
                <th className={th}>{t('settings.sessions.col.lastUsed')}</th>
                <th className={th}>{t('settings.sessions.col.opened')}</th>
                <th className={th}>
                  <span className="sr-only">{t('settings.sessions.col.action')}</span>
                </th>
              </tr>
            </thead>
            <tbody>{data.items.map((s, i) => row(s, i, data))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
