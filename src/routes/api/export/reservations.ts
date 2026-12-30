import { createFileRoute } from '@tanstack/react-router'
import { exportResponse } from '../../../server/export-http'
import { platformDb } from '../../../server/platform-db'

// CSV of the reservations with the criteria of the screen (query string), for users with the customers permission.
export const Route = createFileRoute('/api/export/reservations')({
  server: { handlers: { GET: async ({ request }) => exportResponse(platformDb(), request, 'exportReservations') } },
})
