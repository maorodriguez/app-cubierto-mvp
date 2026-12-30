# Metrics (`/metrics` and `/metrics/qr`)

Two tabs, "Métricas de reservas" (`/metrics`) and "Métricas QR" (`/metrics/qr`, below); changing tab keeps `year`, `from` and `to`. Permission `metrics` for both.

Screen `src/routes/_app.metrics.tsx` (tab strip and permission, for both tabs), `_app.metrics._bookings.tsx` (filter bar) and `_app.metrics._bookings.index.tsx` (figures): volume of the restaurant's reservations and walk-ins. No migration: everything comes from `bookings`. Out of scope: a CSV of scans, prepurchases, shifts and zone filter, period comparison and live updates.

## How it is computed

The server (`getMetricRows` in `src/server/metrics.ts`, exposed as `getMetrics`) runs **a single** `GROUP BY type, status, origin, date` with `date BETWEEN from AND to` (both inclusive) and returns `{ rows, today, timezone }`, session required. All aggregation lives in `src/lib/metrics.ts` (pure, with tests): segment, unit and status are computed on the client from the same rows, without requesting data again. The filter bar gets its years and today from `getMetricYears`, which does not depend on the period.

Each reservation or walk-in counts on the restaurant's **local date** (`TIMEZONE`, default America/Bogota).

## Definitions

- **Segment**: Reservations (default), Walk-in or General (both).
- **Unit**: count bookings (default) or people.
- **Effective**: reservations `sentada` (seated) or `finalizada` (finished); every walk-in is effective.
- **Cancelled**: `cancelada`.
- **No-shows**: still `proxima` (upcoming) with a date **before today** (not stored, inferred).
- **Pending**: still `proxima` from today onward.
- **Total**: all of them; the four statuses above add up to Total. For Walk-in, Total and Effective are all of them and the rest are zero.

## Period and URL

Year (default the current one; options: years with data plus the current one) and an optional range **within that year**. An invalid range (format, start after end, outside the year or with only one end) is ignored and the full year is used. A URL with a range and no year (a link saved earlier) takes the range's year, if both ends share it. Changing the year discards the range. With no year in the URL, the bar shows the year of the figures on screen, also on a page left open over New Year (both tabs). Parameters: `year, from, to, segment, unit, status`; default values are not written and an invalid value is ignored, except that a period the user picks is written with its year, also the current one (the server may be in the next year by the time it loads); that year alone does not show "Quitar filtros". Only `year`, `from` and `to` reload data; "Quitar filtros" goes back to all defaults.

## Content

- **Cards**: total and effective for the period in bookings and people; in General, one per type with its percentage of the effective ones. They do not depend on the unit or the status.
- **Origin** (Reservations only): six origins, with zeros, from highest to lowest according to the unit, with the chosen status.
- **Trend**: area by month (twelve points) or by day when the range is 62 days or less; one series per type in General; months and days without data are zero.
- **By day of the week**: Monday to Sunday; bars per origin (only those with data), one series in Walk-in, reservations versus walk-ins in General.
- **Legend** of each chart: count, percentage with one decimal (`30.1%`) and total.

## Download

"Exportar CSV" in the filter bar links to `GET /api/export/metrics` with `year, from, to, segment, status` (never `unit`: the file always has count and people).

- **Rows**: one per date, type, stored status and origin with data, in the order of `getMetricRows`; no totals row, no personal data.
- **Columns**: date (`YYYY-MM-DD`), type, status, origin (empty for walk-ins), count, people, in the user's language. An upcoming booking dated before today reads "No llegó" / "No-show".
- **Format**: UTF-8 with a byte-order mark, semicolons, CRLF (`src/lib/csv.ts`, shared with the other exports). A spreadsheet program set to a comma list separator needs the import dialog.
- **File name**: `metrics-<segment>-<from>_<to>.csv`.
- **Permission**: `metrics` (administrator). 401 without a session, 403 without the permission.
- **Failure**: 500 with a translated text; the cause goes to the server log.

## Loading and errors

A load slower than 1 s shows "Cargando…". On a change of year or range the filter bar stays mounted, with the message under it. Coming from another screen, the previous screen stays until the years arrive; then the filter bar shows, with the message under it while the figures load. A failed load shows the app's shared load-failure screen (`src/components/load-error.tsx`), with "Reintentar": under the filter bar when only the figures fail, in place of the whole screen when the years fail.

## Charts and accessibility

Custom SVG (no new dependencies). `ChartCard`, `useWidth`, `useHitFocus` (the chart is one tab stop) and `SrTable` of `src/components/metrics/chart-parts.tsx` are shared with the survey charts (`docs/surveys.md`), which use the card without its legend and draw their own marks and scale. `niceScale` is for the reservation charts. Categorical colors in fixed order (`--series-1…6` in `styles.css`, validated with the `dataviz` skill): Reservations blue and Walk-in orange in every segment; each origin keeps its color. Every chart has a text summary, an `sr-only` table, marks with the value on hover or focus (arrows, Home and End; the active bar gets an ink ring and no bar fades, so each keeps its contrast) and the message "Sin resultados para este periodo" when there is no data. Controls are at least 44px and there is no horizontal scrolling on mobile.

## Métricas QR (`/metrics/qr`)

Routes `_app.metrics.qr.tsx` (QR card, period bar) and `_app.metrics.qr.index.tsx` (figures), under the tab strip of `_app.metrics.tsx`. The scans of the restaurant's QR, as counted by the public page (`docs/public-page.md`): a number per local date and hour.

- **Period**: year, from, to and "Quitar filtros", with the rules of "Period and URL". Years offered: those with scans plus the current one (`getScanYears`).
- **Figures** (`getScanFigures`: the period grouped by date and by hour; `scanSummary` in `src/lib/metrics.ts`): total, the hour with most scans (the earliest on a tie, "Sin escaneos" without any), and three charts: over time (months, or days up to 62), by day of the week and by hour (0 to 23; a phone labels only some). One color, no legend, chart bodies shared with `/metrics` (`AreaBody`, `BarsBody`).
- **States**: as under "Loading and errors", with the tabs, the QR card and the period bar staying.
- **Public page off**: the QR card says so and links to Configuración; the stored figures show as with the page on.

## The restaurant's QR card

`src/components/metrics/qr-card.tsx`, with what `getQrTarget` (permission `metrics`) answers, between the tabs and the period bar. The code holds `<public address>/r/<slug>?src=qr` (public address: `docs/surveys.md`); preview and download are one PNG of at least 1000 px, `qr-<slug>.png`. With the public page off the card says so, also next to the note of a missing public address or of a code that cannot be made.
