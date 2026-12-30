import { createFileRoute } from '@tanstack/react-router'
import { exportResponse } from '../../../server/export-http'
import { platformDb } from '../../../server/platform-db'

// CSV of the figures of /metrics with the criteria of the screen (query string), for users with the metrics permission.
export const Route = createFileRoute('/api/export/metrics')({
  server: { handlers: { GET: async ({ request }) => exportResponse(platformDb(), request, 'exportMetrics') } },
})
