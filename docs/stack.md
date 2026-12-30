## Stack

Small on purpose: the less surface area, the less the AI can break without anyone watching.

| Piece           | What is used                                                                        |
| --------------- | ----------------------------------------------------------------------------------- |
| Framework       | TanStack Start (React + Vite), fullstack with server functions and typed routes       |
| Styles          | Tailwind 4 with the Vite plugin (`@tailwindcss/vite`), no extra build               |
| Database        | SQLite with `node:sqlite` (Node 24, WAL mode): one database per restaurant and one for the platform |
| Migrations      | `migrations/*.sql` folder + own runner (`src/server/migrate.ts`), applied files recorded by name in `schema_migrations` |
| Validation      | Zod on all inputs (reservations, availability rules, forms)                         |
| Session         | HMAC-signed cookie (`node:crypto`), with expiry, and a stored row per sign-in checked on every request (`docs/auth.md`); passwords with `scrypt` |
| Real time       | SSE (one endpoint that emits events) for map, timers and notifications              |
| Tests           | `node:test` and `node:assert`, no library. Priority: availability rules             |
| Container       | Multi-stage Dockerfile on `node:24-slim`                                            |

Dependencies (`package.json`): TanStack Start (includes router), React, Tailwind, Nitro and Zod. Ask before adding another.

**Requires Node >= 24** because of `node:sqlite`.

**Single instance:** SQLite requires a single writing process. Do not scale to replicas; if that becomes necessary, the database is replaced.

## Configuration

Everything through environment variables, with a `.env.example` in the repo:

- `DATABASE_PATH` (e.g. `/data/app.db`): the first restaurant's database (the one that already existed)
- `PLATFORM_DB_PATH` (default: `platform.db` next to `DATABASE_PATH`) and `TENANTS_DIR` (default: `tenants/` next to `DATABASE_PATH`)
- `NODE_ENV`: `development` and `test` allow the development defaults (secret, super-admin, non-`Secure` cookies); any other value, unset included (`pnpm start`), is production-like and fails closed. The Docker image sets `production`
- `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` (when production-like, needed to create the first super-admin or to replace a leftover one with the default password; see `docs/tenancy.md`) and `DEFAULT_TENANT_NAME`
- `SESSION_SECRET` (each at least 32 characters; allows rotation; required when production-like, the dev default exists only with `NODE_ENV=development`/`test`). Production-like also makes session cookies `Secure`.
- `APP_URL` (base of the links in emails and, when it is a public `https` address, of QR codes, see `docs/surveys.md`; QR codes need no `MAIL_*` and come from `uqr`, pinned to `0.1.3`) and `MAIL_DRIVER` (`console` default or `http`) with `MAIL_HTTP_URL`, `MAIL_HTTP_TOKEN` and `MAIL_FROM`; see `docs/auth.md`
- `TRUST_PROXY` (`0` or `1`, required when production-like: `1` only with exactly one trusted proxy in front, `0` with none; see Deployment and `docs/auth.md`)
- `PORT`
- `TIMEZONE` (default IANA zone for new restaurants, `America/Bogota`; each restaurant has its own and decides what "today" is for its reservations)

## Data

