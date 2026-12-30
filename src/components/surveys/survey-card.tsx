import { useEffect, useRef, useState } from 'react'
import { NOTE_MAX, RATINGS, SURVEY_STATUSES, formatRating, type SurveyStatus } from '../../lib/surveys'
import { addSurveyComment, deleteSurveyComment, setSurveyStatus } from '../../server/api'
import type { Refusal, SurveyItem } from '../../server/survey-list'
import type { Outcome } from './kept-cards'
import { useT } from '../../i18n/react'
import { saveAnswer } from '../../lib/save-answer'

const DOT: Record<SurveyStatus, string> = { new: 'bg-nuevo', in_progress: 'bg-alerta', follow_up: 'bg-cancelada', replied: 'bg-sentada' }
const contact = 'touch-target inline-flex items-center rounded-control bg-ink/5 px-4 text-sm font-medium'
const button = 'touch-target rounded-control px-3 text-sm font-medium disabled:opacity-60'

// `keep` marks the card to stay even if a reading of the list leaves it out; `fresh` for an action, which ends it with what it returns.
type Props = { survey: SurveyItem; timezone: string; criteria: string; keep: (fresh?: boolean) => (outcome: Outcome) => void; unkeep: () => void; reload: () => Promise<unknown>; onDismiss?: () => void }

