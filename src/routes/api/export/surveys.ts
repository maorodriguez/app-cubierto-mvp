import { createFileRoute } from '@tanstack/react-router'
import { exportResponse } from '../../../server/export-http'
import { platformDb } from '../../../server/platform-db'

// CSV of the survey answers with the filters of the "Métricas" tab (query string), for users with the surveys' permission.
export const Route = createFileRoute('/api/export/surveys')({
  server: { handlers: { GET: async ({ request }) => exportResponse(platformDb(), request, 'exportSurveys') } },
})
