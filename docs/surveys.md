# Surveys (`/surveys` and `/r/<slug>/survey/<token>`)

Staff create one survey link per booking and share it by hand; the diner rates the visit once; administrators follow up in `/surveys`. The app sends nothing. Code: `src/server/surveys.ts`, `src/lib/surveys.ts`, `src/components/surveys/`, `src/routes/_public.r.$slug.survey.*`, `src/server/survey-list.ts`, `src/server/survey-metrics.ts`, `src/lib/survey-metrics.ts`, `src/routes/_app.surveys.tsx` (tabs) and `_app.surveys.index.tsx` (screens), migrations `026` and `027`.

## The link

- Only for a reservation that is seated or finished, never a walk-in. "Encuesta" is in the booking card (Map panel and Timeline) and in the "…" menu of the List, however long ago the booking finished. Permission: `floor`.
- 32 random bytes in base64url (43 characters). Only its SHA-256 is stored, so the link is visible only when it is created. Valid 7 days, single use.
- One working link per booking. "Crear otro enlace" asks to confirm, names the link it saw (refused if another device made one meanwhile) and keeps the survey's status. An answered survey gets no other link.
- The dialog puts the application's public address before the path; while there is none, the browser's own origin (such a link, created through an internal address, only works there).

## The QR

The dialog shows the link it has just created, plus `?src=qr`, as an SVG with a margin of 4 modules: black on white in every theme and mode. Nothing goes to another host. It is visible only while the link is. A code that cannot be made shows "No se pudo crear el código"; the link still copies.