// One survey. A failed or refused action leaves its message here and keeps what was typed; `reload` brings what is stored.
// `onDismiss` closes a card the list no longer has.
export function SurveyCard({ survey: s, timezone, criteria, keep, unkeep, reload, onDismiss }: Props) {
  const { t, tr, fmt } = useT()
  const [busy, setBusy] = useState(false)
  // `at`: a status message goes right under its control, a comment's under the comments.
  const [error, setError] = useState<{ at: 'status' | 'notes'; text: string } | null>(null)
  const [text, setText] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  // What the box holds when an action ends, not when it started.
  const typed = useRef(text)
  typed.current = text
  const shownUnder = useRef(criteria)
  shownUnder.current = criteria
  // A card with unsent text stays, also when new criteria still show it.
  useEffect(() => {
    if (text.trim()) keep()
  }, [text, criteria])

  function type(value: string) {
    setText(value)
    // Erased again, with nothing else to show.
    if (!value.trim() && !busy && !error && !fieldError) unkeep()
  }

  const name = s.customer?.name ?? t('surveys.noCustomer')
  const number = s.customer ? `${s.customer.countryCode}${s.customer.phone}` : ''

  async function act(at: 'status' | 'notes', call: () => Promise<{ ok: true } | Refusal>, done?: () => void) {
    setBusy(true)
    setError(null)
    setFieldError(null)
    const end = keep(true)
    // A comment saved or deleted on a card already outside the list leaves it on screen until closed; a status change does not.
    const stays = at === 'notes' && !!onDismiss
    let saved = false
    try {
      const res = saveAnswer(await call())
      if (!res.ok && res.fields?.text) {
        // Nothing was stored: no reload.
        setFieldError(tr(res.fields.text))
        document.getElementById(`note-${s.id}`)?.focus()
        end('failed')
        return setBusy(false)
      }
      if (res.ok) done?.()
      else setError({ at, text: tr(res.error) })
      saved = res.ok
    } catch {
      setError({ at, text: t('surveys.unconfirmed') })
    }
    await reload()
    // Otherwise a change that ended well, with nothing left typed, lets the card leave if the list no longer has it.
    // New criteria since it started take the card off `stays`: the list it was kept on is gone.
    end(!saved ? 'failed' : stays && shownUnder.current === criteria ? 'commented' : typed.current.trim() ? 'stays' : 'leaves')
    setBusy(false)
  }

  const errorLine = (
    <p id={`card-error-${s.id}`} role="alert" data-testid="survey-card-error" className="text-sm text-cancelada">
      {error?.text}
    </p>
  )

  const date = (label: 'link' | 'booking' | 'answer', value: string | null) =>
    value && (
      <div className="flex justify-between gap-3">
        <dt className="text-muted">{t(`surveys.date.${label}`)}</dt>
        <dd className="tabular-nums">{fmt.date(value)}</dd>
      </div>
    )

  return (
    <li data-testid={`survey-card-${s.id}`} className="min-w-0 space-y-3 rounded-card bg-surface p-4">
      <header className="space-y-1">
        <h3 className="break-words text-base font-semibold">{name}</h3>
        {s.customer && (
          <p className="break-all text-sm text-muted">
            {s.customer.countryCode} {s.customer.phone}
          </p>
        )}
        {s.customer?.email && <p className="break-all text-sm text-muted">{s.customer.email}</p>}
      </header>
      {s.customer && (
        <div className="flex flex-wrap gap-2">
          <a href={`tel:${number.replace(/[^+\d]/g, '')}`} className={contact}>
            {t('surveys.call')}
          </a>
          {/* A plain link: the app sends nothing, and nothing of WhatsApp's loads before it is pressed. */}
          <a href={`https://wa.me/${number.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className={contact}>
            {t('surveys.whatsapp')}
          </a>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm">
        <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${DOT[s.status]}`} />
        <span className="sr-only">{t('surveys.status')}</span>
        <select
          name={`status-${s.id}`}
          value={s.status}
          disabled={busy}
          onChange={(e) => void act('status', () => setSurveyStatus({ data: { id: s.id, status: e.target.value as SurveyStatus, seen: s.status } }))}
          data-testid="survey-status"
          aria-describedby={error?.at === 'status' ? `card-error-${s.id}` : undefined}
          className="h-11 min-w-0 flex-1 rounded-control bg-background px-3 text-sm text-ink outline-none focus:outline-2 focus:outline-primary disabled:opacity-60"
        >
          {SURVEY_STATUSES.map((v) => (
            <option key={v} value={v}>
              {t(`surveys.status.${v}`)}
            </option>
          ))}
        </select>
      </label>
      {error?.at === 'status' && errorLine}
      <dl className="space-y-1 text-sm">
        {s.origin && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('surveys.origin')}</dt>
            <dd>{t(`surveys.origin.${s.origin}`)}</dd>
          </div>
        )}
        {date('link', s.linkDate)}
        {date('booking', s.bookingDate)}
        {date('answer', s.answerDate)}
      </dl>
      <p className={`whitespace-pre-line break-words text-sm ${s.comment ? '' : 'text-muted'}`} data-testid="survey-comment">
        {s.ratings ? (s.comment ?? t('surveys.noComment')) : t(s.lapsed ? 'surveys.lapsed' : 'surveys.waiting')}
      </p>
      <dl className="space-y-1 text-sm">
        {RATINGS.map((key) => (
          <div key={key} className="flex justify-between gap-3">
            <dt className="text-muted">{t(`survey.rating.${key}`)}</dt>
            <dd className="tabular-nums">{formatRating(s.ratings?.[key] ?? null)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
          <dt>{t('surveys.cardAverage')}</dt>
          <dd className="tabular-nums" data-testid="survey-average">{formatRating(s.average)}</dd>
        </div>
      </dl>

      <section aria-label={t('surveys.notes')} className="space-y-2 border-t border-line pt-3">
        <h4 className="text-sm font-semibold">{t('surveys.notes')}</h4>
        {s.notes.length > 0 && (
          <ul className="space-y-2">
            {s.notes.map((n) => (
              <li key={n.id} className="space-y-1 rounded-control bg-background p-3 text-sm">
                <p className="whitespace-pre-line break-words">{n.text}</p>
                <p className="flex flex-wrap gap-x-3 text-xs text-muted">
                  <span className="break-all">{n.author}</span>
                  <span className="tabular-nums">{fmt.dateTime(n.createdAt, timezone)}</span>
                </p>
                {deleting === n.id ? (
                  <div role="group" aria-label={t('surveys.note.delete')} className="flex flex-wrap items-center gap-2">
                    <span className="flex-1">{t('surveys.note.deleteQuestion')}</span>
                    <button type="button" onClick={() => setDeleting(null)} className={`${button} bg-ink/5`}>
                      {t('common.cancel')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => void act('notes', () => deleteSurveyComment({ data: { id: n.id } }), () => setDeleting(null))} data-testid={`note-delete-confirm-${n.id}`} className={`${button} bg-cancelada text-on-status`}>
                      {t('surveys.note.deleteYes')}
                    </button>
                  </div>
                ) : (
                  <button type="button" disabled={busy} onClick={() => setDeleting(n.id)} data-testid={`note-delete-${n.id}`} className={`${button} bg-ink/5`}>
                    {t('surveys.note.delete')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void act('notes', () => addSurveyComment({ data: { surveyId: s.id, text } }), () => setText(''))
          }}
          className="space-y-2"
        >
          <label htmlFor={`note-${s.id}`} className="block text-sm font-medium">
            {t('surveys.note.new')}
          </label>
          <textarea
            id={`note-${s.id}`}
            name="note"
            rows={2}
            maxLength={NOTE_MAX}
            value={text}
            onChange={(e) => type(e.target.value)}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? `note-error-${s.id}` : undefined}
            className="w-full rounded-control bg-background p-3 text-sm outline-none focus:outline-2 focus:outline-primary"
          />
          {fieldError && (
            <p id={`note-error-${s.id}`} role="alert" data-testid="note-error" className="text-sm text-cancelada">
              {fieldError}
            </p>
          )}
          <button type="submit" disabled={busy} data-testid="note-add" className={`${button} bg-ink/5`}>
            {t('surveys.note.add')}
          </button>
        </form>
      </section>
      {error?.at === 'notes' && errorLine}
      {onDismiss && (
        <button type="button" onClick={onDismiss} data-testid="survey-dismiss" className={`${button} w-full bg-ink/5`}>
          {t('common.close')}
        </button>
      )}
    </li>
  )
}
