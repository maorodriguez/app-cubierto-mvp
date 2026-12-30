import type { DatabaseSync } from 'node:sqlite'
import { BUSY_MS } from './migrate.ts'
import { publicBaseUrl } from './public-address.ts'
import { readPublicPageSwitch } from './public-page.ts'
import { logFailure } from './server-failure.ts'
import { getTenant } from './tenants.ts'
import { timeIn, todayIn } from '../lib/dates.ts'
import type { ScanRows } from '../lib/metrics.ts'
import { qrAddress } from '../lib/qr.ts'

// QR scans (docs/public-page.md): a number per local date and hour, nothing about who scanned. The headers are read and dropped.

// Robots and link previews. "Cubot" is a phone brand.
const ROBOT = /(?<!cu)bot|crawl|spider|preview|externalhit|whatsapp|curl|wget|python/i

// The request being answered is the load of the restaurant's page with the marker. The server function called from the
// browser or by hand has an address of its own, so it never is.
export function isScan(request: Request, slug: string): boolean {
  const { method, headers } = request
  const url = new URL(request.url)
  const agent = headers.get('user-agent')
  const dest = headers.get('sec-fetch-dest')
  return (
    method === 'GET' &&
    url.pathname === `/r/${slug}` &&
    url.searchParams.get('src') === 'qr' &&
    !!agent &&
    !ROBOT.test(agent) &&
    !/prefetch/i.test(`${headers.get('sec-purpose')} ${headers.get('purpose')}`) &&
    (dest === null || dest.toLowerCase() === 'document')
  )
}

export function recordScan(db: DatabaseSync, tz: string, now = Date.now()): void {
  db.prepare('INSERT INTO qr_scans (date, hour, count) VALUES (?, ?, 1) ON CONFLICT (date, hour) DO UPDATE SET count = count + 1').run(todayIn(tz, now), Number(timeIn(tz, now).slice(0, 2)))
}

// What the "Métricas QR" tab reads: the years with scans, and the period grouped by date and by hour.
export const scanYears = (db: DatabaseSync): number[] =>
  (db.prepare('SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM qr_scans ORDER BY y').all() as { y: number }[]).map((r) => r.y)

export function scanRows(db: DatabaseSync, { from, to }: { from: string; to: string }): ScanRows {
  const by = <K extends 'date' | 'hour'>(column: K) =>
    db.prepare(`SELECT ${column}, SUM(count) AS count FROM qr_scans WHERE date BETWEEN ? AND ? GROUP BY ${column}`).all(from, to).map((r) => ({ ...r })) as ScanRows[K extends 'date' ? 'byDate' : 'byHour']
  return { byDate: by('date'), byHour: by('hour') }
}

// node:sqlite is synchronous: while the count waits for a lock, the whole server waits with it.
// shortcut: a lock held longer than this loses the scan (logged); retry it later if the log shows that happening.
const SCAN_BUSY_MS = 100

// A scan that cannot be stored never costs the visitor the page: one log line, with nothing of theirs in it.
export function countScan(request: Request, slug: string, { db, tz }: { db: DatabaseSync; tz: string }): void {
  if (!isScan(request, slug)) return
  try {
    db.exec(`PRAGMA busy_timeout = ${SCAN_BUSY_MS}`)
    recordScan(db, tz)
  } catch (err) {
    logFailure(`[qr] could not count a scan of ${slug}: ${(err as Error).message}`)
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`) // the connection is shared with the restaurant's other writes
  }
}

export type QrTarget = { pageOn: boolean } & ({ available: false } | { available: true; slug: string; address: string })

// What the restaurant's QR card shows: `tenantId` comes from the session. Without a public address there is nothing to encode.
export function qrTarget(platform: DatabaseSync, tenantId: number, env: NodeJS.ProcessEnv = process.env): QrTarget {
  const pageOn = readPublicPageSwitch(platform, tenantId).on
  const base = publicBaseUrl(env)
  if (!base) return { pageOn, available: false }
  const { slug } = getTenant(platform, tenantId)!
  return { pageOn, available: true, slug, address: qrAddress(`${base}/r/${slug}`) }
}
