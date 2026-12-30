import type { DatabaseSync } from 'node:sqlite'
import type { MetricRow } from '../lib/metrics.ts'
import { todayIn } from '../lib/dates.ts'

export type MetricRows = { rows: MetricRow[]; today: string; timezone: string }

export const metricYears = (db: DatabaseSync): number[] =>
  (db.prepare("SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM bookings WHERE date IS NOT NULL ORDER BY y").all() as { y: number }[]).map((r) => r.y)

// Grouped rows; all the aggregation (segments, statuses, series) lives in src/lib/metrics.ts.
export function getMetricRows(db: DatabaseSync, range: { from: string; to: string }, timezone: string): MetricRows {
  const rows = db
    .prepare(
      `SELECT type, status, origin, date, COUNT(*) AS count, SUM(pax) AS pax
       FROM bookings
       WHERE date BETWEEN ? AND ?
       GROUP BY type, status, origin, date
       ORDER BY date, type, status, origin`,
    )
    .all(range.from, range.to) as MetricRow[]
  return { rows: rows.map((r) => ({ ...r, count: Number(r.count), pax: Number(r.pax) })), today: todayIn(timezone), timezone }
}