No code is made without a **public address** (`publicBaseUrl` in `src/server/public-address.ts`, shared with the restaurant's QR card): the dialog says so and "Copiar enlace" keeps working. The address must meet this rule:

- `APP_URL`, without outer spaces, starts with `https://` (any case) and holds only a public host name, with optional final slashes: no user, port (`:443` and an empty `:` included), path, `?` or `#`. Refused: `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.lan`, `*.localdomain`, `*.home`, `*.corp`, `*.intranet`, `*.private`, `*.box`, `*.test`, `*.example`, `*.invalid`, and `intra`, `svc`, `ts.net` (Funnel names included), `localnet`, `mshome.net`, `arpa` (`home.arpa` included), `localdomain4`, `localdomain6`, `homenet`, `workgroup`, `onion`, `alt`, `nip.io`, `sslip.io`, `local-ip.sh`, `traefik.me`, `localtest.me`, `localtest.dev`, `lvh.me`, `lacolhost.com`, `localho.st`, `localhost.direct`, `localhost.tv`, `local.gd`, `lcl.host`, `l0pb.me`, `local.sisteminha.com`, `ddev.site`, `lndo.site`, `loopback.world`, `local-ip.co`, `backname.io` and `ip.es.io` with everything under them (public DNS names that lead back to the own computer or to any address; the list cannot be complete), names without a dot, every bare IP address, a host label with anything but letters, digits and inner hyphens (an accented name counts in its `xn--` form), and whitespace or a control character inside the value.

`APP_URL` is the only setting the QR reads; it needs no `MAIL_*` variable. A printed code keeps the address it was made with. Staff receive only whether the code is available and, if so, the address. `src/lib/qr.ts` is the only importer of `uqr`.

The longest survey address (30-character origin, 40-character slug) is 131 characters: a version 8 code, 49 modules a side. To see the failure on the built server, make the browser's `encodeURI` (which `uqr` calls) answer a text too long for any code, for the made-up host only. A too-long `APP_URL` is not used: a host that long cannot be proven unresolvable (the lookup answers `EINVAL`).

## The answer page

The restaurant's name, four ratings from 1 to 5 (Comida, Ambiente, Experiencia, Servicio, all required), an optional comment of up to 1000 characters (trimmed; blank is stored as `NULL`) and the sentence saying that the restaurant will see the answer with the booking. It works with the public page on or off and never says which. The rules of the public pages apply (`docs/public-page.md`). The send button is disabled until the page's scripts run.

`?src=qr` stores the origin `qr`; anything else stores `booking`.

## What each link answers (opening and sending)

| Case | Answer |
|---|---|
| Unknown, suspended or deleted restaurant; no token; malformed, unknown, foreign or replaced token | The not-found answer of an unknown slug |
| Answered (also past its expiry) | "Ya respondiste esta encuesta" |
| Unanswered and past its expiry | "Este enlace venció" |
| Unanswered and in time, booking no longer seated or finished | Not found; it works again if the booking is seated again |
| Database missing or not opening, or failing before the token is confirmed | Page on: 503 (500 if unexpected). Page off: not found, with a log line that holds no token |
| Open | The form |

The order is: request limit, token shape, restaurant, token, answered, expired, booking, ratings. The answer is stored by one `UPDATE` that requires "not answered", "not expired" and a seated or finished booking, so of two sends one is stored.

## Limits

Opening counts against the public pages' limit (120 a minute per address). Sending has its own: 60 per 15 minutes per address, counted before the data is read; over it, 429 with `Retry-After`. `getPublicSurvey` and `submitPublicSurvey` are both POST, so the token never goes in a `/_serverFn/…` address. The token does travel in the page's address, so a proxy's access log can hold it.

## The list (`/surveys`)

Permission `extras` (administrators) on the screen and on every function; answers never reach a host.

- Ten per page. A survey belongs to the date of its answer or, while unanswered, of its link, in the restaurant's time zone. Every answered survey is included; an unanswered one only while its booking is seated or finished.
- Period: last 7 days (default), 30, 90, or a range of up to 366 days, today included.
- Status filter; search by name, phone (with or without its dialing code) or email; most recent (default), oldest, best rated, worst rated. Equal ratings go by most recent, then by the newest record; unanswered ones go last by rating.
- The address holds the criteria (`status`, `days`, `from`, `to`, `q`, `sort`, `page`); defaults are not written and bad values are ignored.
- "Calificación general" covers every answer ever; "Calificación promedio" the period. Neither follows the status filter, the search or the sorting. Expanded, each shows ratings, comments and customers with a survey. No answers reads "N/A".

## Metrics (`/surveys?view=metrics`)

Permission `extras`, like the list. The tabs "Encuestas" and "Métricas" start each time with blank criteria. The address holds `from`, `to` (a range of up to 366 days), `rating` (1 to 5) and `comments` (`with`, `without`); bad values are ignored. "QR" figures count the answers sent from an address with `?src=qr`; the link dialog shows the survey link as a QR, blocked while the application has no public address.

- **What counts**: answered surveys, by the day stored with the answer, also those whose booking was later undone or cancelled. The **rating of a survey** is the mean of its four, rounded, halves up.
- **Period**: without a range, this month up to today, compared with the same days of last month (cut at its last day). With a range, the same number of days just before it. The filters apply to the comparison, the charts and the download.
- **Figures**: Calificación, Ambiente, Servicio, Comida (one decimal), answered surveys and comments received, each with its relative change, or a text when there is nothing to compare.
- **Charts**: QR against Reserva; average per day and origin (per month over 62 days); average per month of the year in which the period ends (the only one that ignores the range); share of each rating with the share of 4 and 5; that share per origin. No answers is a gap, not a zero. Values are printed next to the drawing or reachable with the arrow keys, each chart has a table for screen readers, and QR is striped as well as colored.
- **Words**: up to 30, from the 2000 most recent comments (the screen says when there are more). A word counts once per comment, ignoring case and accents, and needs 2 comments. Left out: fewer than 3 letters, digits, email and web addresses, English contractions, and the stop words of `src/lib/stop-words.ts`. A web address is a chunk with a scheme or `www.`, an ending that a path follows, or a country code or usual generic ending (`src/lib/survey-metrics.ts`); a capitalized ending ("excelente.Es") is read as a missing space. Endings that are also common words (`es`, `de`, `me`, `ni`, `it`, `us`) do not count on their own, so "rico.es" keeps "rico"; the price is that a bare `ejemplo.es` stays in the cloud (with `www.`, a scheme or a path it is left out). `rest` and `cafe` do count, so a missing space in "rico.cafe" drops both words ("rico.café" keeps them). No outside service.
- **Comment alerts**: positive (4 or 5), neutral (3) and negative (1 or 2) by the rating, never by the text; the 5 most recent positive and negative with date and rating, without the customer's data.
- **Download** (`GET /api/export/surveys`): one row per answer in the filters, most recent first: answer date, booking date, origin, the four ratings, the rating, the comment and the status. No name, phone, email or internal comment. Same format, limit and refusals as the other exports (`docs/metrics.md`). File: `surveys-<from>_<to>.csv`.

## Follow-up and internal comments

- Statuses `new` (initial), `in_progress`, `follow_up`, `replied`: blue, yellow, red, green. Only staff change them. A change made over a status someone else changed meanwhile is refused. A status message appears under the status control, a comment one under the comments.
- A card stays on screen when a new reading of the list no longer has it, if its comment box holds text (spaces alone do not count), it has a refusal or a failure to show, or the last action that ended on it was a comment saved or deleted while it was already off the list. It shows what is stored and can be closed with "Cerrar"; a change of criteria, or leaving the list, lets it go. When the list arrives for another account (another sign-in in the same browser), no card, typed text or change asked for carries over. A card whose action is running, was refused or failed stays through a change of criteria, so that its message is not missed: until it is closed, a later action on it ends well or the list is left. Otherwise a card that no longer matches leaves, also after a status change made on it while off the list with nothing typed. A box erased on a card already off the list lets it go at the next reading, not under the cursor, unless a saved comment or a message still holds it. If new criteria are loaded and that load fails, the load-error screen replaces the list and every kept card goes, message included; a change on the list's own controls asks the server first (below). Typed text is lost when its card goes.
- After a status change, or a comment added or deleted, the list is read again, whether the change was stored, refused or failed. A card shows what the list on screen was read with: until a newer reading arrives it still shows the old status. Its control is disabled only while the change and its reading are under way: when the server stops answering, it is enabled again over the old status. An answer that is lost, or that is not the app's yes or no (a proxy's page included), shows "No se pudo confirmar el cambio…": the change may or may not be stored, and the card shows which once the list is read. If the server does not answer, the screen stays as it is and the list is read when the live connection returns. If the session is over, the list is not read either, and the application goes to sign-in on its own within seconds (about half a minute at most): text still in a box is lost. A comment that was stored while its answer was lost is in the list and still in the box: sending it again duplicates it. An empty comment reloads nothing.
- A change of filter, search, sorting, period or page asks the server first. Without an answer (a proxy's page included) the list and its cards stay, under "No se pudo actualizar la lista. Puede que falten los últimos cambios." and "Reintentar", which applies what the controls show. The notice goes when the list is read again or another one arrives, and when the address changes while the server is being asked; what was asked is dropped and the controls go back to the list's, except letters or dates typed since that have not been asked about. So is a change still being asked about for the first time when the list is read again, unless a reading was already under way when the change was made. This includes the readings the screen makes on its own (after a card action, when the live connection returns and one is owed, after a theme is saved): the filter still being checked is dropped and has to be chosen again. A page asked for while other criteria wait is theirs from page 1, and after a "Reintentar" that works the focus goes to the list (also in Eventos). One exception, as in Eventos: if "Reintentar" is still being checked when the new data arrives and that check then fails, the notice and the unapplied filter stay over the new list until the next data arrives; if the check succeeds, the filter is applied. The same change made from "Métricas", or a change of tab, shows the load-error screen as elsewhere. The list is asked for along with that question (who is signed in, with their language and look), and the navigation uses both answers and asks for nothing. If the answer is someone who cannot see the list (signed out, restaurant unavailable, no permission), the list's is ignored and the navigation asks as usual; with the session over, that list request gets an empty answer and writes no error to the server log. If another account has signed in meanwhile, the screen loads again instead, without the search and filters of its address. If the person can see it and the list request fails (a proxy's page included), the list stays under the notice. Neither answer is reused if another page load was asked for, or anything was saved or being saved, since they were sent: the navigation then asks for everything again, and a connection that drops right then shows the load-error screen. A change overtaken by another still costs its list request.
- Comments of 1 to 500 characters, up to 50 per survey, with author and date. Not editable. Deleting marks the row, and it stops counting toward the 50. They never reach the public page or a download.

The diner's comment can hold whatever they typed, personal data included; it is shown as text to administrators and is in the metrics download.

## What "WhatsApp" passes on

The button is a plain `https://wa.me/<country code and phone>` link, opened in a new tab. Nothing is requested from WhatsApp until it is pressed, and no message, name or survey data is added: only the number in the address, with no referrer.
