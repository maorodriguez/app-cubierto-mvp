# Multi-tenant (restaurants and platform)

Each restaurant (tenant) has its **own SQLite database** with the usual schema (`migrations/*.sql`); the platform has its own (`platform-migrations/*.sql`) with what ties the restaurants together. Since server functions receive `db` as their first parameter, **no query changes**: isolation comes from choosing the database per request, not from filtering by `tenant_id`.

## Model

- **Platform** (`PLATFORM_DB_PATH`, default `platform.db` next to `DATABASE_PATH`):
  - `tenants(id, slug, name, timezone, status 'activo'|'suspendido', db_path, created_at, updated_at, suspended_at, deleted_at, deleted_by, sessions_valid_after, public_page, public_page_updated_at, public_page_updated_by)`: the identifier (`^[a-z0-9-]{3,40}$`) does not change and names the file (`TENANTS_DIR/<slug>.db`). Status `activo` is active, `suspendido` is suspended.
  - `user_emails(email, tenant_id)`: lowercase email → restaurant. Unique across the **whole** platform; resolves the restaurant at login.
  - `platform_admins(id, email, password_hash, created_at, locale, theme, color_mode, sessions_valid_after)`.
- **Restaurant**: its usual tables and `users(id, email, password_hash, role 'host'|'admin', active, locale, theme, color_mode, sessions_valid_after, deleted_at, …)` (role and active from migration `010`), and `sessions(id, user_id, os, browser, ip, opened_at, last_used_at, closed_at)`, one row per sign-in (migration `024`). Users live here because foreign keys (`created_by`, …) reference them. What each role may do is in "Permissions by role" below.
- Each database is opened only once (registry in `globalThis`, `src/server/tenants.ts`) with WAL, foreign keys and migrations. There is one open file per restaurant: the practical limit is the system's file descriptor limit.

## Sessions

