import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import { getPublicPage } from '../server/api'
import { useT } from '../i18n/react'
import { PublicRefusal } from '../components/public-refusal'
import { publicPageSearchSchema } from '../lib/route-search'
import { weekdayMsg } from '../lib/availability'

export const Route = createFileRoute('/_public/r/$slug/')({
  caseSensitive: true,
  validateSearch: publicPageSearchSchema,
  loader: async ({ params }) => {
    const answer = await getPublicPage({ data: { slug: params.slug } })
    if (answer.state === 'not-found') throw notFound()
    return answer
  },
  head: ({ loaderData }) => (loaderData?.state === 'ok' ? { meta: [{ title: loaderData.page.name }] } : {}),
  component: PublicPage,
})

const link = 'inline-flex min-h-11 items-center break-all text-primary underline'

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function PublicPage() {
  const answer = Route.useLoaderData()
  const { t, tr } = useT()
  // The QR's marker goes once the page shows, so that a reload or a forwarded link is not another scan. History's own
  // method: the router patches the one on `history` and would load the page again.
  useEffect(() => {
    if (answer.state !== 'ok') return
    const url = new URL(location.href)
    if (url.searchParams.get('src') !== 'qr') return
    url.searchParams.delete('src')
    History.prototype.replaceState.call(history, history.state, '', url)
  }, [answer])
  if (answer.state !== 'ok') return <PublicRefusal state={answer.state} />
  const { name, address, hours, phone, email } = answer.page
  return (
    <div className="space-y-6">
      <h1 className="break-words text-2xl font-semibold">{name}</h1>
      {address && (
        <Block title={t('public.address')}>
          <p className="break-words">{address}</p>
        </Block>
      )}
      {hours && (
        <Block title={t('public.hours')}>
          <dl className="space-y-1">
            {hours.map(({ weekday, day }) => (
              <div key={weekday} className="flex justify-between gap-4">
                <dt className="first-letter:uppercase">{tr(weekdayMsg(weekday))}</dt>
                <dd className="text-right">{!day ? t('public.undefined') : day.open ? t('public.range', { start: day.start, end: day.end }) : t('public.closed')}</dd>
              </div>
            ))}
          </dl>
        </Block>
      )}
      {(phone || email) && (
        <Block title={t('public.contact')}>
          <ul>
            {phone && (
              <li>
                <a href={`tel:${phone.replace(/[^+\d]/g, '')}`} className={link}>{phone}</a>
              </li>
            )}
            {email && (
              <li>
                <a href={`mailto:${email}`} className={link}>{email}</a>
              </li>
            )}
          </ul>
        </Block>
      )}
      {!address && !hours && !phone && !email && <p>{t('public.empty')}</p>}
    </div>
  )
}