- WAL enabled when the connection is opened (`PRAGMA journal_mode = WAL`).
- **The app takes no backups.** Whoever operates it should back up, daily, with `DatabaseSync.backup()` to the volume or to external storage (S3/R2), **the platform database and each restaurant's database** (`DATABASE_PATH` plus `TENANTS_DIR/*.db`). Without a backup, the databases are the only point of data loss. The switch of each restaurant's public page is in the platform's backup, not in the restaurant's.
- **A lost platform database is not recreated.** If `platform.db` is missing and `TENANTS_DIR` holds any `*.db` file other than `DATABASE_PATH` (compared by real path, so a symlinked folder is the same file), the start fails, naming the paths, and creates nothing. An empty (0-byte) `platform.db` stops the start the same way. A `platform.db` that cannot be reached (permissions) is reported with that error, not as missing. With no restaurant database there (a new installation, or a single-restaurant `app.db` to upgrade) it is created as before.
- Migrations run at startup, before accepting traffic. Each database (restaurant and platform) has a `schema_migrations(name, applied_at)` table with the base name of every applied file; a file runs exactly once, whatever its number, in file-name order and in its own transaction (SQL + record). A pending file that sorts before one already applied still runs, with a `[migrate] … out of order` warning in the log. `PRAGMA user_version` is kept equal to the number of recorded files. A database from the previous runner (no ledger, only `user_version = N`) is upgraded by recording its first N files without running them (`applied_at = 0`). Files stay immutable once released and must not contain `BEGIN`/`COMMIT` or `PRAGMA foreign_keys` (they already run inside a transaction). The bootstrap and every file are written with `BEGIN IMMEDIATE` and re-checked inside it, so two processes starting on the same volume take turns instead of applying a file twice; the ledger table and the bootstrap are one transaction, so a crash cannot leave an empty ledger. The order of files is plain code-unit comparison of the name. Start-up is safe with several processes on one volume: the busy timeout is the first pragma, a WAL conversion that meets another writer is retried (about a minute at most), the migration phase waits up to 60 s for another process (then back to 5 s), and a database whose version number is above the number of files and has no ledger is refused (it comes from a newer build). A restaurant database whose migration fails (or that does not open) does not stop the server: it is logged with its slug and skipped, left untouched, and its staff get "temporarily unavailable" (`docs/tenancy.md`); only a platform database failure aborts the start. Back the database up before the first upgrade: the bootstrap is one-way. If the filesystem cannot do WAL (some network volumes and Docker bind mounts) the start-up logs `[db] … WAL is not available here` and runs slower: use a local volume. With a migration expected to be long (a data rewrite on a large database), stop the old instance before deploying: while the new one holds the write lock, the old one's writes fail with a busy error after 5 s.

### Checking an upgrade in Docker

1. Take a database from a previous version (tenant `app.db` and `platform.db`; with SQLite use `VACUUM INTO` from a stopped or checkpointed copy), add rows that exercise the newest data migrations (for example a customer `+057` colliding with a `+57` one, with a booking).
2. `docker build -t cubierto:check .` and `docker run -d -p 127.0.0.1:3302:3000 -v <dir>:/data -e SESSION_SECRET=… -e TRUST_PROXY=0 -e PLATFORM_ADMIN_EMAIL=… -e PLATFORM_ADMIN_PASSWORD=… cubierto:check`.
3. Check `/healthz` answers 200 (also after `docker restart`, which must not re-run anything: the ledger and its `applied_at` values stay the same, and `docker logs` shows no `out of order` warning), that `schema_migrations` lists every file once (`applied_at = 0` for those that already ran, a real time for the new ones), `PRAGMA user_version` equals the number of files in both databases, the data migration did its job, and that signing in, `/customers`, `/settings` and `/reservations` work.

## Error log

The server wraps `console.error` when it starts (`src/server/error-log.ts`), so the errors the framework logs on its own get the same treatment. Each error is one line: `[error] ` and a JSON object with `name`, `code`, `message`, `context`, `stack` and `cause`. An expected refusal (no session, no permission, invalid input, restaurant unavailable) has no stack or cause.

- **Limits:** the message is cut to 500 characters, the stack and the cause to 2,000 each. At most 10 lines a minute for each kind of error (its name and the place it was thrown), and a line that is not an error (`[db]`, `[auth]`, `[mail]`…) keeps its form under the same limits, its kind being its text.
- **Two budgets:** what the server raises itself (its own lines, the failures of opening, migrating and calling its databases, and what its server functions throw, `src/server/server-failure.ts`) is counted apart from everything else, so requests cannot use up its lines. An expected refusal, and what a server function throws when the call brought anything JSON cannot hold (a promise, an error, a map), count with the requests. Requests and unmarked errors: up to 50 kinds at once and 10 lines more for all other kinds together, 510 lines a minute at most, not counting the line about what was dropped. The server's own: up to 1,000 kinds (the start writes one for each restaurant that cannot be opened) and 10 more for the rest.
- **Counts:** `suppressed` is how many of that kind were not written in its last minute; `suppressedOther`, how many of the kinds no longer followed, both within one budget. Both travel on a later line. Besides them, a minute after the first line that is not written, one line of its own says how many were dropped since: `[error-log] 40 errors or lines over the limits were not written in the last 60 s: 40 from requests, 0 from the server`. A stop of the server within that minute loses that line.
- **Known limit:** a client can build an error with any name and stack. During such a flood, a failure of the server outside its server functions, its databases and its own lines (a route handler such as `/api/events`, a page render) may only be counted; the `[error-log]` line is the sign.

