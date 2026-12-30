# Customers (`/customers`)

Screen `src/routes/_app.customers.tsx`: the restaurant's customer base. It has two tabs (`view`): the customer base and the "Base de reservas" (see below). Open sessions of the staff are not part of this screen: they are in Configuración (`docs/auth.md`, "Open sessions").

## Model (`migrations/004` and `007_customers_crm.sql`)

`customers(id, name, country_code, phone, email, birthday, vip, notes, search, created_at, updated_at, updated_by)`, unique by `(country_code, phone)`.

- `birthday` is `MM-DD`, **without a year** on purpose (the date of birth is not stored); the form asks for it with day and month selectors and the screen shows it as `dd/mm`.
- `vip` is 0 or 1; `notes` up to 500 characters.
- `search` is the normalized name (no accents, lowercase) + phone + lowercase email, maintained by `searchText` in `src/server/customers.ts` when creating, editing and when a customer's email is completed. Every customer search (booking form, this list and its export, the booking database, surveys) uses `customerTextMatch`: it looks in `search` and in dialing code + phone from the start, so "+57 300 123 4567", as the screens show a number, finds it. The text as typed is always looked for in `search` too, so a name written like a phone ("+ 1") is found.

Customers are still created when booking (`findOrCreateCustomer`, which **reuses** whoever already has that phone without overwriting their data). Creating from the customer base (`createCustomer`) **rejects** a phone already in use ("Ya existe un cliente con ese teléfono").

## Figure definitions

- **Bookings**: the customer's reservations (not walk-ins) excluding cancelled ones.
- **Arrived**: reservations with status `sentada` (seated) or `finalizada` (finished).
- **Last**: most recent date, not cancelled and not after today. **Next**: closest date from today among those still `proxima` (upcoming).
- **Returning**: two or more arrivals. **New**: the rest. The five cards (total, returning, new, VIP, blacklist) count **all** customers and do not depend on the search or the filters; they are not links and do not filter. **Blacklist** is the customers with the blacklist mark, a subset of the total (one may also count as returning, new or VIP).

"Today" is the one in the restaurant's time zone (`TIMEZONE`).

If the screen cannot load it shows the app's shared load-failure screen (`src/components/load-error.tsx`, the router's default error component on every route): a translated message with a retry button, never the error's text.

## List, search and filters

`listCustomers(db, filters, today)`: one aggregate query, 25 per page, ordered by name (accent-insensitive), most bookings or most recent last booking (name breaks ties). An out-of-range page is clamped to the last one. The criteria go in the URL (`q`, `vip`, `blocked`, `tag`, `email`, `birthday`, `sort`, `page`, `customer`); an invalid value is ignored, default values are not written and any criteria change goes back to page 1. The text search waits 300 ms before going to the URL.

## Detail and management

`?customer=<id>` opens a side panel (`getCustomerDetail`) with the data, the figures and the history (the last 100 bookings, most recent to oldest, shown 10 at a time with "Show more"). From the row and from the detail you can edit and set or remove the VIP mark (`setCustomerVip`, idempotent). `updateCustomer` replaces the seven fields, checks the phone against other customers and records `updated_at` and `updated_by`; bookings stay linked by `customer_id`.

## Blacklist ("Lista negra", `customer-blacklist`)

`migrations/017_customer_blacklist.sql` adds `blocked` (0/1), `blocked_reason` (optional, up to 200 characters), `blocked_at` and `blocked_by` to `customers`.

- **Mark**: `setCustomerBlocked(db, id, { blocked, reason }, userId)` (server function `setCustomerBlocked`, capability `customers`, so a host cannot). Idempotent like the VIP mark: marking again with the same reason (or none) writes nothing, with another reason it replaces it; removing it clears the reason; every real change records who and when. From the row ("Lista negra" button) and the detail: adding opens `BlockDialog` (optional reason, inline errors, the dialog stays open on a failed call); removing goes straight to the server and a failure shows a page alert. The list refreshes in `finally`, unless the server does not answer: then what was typed stays on screen.
- **Rejection**: `createReservation` rejects a customer whose dialing code + phone belong to a blacklisted customer (whatever the name), with "El cliente está en la lista negra: <motivo>" on the `customer.phone` field, before any availability check; nothing is created. Walk-ins have no customer, and existing reservations are untouched (no retroactive effect: they can still be seated, edited, moved and cancelled). Identity is `(country_code, phone)`: the same number with another dialing code is another customer.
- **Badge**: `BlockedBadge` (text "Lista negra", `cancelada` role color) on panel cards, List rows, the customer list and detail (the detail also shows the reason), the bookings database and the form suggestions. In bookings it is the mark the customer had when the booking was loaded, like VIP. The reason is only loaded by the customer queries, not by the live booking summaries.
- **Filter**: `blocked=blocked|no` in the URL (`customersSearchSchema`, `CustomerFilters.blocked`, `conditions()`), combinable, also applied to the export. The summary card does not filter.
- **Export**: customers get "Lista negra" (yes/no) and "Motivo de lista negra", reservations "Cliente en lista negra", appended after the existing columns.
- Identity: the dialing code is normalized by the shared schema (leading zeros dropped, `+057` is `+57`) on every entry point (reservation, create and edit customer), so the format cannot dodge the mark. The national trunk prefix (`0300…` vs `300…`) is NOT normalized: a leading 0 is a real digit in some countries (for example Italy), so stripping it would create false matches; it stays a known limit.
- Known limits: someone can avoid the mark with another phone number; there is no history of marks beyond the last who/when, and the detail does not show who and when (they are stored).

