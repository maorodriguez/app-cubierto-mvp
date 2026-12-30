import { createFileRoute, notFound } from '@tanstack/react-router'
import { getPublicSurvey } from '../server/api'
import { SurveyPage } from '../components/surveys/survey-page'

// A survey address without its token: the counted "not found" of any link that is not one, not the router's own 404.
export const Route = createFileRoute('/_public/r/$slug/survey/')({
  caseSensitive: true,
  loader: async ({ params }) => {
    const answer = await getPublicSurvey({ data: { slug: params.slug } })
    if (answer.state === 'not-found') throw notFound()
    return answer
  },
  component: NoToken,
})

// Only the refusals get here (too many visits, unavailable): without a token there is no other answer.
function NoToken() {
  const { slug } = Route.useParams()
  return <SurveyPage answer={Route.useLoaderData()} slug={slug} token="" src={undefined} />
}
