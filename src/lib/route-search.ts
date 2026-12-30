import { z } from 'zod'
import { isValidDate } from './dates.ts'
import { SURVEY_SORTS, SURVEY_STATUSES } from './surveys.ts'

// Search parameters (URL state) of each screen. Every invalid or unknown value is ignored (.catch) and falls back to the
// default; parameters with other names, such as the former Spanish ones, are dropped by the schema.

// Reservations: zone and date survive reloads and can be shared; the view falls back to the map.
export const reservationsSearchSchema = z.object({
  zone: z.number().int().optional().catch(undefined),
  date: z.string().refine(isValidDate).optional().catch(undefined),
  // View of the screen; an unknown value falls back to Map.
  view: z.enum(['map', 'list', 'timeline']).optional().catch(undefined),
  // Map's bookings panel; no value means open.
  panel: z.literal('collapsed').optional().catch(undefined),
})

// Each criterion lives in the URL (the list is server-side); an invalid value is ignored and default values are not written.
export const customersSearchSchema = z.object({
  q: z.string().max(100).optional().catch(undefined),
  vip: z.enum(['vip', 'no']).optional().catch(undefined),
  blocked: z.enum(['blocked', 'no']).optional().catch(undefined),
  tag: z.number().int().optional().catch(undefined),
  email: z.enum(['with', 'without']).optional().catch(undefined),
  birthday: z.literal(true).optional().catch(undefined),
  sort: z.enum(['bookings', 'last']).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
  customer: z.number().int().optional().catch(undefined),
  // Bookings database: each criterion is validated with normalizeRecordFilters, which ignores anything invalid.
  view: z.literal('bookings').optional().catch(undefined),
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
  status: z.string().optional().catch(undefined),
  zone: z.number().int().optional().catch(undefined),
  table: z.string().optional().catch(undefined),
  origin: z.string().optional().catch(undefined),
  min: z.number().int().optional().catch(undefined),
  max: z.number().int().optional().catch(undefined),
})

// Each criterion lives in the URL; an invalid value is ignored and default values are not written.
export const metricsSearchSchema = z.object({
  year: z.number().int().optional().catch(undefined),
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
  segment: z.enum(['bookings', 'walkin', 'general']).optional().catch(undefined),
  unit: z.enum(['bookings', 'people']).optional().catch(undefined),
  status: z.enum(['total', 'effective', 'cancelled', 'noShow', 'pending']).optional().catch(undefined),
})

// /metrics/qr keeps only the period.
export const scanSearchSchema = metricsSearchSchema.pick({ year: true, from: true, to: true })

// Public pages: marks a visit from a scanned code. The restaurant's page counts it as a scan; a survey stores it as the answer's origin.
export const publicPageSearchSchema = z.object({ src: z.literal('qr').optional().catch(undefined) })

// Events: the selected day (default: today), the search, the filter (absent: all) and the page of the search results.
export const eventsSearchSchema = z.object({
  // Years 2000 to 2100, the bound of the metrics year: the calendar does date arithmetic around this day.
  date: z.string().refine((v) => isValidDate(v) && v >= '2000-01-01' && v <= '2100-12-31').optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  status: z.enum(['active', 'inactive']).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
})

export type EventsCriteria = z.infer<typeof eventsSearchSchema>

// Settings: which tab is shown (information is the default).
export const settingsSearchSchema = z.object({ tab: z.enum(['information', 'tracking', 'sessions']).optional().catch(undefined) })

// Surveys: status, period (7 days unless said), search, sorting (most recent unless said) and page. With `view=metrics`, the
// Métricas tab: range (this month unless said), rating and with or without comment.
export const surveysSearchSchema = z.object({
  status: z.enum(SURVEY_STATUSES).optional().catch(undefined),
  days: z.union([z.literal(30), z.literal(90)]).optional().catch(undefined),
  from: z.string().refine(isValidDate).optional().catch(undefined),
  to: z.string().refine(isValidDate).optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  sort: z.enum(SURVEY_SORTS).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
  view: z.literal('metrics').optional().catch(undefined),
  rating: z.number().int().min(1).max(5).optional().catch(undefined),
  comments: z.enum(['with', 'without']).optional().catch(undefined),
})

export type SurveysSearch = z.infer<typeof surveysSearchSchema>
