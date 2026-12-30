# Public page (`/r/<slug>`)

A read-only page for diners: the restaurant's name, address, opening hours, phone and email. Server-rendered, in Spanish, with no booking, no sign-in, no link into the application and nothing loaded from another host. Code: `src/server/public-page.ts`, `getPublicPage` in `src/server/api.ts`, `src/routes/_public*.tsx`.

**Every restaurant starts with its page off** until its administrator turns it on in Configuración.

## The section in Configuración

"Página pública", first in the Información tab of `/settings` (permission `settings`: administrators only). Code: `src/components/config/public-page-editor.tsx`, `src/server/public-profile.ts`; server functions `getPublicProfile`, `setPublicPage`, `savePublicProfile`. The restaurant is always the session's.

- **Switch** ("Página visible para cualquiera"), saved when used, with no confirmation. It applies from the next visit: on, anyone with the address sees the page; off, the address answers like an unknown one. The link to the page shows only while it is on. It shows who last changed it and when, and each change adds a `regla` line to Seguimiento.
- A change over a newer one is refused and the stored value is shown. After a refused or failed change the section reads the switch again (called directly, so typed contact details stay); only for a failed change, whose answer may have been lost, is the value asked for reported as saved. If that read fails too, a message with "Reintentar" replaces the switch and the link.
- **Contact details**, saved apart with "Guardar": address (one line, up to 200 characters), phone (6 to 15 digits with optional leading `+`, spaces, hyphens and parentheses, up to 40 characters, kept as typed) and email (up to 254). All optional, trimmed; empty removes. The same schema checks the form and the server (`src/lib/public-contact.ts`). A save over a newer one is refused.

## Data

| Field | From | When missing |
|---|---|---|
| Name | `tenants.name` (platform) | Cannot be missing |
| Address, phone, email | `public_contact`, one row in the restaurant's database (migration `025`) | Left out |
| Hours | `schedules`, kind `atencion` (never booking hours; date exceptions are not shown) | No day defined: left out. Some: the others read "Por confirmar" |

With only the name, the page adds that the restaurant has not published its details yet. The switch is `tenants.public_page` (0 or 1, default 0), with `public_page_updated_at` and `public_page_updated_by` (platform migration `007`).

## States

| Case | Answer |
|---|---|
| Unknown, malformed, suspended, deleted or switched off | The same 404: one indexed query, no database opened, nothing logged |
| Page on, database missing or not opening | 503 with "temporarily unavailable"; the reason only in the server log; no file is created |
| Any other failure | 500 and the shared load-error screen with its retry |
| Over the request limit | 429 with `Retry-After` |

- The fixed parts of the path and the slug match their exact case. `/R/<slug>` is the application's ordinary not-found page; `/r/Casa` is an unknown slug. Every public route sets `caseSensitive: true` (`test/public-page-ui.test.ts`). Every other screen with capitals in its path redirects to the lower case one, query as typed (`lowerCaseAddress`, `src/lib/not-found.ts`); server routes (`/healthz`, `/api/...`) answer directly in any case. A percent-escaped letter is read as that letter (`/metrics/%51R`, `/%72/<slug>/...`): those addresses redirect too, diners' pages keeping their case.
- A path the server cannot percent-decode (`/r/%E0`) is refused with 400 before any route, as anywhere in the app.
- Under `/r` the language is Spanish and the look is the default one (light or dark by the device) for everyone; cookies, session and browser language are not read. The not-found page has no link.
- `?src=qr` is the marker of the restaurant's QR: the page is the same, and the load is counted ("QR scans").

## QR scans

One scan is one load of `/r/<slug>?src=qr` answered with the page. It adds one to the restaurant's counter for its local date and hour (`src/server/qr-scans.ts`). Repeated loads count.

- **Stored:** table `qr_scans` in the restaurant's database (migration `028`): date, hour and a number. No row per visit, IP address, user agent, referrer, identifier or cookie. Kept without expiry, at most 8,784 rows a year.
- **Not counted:** `HEAD`, the server function called from the browser or by hand (the retry button too), other pages under the restaurant (surveys), error answers (404, 429, 500, 503), a `User-Agent` that is missing or names a robot or preview (bot, crawl, spider, preview, externalhit, whatsapp, curl, wget, python; "Cubot" is a phone and counts), `Sec-Purpose` or `Purpose` with `prefetch`, and a `Sec-Fetch-Dest` other than `document`.
- **Page off:** the same 404 as an unknown slug: no database opened, nothing written or logged.
- A counter that cannot be written is one log line, with the slug and the cause; the page is served. The write waits at most 100 ms for a database lock (the server answers nothing else meanwhile), so a scan that meets a longer one is not counted.
- Once the page shows, the browser drops the marker from the address bar without asking the server, so a reload or a forwarded link is an ordinary visit. The 404, 429, 503 and error screens keep it; without scripts it stays.

## Headers

Every answer under `/r` carries `Cache-Control: no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`, plus the security headers of every route (`routeRules` in `vite.config.ts`). The exception is a path with a broken percent escape (`/r/%E0`): the server refuses it with a bare 400 before any route, with none of these headers. A direct call to `getPublicPage` also answers `Cache-Control: no-store`.

## Request limit

120 requests per minute per client address (`publicThrottle`, its own counter: it never locks staff sign-in or recovery), counted before the slug is looked at, on page loads and direct calls alike. A payload the framework cannot decode fails before the function and is not counted. The address comes from `clientIp`, so a wrong `TRUST_PROXY` puts every diner under one.

## Contract for surveys (G7) and QR (G8)

- Public pages live under `/r/<slug>/…`; the survey page is `/r/<slug>/survey/<token>`. The slug chooses the database and the token is searched only there. The `/r/**` headers already apply.
- Two resolvers, the only ways a public route gets a database. Both require an active, not deleted restaurant and return `{ db, tenantId, name, tz }` or null; `tenantId` never leaves the server.

| | `publicRestaurant(platform, slug)` | `surveyRestaurant(platform, slug)` |
|---|---|---|
| For | The page and counting scans | Survey tokens, nothing else |
| Switch | Respects it | Ignores it and also returns `pageOn` |
| Database missing or not opening | Throws `TenantUnavailableError` | The same with the page on; with it off, null and one log line |

- A **real token** is one this restaurant issued and has not replaced. Only with one, page on or off, a used link reads "Ya respondiste esta encuesta" and an expired one "Este enlace venció". Unknown, foreign and replaced tokens, malformed ones and an address with no token get exactly the not-found answer of an unknown slug: same status, text and headers, counted the same way. Check the token's shape before resolving.
- With the page off, survey links keep working: the answer page shows only the restaurant's name and no link to `/r/<slug>`. QR scans get the 404 and are not counted.
- G8: with the page off, the "Métricas QR" tab says that the page is off and, while a code is shown, that the code leads nowhere until it is turned on. The QR can still be downloaded, with that note, but only when the application has a public address (`docs/surveys.md`, "The QR").
- Each public server function calls its limit first (`publicThrottle`; sending a survey answer has `surveyThrottle`, `docs/surveys.md`), accepts any input, returns refusals as values and is listed in `PUBLIC_OPERATIONS`.
- A scan is counted only on the document request, after the limit and `publicRestaurant`.