## Tags ("Etiquetas", `customer-tags`)

`migrations/018_customer_tags.sql`: `tags(id, name, name_key UNIQUE, created_at)` and `customer_tags(customer_id, tag_id)` (both foreign keys `ON DELETE CASCADE`). Rules in `src/lib/tags.ts`, operations in `src/server/tags.ts` (customer integration in `src/server/customers.ts`).

- **Names**: trimmed, inner spaces collapsed, 1 to 30 characters, unique ignoring case and accents (`name_key` = `normalize` of the name); the typed casing is what is shown. A tag can be renamed to a different case or accents of itself, not to another tag's name. At most **30 tags** per restaurant and **10 per customer**; errors come back as messages with a field error (`name`, `tagIds`).
- **Assign**: from the detail panel (`TagPicker`, saves at once through `setCustomerTags`, which replaces the customer's set and touches nothing else) and from the customer form (the form sends `tagIds`; absent means "leave the tags alone"; an invalid set saves nothing). A tag created inline is created at once on the server, so it stays even if the form is cancelled (it then shows with 0 customers in the manager). Tag changes do not set `updated_at/updated_by`.
- **Manager**: the "Etiquetas" button of `/customers` opens `TagManager`: create, rename inline, delete with an inline confirmation that states how many customers lose the tag (`deleteTag` removes the assignments and returns the count). Every call has a catch with a generic message and the list reloads in `finally`, unless the server does not answer: then what was typed stays on screen.
- **Chips**: `TagChips` in the list row (up to 3 and "+N" with the hidden names in `title` and `aria-label`) and in the detail. Chips are text on neutral role colors.
- **Filter**: `tag=<id>` in the URL (`customersSearchSchema`, `CustomerFilters.tag`, `conditions()`); one tag, combinable. An unknown id is ignored on the server and by the screen.
- **Export**: a last "Etiquetas" column (names by name joined with "; ", each neutralized with `neutralizeFormula` so a formula-like name stays safe even when it is not first); the filter `tag` applies to the file.
- **Integrity**: create, update and `setCustomerTags` are atomic (`inTransaction`); a `UNIQUE` clash on a tag name is the duplicate-name error. The tag key uses NFKC + accent/case folding. The 30-character limit counts UTF-16 units in the app and code points in the SQL `CHECK` (the app is stricter). After a delete the manager shows how many customers lost the tag.
- **Hardening** (`customers-hardening`): a name of only combining marks (empty key) is rejected; the customer form sends `tagIds` only when the picker was touched and only ids that still exist (the list plus the ones created in that form; `tagIdsToSend` in `src/lib/tags.ts`), and when the server answers "the tag does not exist" (not for the 10-tag limit) it reloads the tag list and clears that error so saving again works; the manager and the picker use `aria-disabled` instead of `disabled`, rescue focus after a reload (`use-modal-focus.ts`) and the manager returns it to its opener; "+N" is `role="img"` and the delete confirmation a labelled `group`. A ";" in a tag name is allowed and is ambiguous with the export separator (accepted limitation). Migration `021_normalize_country_codes.sql` rewrites stored dialing codes without leading zeros, merging colliding customers (oldest kept; bookings and tags moved; blacklist and VIP inherited; missing email, birthday and notes filled); a merged customer may end with more than 10 tags.
- **Permissions**: `getTags`, `createTag`, `renameTag`, `deleteTag` and `setCustomerTags` are all `customers` (a host cannot).
- Out of scope: colors, groups, several tags in the filter, bulk assignment, tags on reservations and in the booking form, an audit of tag changes.

## VIP in reservations

`ReservationCustomer` carries `vip`; `VipBadge` is shown on the panel card, in the List row and in the customer suggestions of the reservation form. The mark is the one the customer had when the reservation was loaded or received: a later change shows up on reload.

## Reservation database (`?view=bookings`)

Second tab of `/customers`: all reservations (not walk-ins), of any date and status, from most recent to oldest (`date, time, id` descending), 25 per page. Switching tabs navigates with a clean URL, so each one starts without criteria; `view` only accepts `bookings` and any other value shows the customer base.

- **Data**: `listReservationRecords(db, filters, today)` in `src/server/reservation-database.ts` joins `bookings` with `customers`, `tables`, `zones` and `users` in one query with a dynamic `WHERE`, `COUNT(*)` and a clamped page. The zones and tables in the selectors come from `getRecordOptions`.
- **Columns**: name (opens the customer detail with `?customer=`), date, time, people, table, zone, status, origin, phone, email, birthday, creation date (in the restaurant's time zone) and who created it. Missing email and birthday are shown as a dash. The table scrolls inside its container and the name stays fixed on the left.
- **Criteria** (`src/lib/reservation-database.ts`, `normalizeRecordFilters`): `q` (name, phone or email, accent- and case-insensitive), `from`/`to` (both inclusive, each optional), `status`, `zone`, `table`, `origin`, `min`/`max` people and `birthday` (customer's birthday in today's month). An invalid value is ignored; `from` after `to` or `min` greater than `max` ignore the whole pair (the screen keeps both people numbers in the URL and the boxes, `screenRecordFilters`); a table from another zone gives no results. Default values are not written to the URL and any change goes back to page 1.
- **"Creada por"** (created by) is the email of the restaurant user who created it (`created_by`): today no reservation is created by the customer. When that exists, it will need to be distinguished.

Out of scope for this tab: sex, ID document, decorations, experiences, shift, "Asignado por", prepurchases, sorting by column, filter by country code, editing or cancelling from the table and live updates.

## CSV export

"Exportar CSV" on both tabs: a plain link (`src/components/customers/export-link.tsx`, inside each filter bar, built from what the boxes show and not from the URL that lags 300 ms behind; without the `download` attribute, since `Content-Disposition: attachment` already forces the download and an expired session then shows the text answer) to `GET /api/export/customers` or `/api/export/reservations` with the criteria on screen in the query string (without the page and the open customer). The server routes (`src/routes/api/export/`) authenticate with the session cookie and check the `customers` permission through `authorizedRouteContext` and `ROUTE_OPERATIONS` (`src/server/access.ts`; 401 without a session, 403 for a role without it, so a host cannot download). The data comes from `listCustomerRows` / `listRecordRows` (the same filters and order as the screen, **all pages**, up to `EXPORT_MAX_ROWS` = 50,000; beyond that the file is cut and the response carries `X-Export-Truncated: 1`).

- **Format** (`src/lib/csv.ts`, pure): UTF-8 with a byte-order mark, semicolon separated (a spreadsheet program set to Spanish opens it in columns; the metrics download uses the same writer), CRLF, RFC 4180 quoting. A text cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading apostrophe so a spreadsheet never evaluates it (OWASP CSV injection); numbers are never altered. Leading whitespace, zero-width characters and fullwidth look-alikes do not hide a formula. The same applies after a comma, a tab, a line break or a quote inside a text (`Ana,=1+1` is written `Ana,'=1+1`): a spreadsheet program set to a comma or tab list separator splits there. The consequence is that free text starting with `-` or `+` (a note like `- sin gluten`, an email like `+tag@x.co`) is exported with the apostrophe: an accepted trade-off. So an exported cell can hold an apostrophe that is not in the data: it is added only while the file is written (never to what is stored or shown), so the file cannot run formulas in a spreadsheet. The dialing code is written without its `+`. Only plain digits in the query string count as numbers, so the export filters exactly as the screen does.
- **Columns**, with the header and the status, origin and yes/no values in the viewer's language (`export.*` texts): customers: name, country code, phone, email, birthday month and birthday day (two plain numbers: a text like `14/03` would be turned into a date, or have day and month swapped, by a spreadsheet), VIP, notes, bookings, arrivals, last, next, blacklist, blacklist reason and tags (the last three columns are appended at the end). Reservations: date, time, people, table, zone, status, origin, customer, country code, phone, email, birthday month and day, notes, created (`YYYY-MM-DD HH:MM` in the restaurant's time zone), created by, customer blacklisted. Dates are ISO so spreadsheets sort them.
- **Final column order of the customer export**: name, country code, phone, email, birthday month, birthday day, VIP, notes, bookings, arrived, last, next, blacklist, blacklist reason, tags.
- **Failure**: if a file cannot be built, the answer is 500 with "No se pudo generar el archivo. Inténtalo más tarde" (in the user's language; in Spanish, the default language, when the export's own authentication fails) and the cause goes to the server log.
- **File name**: `customers-YYYY-MM-DD.csv` / `reservations-YYYY-MM-DD.csv` (restaurant's today). `Cache-Control: no-store`.
- `src/server/export.ts` builds the files (`exportCustomersCsv`, `exportReservationsCsv`, `searchFromQuery`) and `src/server/export-http.ts` the responses. The rows are loaded in memory before the file is built (about tens of MB at the cap, and the synchronous query blocks the server for that moment): acceptable for the MVP; streaming with `.iterate()` is the next step if exports grow. Known spreadsheet behavior, accepted: phone numbers of 12 or more digits show in scientific notation and a leading zero is lost (the dialing code is its own column); the 50,000-row cut is only visible in the `X-Export-Truncated` header, not in the page. There is no record of who exported.

## Out of scope

Recommended, diner status, subscription and marketing, deleting, merging and importing customers, choosing the columns of the export, native spreadsheet files, scheduled or emailed exports, an audit record of exports, and customer-base filters by date range or by minimum and maximum.