## Deployment

To be decided. The design is compatible with either of these paths:

1. **Container (Railway, Fly, Render, VPS with Docker behind nginx, publishing `-p 127.0.0.1:3000:3000`).** The image comes from a multi-stage Dockerfile; the Start build uses Nitro's `node-server` preset. A persistent volume is mounted at `/data` and `DATABASE_PATH` points there. The provider supplies proxy and HTTPS, so nginx, pm2 and systemd are not needed.
2. **VPS without containers.** nginx in front, the web app under pm2 (or systemd) listening only locally, HTTPS with Let's Encrypt. Use pm2 or systemd, not both.

In both cases:

- Printed QR codes keep the `APP_URL` they were made with: after a domain change they work only if the old address still reaches the app.
- **`TRUST_PROXY` (`0` or `1`, required)** (set in the hosting environment, never in the Dockerfile: the container's `-e`/`--env-file`, the provider's variables, or pm2/systemd on the VPS path). In production the server refuses to start unless it is exactly `0` (no proxy, the app is reached directly) or `1` (exactly one trusted reverse proxy in front); existing installs must set it before upgrading. With `1`, make nginx send `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. The sign-in throttle (`docs/auth.md`) keys on the client IP: behind a proxy without `1` every client shares one key, and anyone could lock all sign-ins with 20 failed attempts per 15 minutes. Only set `1` when exactly one trusted proxy hop sits in front (the app takes the last `X-Forwarded-For` entry, so a second hop would key every client on the first proxy's address), and keep the app port unreachable except through the proxy: bind Docker to `127.0.0.1` as above, because with the port published the header can be forged and the per-IP limit bypassed.
- **HTTP/2 at the TLS proxy (required).** Over HTTP/1.1 a browser opens at most 6 connections per origin, and every open tab holds one for its live channel (`/api/events`), so with enough tabs open the next page or request waits. HTTP/2 carries them all over one connection. Enable it on nginx or check that the provider's proxy serves it; the hop from the proxy to the app can stay HTTP/1.1.
- The app sends the security headers itself (`routeRules` in `vite.config.ts`: no framing, `nosniff`, `Referrer-Policy`, HSTS; `no-referrer` on `/reset-password`; `no-store`, `noindex` and `no-referrer` on `/r/**`) and serves built static files precompressed (br, gzip). Compressing dynamic HTML is the proxy's job.
- **Check the data volume (accepted risk).** A volume that is not mounted at all leaves no database to see, so it looks like a new installation: the server starts empty and writes new files where the volume should be. After a deploy or a move, check the mount and that `/platform` lists the restaurants. The same check covers an installation whose only restaurant is the original `app.db` (nothing in `TENANTS_DIR`): if its `platform.db` is lost, `app.db` is registered again as the first restaurant, active and named from `DEFAULT_TENANT_NAME`, so restore `platform.db` from a backup instead.
- `/healthz` endpoint (returns 200 if the app and the database open). Used by the container healthcheck.
- Keep TanStack Start on the latest 1.x (the range is in `package.json`, the lockfile pins the exact version) and update on security advisories.

## Internationalization

- No i18n library: a typed catalog of our own in `src/i18n/` (Spanish default, English), see `docs/i18n.md`. Adding a language is a new folder of texts, not a dependency.
