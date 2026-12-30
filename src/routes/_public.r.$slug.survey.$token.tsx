import { createFileRoute, notFound } from '@tanstack/react-router'
import { getPublicSurvey } from '../server/api'
import { SurveyPage } from '../components/surveys/survey-page'
import { publicPageSearchSchema } from '../lib/route-search'

export const Route = createFileRoute('/_public/r/$slug/survey/$token')({
  caseSensitive: true,
  validateSearch: publicPageSearchSchema,
  loader: async ({ params }) => {
    const answer = await getPublicSurvey({ data: { slug: params.slug, token: params.token } })
    if (answer.state === 'not-found') throw notFound()
    return answer
  },
  head: ({ loaderData }) => (loaderData && 'name' in loaderData ? { meta: [{ title: loaderData.name }] } : {}),
  component: Survey,
})

function Survey() {
  const { slug, token } = Route.useParams()
  const { src } = Route.useSearch()
  return <SurveyPage answer={Route.useLoaderData()} slug={slug} token={token} src={src} />
}