- **Restaurant**: signed `session` cookie with `{ typ:'t', uid, tid, iat, exp, sid }`. `tenantContext` (`src/server/context.ts`) validates the signature, requires the restaurant to exist, not be deleted and be **active**, rejects a token issued before `tenants.sessions_valid_after`, opens its database and requires the user to exist, not be deleted and be **active** and the token not to be older than `users.sessions_valid_after` (a password reset ends that user's sessions; see `docs/auth.md`); if the cookie has a `sid`, that session's row must also exist, be the user's and not be closed (`docs/auth.md`, "Open sessions"); it returns `{ db, userId, tenantId, tz, role, sessionId }`. Each function in `api.ts` does `const c = ctx()` and uses `c.db`, `c.userId` and `c.tz`.
- **Platform**: `platform_session` cookie with `{ typ:'p', aid, exp }` (no `iat`: the issue time derives from `exp`). `tryPlatformContext` also rejects a token issued before `platform_admins.sessions_valid_after`, which boot sets when it rotates a leftover default super-admin (see Startup). The two types are not interchangeable even though they share a secret. Sessions from before multi-tenant are not valid: each user logs in once after updating.
- **Cookies**: both are `HttpOnly`, `SameSite=Lax`, valid 12 hours, and `Secure` whenever production-like (`sessionCookieOptions`, `src/server/session.ts`).
- **Login** (`src/server/auth.ts`): the email is normalized (lowercase, no spaces), looked up in `user_emails` and the password (scrypt) is verified in that restaurant's database. Unknown email, wrong password and deactivated user all answer `Invalid credentials` (the sign-in pages are always English; the Spanish catalog says `Credenciales inválidas`); `Restaurant suspended` only if the credentials are correct. Both sign-ins are throttled per account and per client IP (400 for an over-long email or password, 429 with `Retry-After` when locked; `docs/auth.md`).
- **Suspending** a restaurant or **deactivating** a user deletes nothing: their open sessions are rejected on the next request and the live connection is not reopened. Reactivating restores everything as it was, except that deactivating a user ends their sessions for good (`sessions_valid_after`): they sign in again.

## Public pages

The pages under `/r` choose the database by the slug in the address, not by a session, through the resolvers of `src/server/public-page.ts`. `/r/<slug>` exists only for an active, not deleted restaurant whose page is on (`tenants.public_page`, off by default); otherwise it answers as an unknown slug and no database is opened, so suspending or deleting hides the page at once and reactivating or restoring brings it back with the switch as it was. A restaurant administrator writes that one platform value from Configuración (`setPublicPage`), on the row of the session's restaurant only. A load of the page from the restaurant's QR writes one counter in its database. A missing or unopenable database answers 503 and creates nothing. See `docs/public-page.md`.

## Real time

`busFor(db)` (`src/server/events.ts`) gives one channel per database and `publish(db, event)` publishes to it; `/api/events` subscribes to the channel of the session's restaurant. A restaurant never receives another's events.

## Time zone

Each restaurant has its own (`tenants.timezone`); `TIMEZONE` is only the default when creating one.

## Startup (`bootPlatform`, `src/server/boot.ts`)

Before accepting traffic, and idempotently.

First, a missing platform database (`platformDb`, `src/server/platform-db.ts`) is created only when `TENANTS_DIR` holds no `*.db` file (`DATABASE_PATH` itself does not count, also when reached through a symlinked folder). Otherwise the start fails, naming the platform path and the restaurant databases found, and nothing is created: restore `platform.db` from a backup, or fix the paths or the volume. A new installation and the upgrade of a single-restaurant `app.db` (step 2) have no restaurant database there, so both go on as before. An unmounted data volume looks like a new installation (accepted risk, see `docs/stack.md`, Deployment).

1. Migrates the platform and, if there are no super-admins, creates the initial one with `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` (required when production-like, i.e. `NODE_ENV` is anything but `development` or `test`, unset included; password of 8 characters or more; only in development/test, `platform@example.com` / `platform1234`). A production-like start also looks for any super-admin (whatever its email) whose password is still the public default `platform1234`, e.g. left by an earlier dev or unset-`NODE_ENV` start. If `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` are set, that row is rotated to them (same row and id, but `platform_admins.sessions_valid_after` is set to the boot time, so a `platform_session` opened with the default password stops working: platform tokens carry only the admin id and an expiry, so without the stamp it would stay valid up to 12 h; extra leftovers, or all of them when the configured email already belongs to another super-admin, get an unusable random password); if not, it refuses to boot and the error says to set them. `PLATFORM_ADMIN_PASSWORD` may not be the default itself.
2. If there are no restaurants and `DATABASE_PATH` exists, **registers that database as the first restaurant** (`DEFAULT_TENANT_NAME`, zone `TIMEZONE`) without copying it, indexes its emails and its users become active administrators. An existing deployment continues with the same volume.
3. Opens and migrates each restaurant's database (each file once, recorded in its `schema_migrations`; see `docs/stack.md`); a missing database is an error, not a new empty one. The same holds on every later open: only creating a restaurant may create its file. If the file is missing while the server runs (moved, deleted, bad mount), even one already open, nothing is created and the failure is logged (`[db]`, or `[auth]` for sign-out and password recovery). Sign-in, staff requests, the platform restaurant page, platform user actions and setting a password through a recovery link answer "temporarily unavailable" (as below); sign-out still signs out this device, asking for a recovery link answers as always, and the platform list shows no user count. It works again once the file is back. When a different copy of the file is put back, remove the old `-wal` and `-shm` files first. A database that cannot be opened or migrated (corrupt file, failing migration) does not stop the start: it is logged (`[boot]`, slug and error) and skipped, its file and email-index entries are left untouched, and that restaurant's staff get "temporarily unavailable" (HTTP 503 on `/api/events` and exports, `error.tenant.unavailable` on sign-in and as a page on the signed-in screens: `getMe` answers an `unavailable` marker, `_app` throws it and the shared load-error screen (`src/components/load-error.tsx`) shows it with a sign-out button instead of the retry. A server function called from a screen that is already open just fails: the browser gets no text of a server error, only the `tenant_unavailable` marker that `_app` throws (`src/lib/client-errors.ts`), and the detail stays in the server log; that screen shows Spanish and English, since the account's language cannot be read) until it opens again. A platform database failure still stops the start.
4. Reconciles `user_emails`: removes emails whose user no longer exists.

## Platform panel (`/platform`)

Its own login at `/platform/login` and a `_platform` layout that requires the session. It allows creating restaurants (name, optional identifier, time zone and first administrator; atomic: if anything fails no row, email or file is left), editing name and zone, suspending and reactivating, and per restaurant creating users (host or administrator), changing role, deactivating and reactivating, and resetting passwords. The last active administrator cannot be deactivated, demoted or deleted; restaurants and users are deleted with a soft delete (see "Soft delete"). Every operation goes through `src/server/platform-ops.ts`, which requires the session before touching data; no response includes passwords or hashes.

**Demonstration data.** While the platform has never had a restaurant (a deleted one counts), the empty list offers "Cargar datos de demostración". A dialog asks for the email and password of the demo restaurant's administrator (none is shipped) and `demoDataCreateOp` creates "Restaurante de demostración" with 8 invented customers (surname "Demo", `@example.com`, `+1` 555-01XX numbers) and 10 bookings for today and the next three days (`src/server/demo-data.ts`). The server refuses it without the confirmation or if `tenants` has any row. It is all or nothing: a failure at any write leaves no restaurant, database file or reserved email. A leftover `restaurante-de-demostracion.db` in the restaurants folder is never overwritten: the dialog names it, to be moved by hand to another folder together with its `-wal` and `-shm` files, if any. A successful load closes the dialog and reports it first, then refreshes the list if the server answers; a connection that drops during that refresh leaves the list as it was (the restaurant exists, and loading the page again shows it). After any other answer or failure the dialog stays (an ended session goes to sign-in) and the list is refreshed when it is closed, if the server answers: the list is not read while the dialog is open, and one still on its way when the dialog is opened again is discarded, so a dropping connection cannot put the error page in the dialog's place. A page served by something in front of the server (a proxy's) counts as no answer, as in Encuestas. The demo restaurant is an ordinary one: it can be edited, suspended or soft-deleted, and deleting it does not bring the option back.

Creating a user reserves the email on the platform, inserts it into the restaurant's database and, if that fails, releases the email: there is no transaction across two files, so the order and the cleanup keep it consistent.

## Permissions by role

The role (`host` | `admin`) is read from the restaurant's database on **every request**, so changing it from the platform takes effect on the next request or navigation, without closing the session. The permissions (`src/lib/permissions.ts`, pure):

| Permission | What it covers | Administrator | Host |
|---|---|---|---|
| `floor` | Map, List and Timeline; create (with new or existing customer), edit, cancel, seat, move, release and undo reservations; walk-ins; block tables; survey links of bookings; notifications and real time | yes | yes |
| `customers` | Customer base and reservation database (`/customers`) | yes | no |
| `metrics` | `/metrics`, its CSV download and `/metrics/qr` (scans and the restaurant's QR address) | yes | no |
| `settings` | Schedules, rules, exceptions, limits, the public page (its switch and contact details), tracking and open sessions (`/settings`) | yes | no |
| `extras` | Events, Surveys (list, averages, follow-up status, internal comments, metrics and their download) and Updates | yes | no |

- **Server**: `src/server/access.ts` declares the permission of each `api.ts` function (`OPERATIONS`); `ctx('name')` validates first the session ("No autenticado") and then the permission ("No autorizado"), before touching data. `test/access.test.ts` reads `api.ts` and fails if a server function does not declare its permission or uses another's. `getMe`, `getLocale`, `getAppearance`, `login`, `logout`, `getPublicPage`, `getPublicSurvey`, `submitPublicSurvey` and the password recovery functions are public (`PUBLIC_OPERATIONS`).
- **Interface**: `getMe` returns the role; the navigation only offers the allowed modules and restricted routes redirect to `/reservations` (`guard`). This is only a convenience: the server decides.
- **Adding a server function**: declare its name in `OPERATIONS` and call `ctx('yourName')`.
- Out of scope: new roles or configurable permissions, read-only customers for the host, logging rejected attempts and letting the administrator change roles from their own account (they are managed on the platform).

## Language per user

`users.locale` (restaurant database) and `platform_admins.locale` (platform database) hold each person's interface language (`es` default, `en`). `getMe`/`getPlatformMe` return it and `setLocale`/`setPlatformLocale` save the caller's own (any role: the `self` permission). Before signing in the language is always English (`SIGNED_OUT_LOCALE`); signing in applies the saved language. See `docs/i18n.md`.

## Appearance per user

`users.theme` and `users.color_mode` (restaurant database) and the same columns on `platform_admins` hold each person's look (`classic` + `system` by default). `getMe`/`getPlatformMe` return them and `setAppearance`/`setPlatformAppearance` save the caller's own (any role: the `self` permission). Before signing in the `theme`/`mode` cookies decide; signing in applies the saved look. See `docs/themes.md`.

## Backups

They are several files: the platform and each restaurant (`DATABASE_PATH` and `TENANTS_DIR/*.db`). Use `DatabaseSync.backup()` on each one. A restaurant's own database backup does not carry its public page switch, which is in the platform's `tenants` table. Restoring an older platform backup brings every switch back to what it was then, so a page turned off since is published again: after such a restore, have each restaurant check its switch.

## Soft delete

"Delete" is a borrado lógico: nothing is physically removed (the one exception in the app is session rows, deleted 30 days after they end), a `deleted_at` column marks the row (`users.deleted_at`, migration 022; `tenants.deleted_at` and `tenants.deleted_by`, platform migration 005). Only the platform admin does it (`tenantDeleteOp`, `tenantRestoreOp`, `userDeleteOp`, `userRestoreOp` in `src/server/platform-ops.ts`), and every operation is idempotent.

- **Restaurant**: the admin types the exact restaurant name (`confirmName`, trimmed, case-sensitive; a mismatch is a field error). The restaurant leaves the list and shows under "Eliminados" with its deletion date; its connection is closed (`closeTenantDb`), its file is never opened again while deleted (`tenantDb` returns `null`, the platform operations refuse it, `bootPlatform` skips it) and its sign-in answers `Invalid credentials` (never "suspended"). Its sessions are rejected (`tenants.sessions_valid_after` is set on delete, so they stay dead after a restore), it receives no recovery email and its pending links are used up. Restoring keeps the status it had, uses up the pending recovery links and first opens the database by the normal path: a missing, corrupt or too-new file makes it refuse and the restaurant stays deleted (otherwise the next startup, which opens every live database, would fail for all restaurants).
- **User**: leaves the normal list (collapsible "Eliminados" with "Restaurar"), cannot sign in (same answer and same hashing cost as an unknown email), has no valid session (deleting also sets `sessions_valid_after`), no recovery email and their pending links are used up. Bookings and records keep pointing at them and still show their email. The last active administrator cannot be deleted (same message as deactivating). A deleted user does not exist for role, status or password changes.
- **Reserved identifiers**: the unique constraints and the platform email index are untouched, so the slug and the users' emails of a deleted restaurant, and the email of a deleted user, stay reserved. Creating one is refused with a message that says it belongs to a deleted restaurant or user and can be restored (a deleted user of another restaurant gets the plain "in use" message).
- **Live connections**: `/api/events` re-runs `tryTenantContext` on every 25 s ping and closes the stream when the session no longer resolves or resolves to another connection (`streamStillValid`), so the stream of a deleted restaurant or user ends within 25 s, and after delete + restore it is not left silent on the old bus; the browser's EventSource reconnects and re-authenticates. A request already in flight when the restaurant is deleted may fail once (its connection is closed). A session closed from the list ends its stream the same way, within 25 s.
- **Not included**: no physical purge and no retention timer. A future change could add a "purge" that frees the slug and emails.

## Out of scope

New roles or configurable permissions, platform administrator password recovery, 2FA, physically purging deleted restaurants or users, plans and billing, one email in two restaurants, users in several restaurants, per-restaurant subdomains and a public API for third parties.
