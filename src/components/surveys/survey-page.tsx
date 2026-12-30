import { useEffect, useRef, useState } from 'react'
import { RATINGS, SURVEY_COMMENT_MAX, parseAnswer } from '../../lib/surveys'
import { submitPublicSurvey, type getPublicSurvey } from '../../server/api'
import type { Msg } from '../../i18n/core'
import { useT } from '../../i18n/react'
import { PublicRefusal } from '../public-refusal'
import { surveySendAnswer } from '../../lib/save-answer'

// The page of a survey link (docs/surveys.md). `answer` is what the server said about the link: nothing else reaches the browser.
type SurveyAnswer = Exclude<Awaited<ReturnType<typeof getPublicSurvey>>, { state: 'not-found' }>
type Props = { answer: SurveyAnswer; token: string; slug: string; src: 'qr' | undefined }

export function SurveyPage({ answer, ...link }: Props) {
  const { t } = useT()
  if (!('name' in answer)) return <PublicRefusal state={answer.state} />
  return (
    <div className="space-y-6">
      <h1 className="break-words text-2xl font-semibold">{answer.name}</h1>
      {answer.state === 'open' ? <SurveyForm {...link} /> : <p className="text-base">{t(`survey.public.${answer.state}`)}</p>}
    </div>
  )
}

const REFUSED = { used: 'survey.public.used', expired: 'survey.public.expired', 'not-found': 'survey.public.gone', throttled: 'survey.public.tooMany', unavailable: 'error.tenant.unavailable' } as const

// The fields are not controlled: what is chosen or typed before the scripts load stays.
function SurveyForm({ token, slug, src }: Omit<Props, 'answer'>) {
  const { t, tr } = useT()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, Msg>>({})
  const [length, setLength] = useState(0)
  const comment = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    setReady(true)
    setLength(comment.current?.value.length ?? 0)
  }, [])

  function refuse(form: HTMLFormElement, wrong: Record<string, Msg>) {
    setFields(wrong)
    form.querySelector<HTMLElement>(`[name="${Object.keys(wrong)[0]}"]`)?.focus()
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const data = new FormData(form)
    const values = { ...Object.fromEntries(RATINGS.map((key) => [key, Number(data.get(key) ?? 0)])), comment: String(data.get('comment') ?? '') }
    const parsed = parseAnswer(values)
    setError(null)
    if (!parsed.ok) return refuse(form, parsed.fields)
    setFields({})
    setBusy(true)
    try {
      const res = surveySendAnswer(await submitPublicSurvey({ data: { slug, token, src, ...values } }))
      if (res.state === 'sent') setSent(true)
      else if (res.state === 'invalid') refuse(form, res.fields)
      else setError(t(REFUSED[res.state]))
    } catch {
      setError(t('survey.public.failed'))
    }
    setBusy(false)
  }

  // `method`: should the browser ever send it by itself, the answers stay out of the address.
  const form = (
    <form method="post" onSubmit={submit} noValidate className="space-y-5">
      <p>{t('survey.public.intro')}</p>
      {RATINGS.map((key) => (
        <fieldset key={key} aria-describedby={fields[key] ? `${key}-error` : undefined} className="space-y-1">
          <legend className="text-base font-semibold">{t(`survey.rating.${key}`)}</legend>
          <div className="grid grid-cols-5 gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-control bg-surface has-checked:bg-primary has-checked:text-on-primary">
                <input type="radio" name={key} value={n} className="size-4 accent-primary" />
                <span className="tabular-nums">{n}</span>
              </label>
            ))}
          </div>
          {fields[key] && (
            <p id={`${key}-error`} role="alert" data-testid={`error-${key}`} className="text-sm text-cancelada">
              {tr(fields[key])}
            </p>
          )}
        </fieldset>
      ))}
      <div className="space-y-1">
        <label htmlFor="survey-comment" className="block text-base font-semibold">
          {t('survey.public.comment')}
        </label>
        <textarea
          id="survey-comment"
          name="comment"
          ref={comment}
          rows={4}
          maxLength={SURVEY_COMMENT_MAX}
          onChange={(e) => setLength(e.target.value.length)}
          aria-invalid={fields.comment ? true : undefined}
          aria-describedby="survey-comment-count"
          className="w-full rounded-control bg-surface p-3 text-base outline-none focus:outline-2 focus:outline-primary"
        />
        <p id="survey-comment-count" className="text-right text-xs tabular-nums text-muted">
          {length}/{SURVEY_COMMENT_MAX}
        </p>
        {fields.comment && (
          <p role="alert" data-testid="error-comment" className="text-sm text-cancelada">
            {tr(fields.comment)}
          </p>
        )}
      </div>
      <p className="text-sm text-muted">{t('survey.public.notice')}</p>
      {error && (
        <p role="alert" data-testid="survey-send-error" className="text-sm text-cancelada">
          {error}
        </p>
      )}
      <noscript>
        <p className="text-sm text-cancelada">{t('survey.public.noScript')}</p>
      </noscript>
      <button type="submit" disabled={!ready || busy} className="touch-target w-full rounded-control bg-primary px-5 text-base font-medium text-on-primary disabled:opacity-60">
        {t(busy ? 'survey.public.sending' : 'survey.public.send')}
      </button>
    </form>
  )
  return (
    <>
      <p role="status" data-testid="survey-thanks" className="text-base empty:!m-0">
        {sent && t('survey.public.thanks')}
      </p>
      {!sent && form}
    </>
  )
}
