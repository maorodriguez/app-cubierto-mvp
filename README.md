# Cubierto

Multi-tenant B2B SaaS for restaurant reservation management. Staff (host, administrator) run the floor from a web dashboard: table map, reservations, walk-ins, customer CRM and basic metrics. We (the platform) onboard each restaurant as an isolated tenant.

## Demo

Live demo:

- <https://cubierto.111x.co/login>: restaurant staff (host and administrator: the day-to-day screens)
- <https://cubierto.111x.co/platform/login>: platform super-administrator (creates and manages restaurants; sees no reservations)

To try it, request a username and password from <mao@111x.co>.

## Stack

- [TanStack Start](https://tanstack.com/start) + TanStack Router, React 19, Nitro
- Tailwind CSS 4, Zod 4
- SQLite: one platform database plus one database per restaurant (see [Configuration](#configuration))
- Node.js >= 24, pnpm

## Getting started

```bash
pnpm install
cp .env.example .env   # optional in development; production-like needs SESSION_SECRET (32+ characters)
pnpm dev               # http://localhost:3000
```

`pnpm dev` reads `.env`; `pnpm start` does not: give it the variables through the environment, or run `node --env-file=.env .output/server/index.mjs`.

In development (`NODE_ENV=development`, which `pnpm dev` sets) the initial super-administrator is `platform@example.com` / `platform1234` and `SESSION_SECRET` may be empty.

**Production-like** means any `NODE_ENV` other than `development` or `test`, including unset, so `pnpm start` is production-like. There the server refuses to start without `SESSION_SECRET` (32+ characters) and, when it has to create the first super-admin, without `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD`, and without `TRUST_PROXY` set to `0` or `1`; no default secret or admin exists (it also refuses the public development secret, and a `PLATFORM_ADMIN_PASSWORD` equal to the default `platform1234`). **Upgrading** from an earlier dev or unset-`NODE_ENV` start that left a super-admin with the default `platform@example.com` / `platform1234`: set `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` and restart; the leftover is rotated to those credentials (same row, default password no longer signs in, and platform sessions opened with it end at that restart). Without them the server refuses to start and says so, and session cookies are `Secure` (served over HTTPS; browsers also accept them on `localhost`).

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Dev server (Vite) |
| `pnpm build` | Production build into `.output/` |
| `pnpm start` | Run the production build (production-like: needs real secrets, see above) |
| `pnpm test` | Unit tests (`NODE_ENV=test node --test test/*.test.ts`) |
| `pnpm typecheck` | `tsc --noEmit` |

## Configuration

All variables are documented in [`.env.example`](.env.example). The main ones:

| Variable | Purpose |
|---|---|
| `SESSION_SECRET` | Min. 32 characters. Required unless `NODE_ENV` is `development`/`test`. Rotate with `"new,old"` (each 32+ characters; the first signs, all validate; removing the old one ends the sessions signed with it) |
| `DATABASE_PATH` | Database of the first restaurant (default `./data/app.db`) |
| `PLATFORM_DB_PATH` | Platform database (restaurants, user emails, super-admins; default `platform.db` next to `DATABASE_PATH`). Created at start only when `TENANTS_DIR` holds no `.db` file other than `DATABASE_PATH`; otherwise a missing one stops the start |
| `TENANTS_DIR` | Folder for the databases of new restaurants (default `tenants/` next to `DATABASE_PATH`) |
| `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` | Initial super-admin; needed (unless `NODE_ENV` is `development`/`test`) only to create the first one or to replace a leftover with the default password |
| `APP_URL` | Base of links in emails (`http`/`https`; anything else stops startup), and the address in QR codes under a stricter rule (public `https`, see [`docs/surveys.md`](docs/surveys.md)). Production-like: required with `MAIL_DRIVER=http`; with `console` the server only warns |
| `MAIL_DRIVER` | `console` (log only) or `http` (needs `MAIL_HTTP_URL`, `MAIL_HTTP_TOKEN`, `MAIL_FROM`) |
| `TRUST_PROXY` | Required in production (anything but `NODE_ENV` `development`/`test`): the server refuses to start unless it is `0` (no proxy, the app is reached directly) or `1` (exactly one trusted reverse proxy sets `X-Forwarded-For`; sign-in throttling then keys on the real client IP). Set it in the hosting environment, not in the image. **Existing installs must set it before upgrading.** See [`docs/auth.md`](docs/auth.md) |
| `TIMEZONE` | Default IANA time zone for new restaurants (`America/Bogota`) |

## Project layout

```
src/            App: routes, components, i18n catalogs, server logic (src/server, src/lib)
server/         Nitro plugin that validates the configuration and boots the platform at startup (server/plugins/startup.ts)
migrations/     Per-restaurant database migrations
platform-migrations/  Platform database migrations
scripts/        Dev helpers (e.g. seed-notifications.ts)
test/           Tests
docs/           Feature docs
```

## Documentation

- [`docs/auth.md`](docs/auth.md), [`reservations.md`](docs/reservations.md), [`availability.md`](docs/availability.md), [`customers.md`](docs/customers.md), [`floor-plan.md`](docs/floor-plan.md), [`metrics.md`](docs/metrics.md), [`events.md`](docs/events.md), [`surveys.md`](docs/surveys.md), [`public-page.md`](docs/public-page.md), [`i18n.md`](docs/i18n.md): feature docs
- [`docs/qa-walkthrough.md`](docs/qa-walkthrough.md): manual browser walk-through

### Documentation site

Online: <https://cubierto.111x.co/docs/>

User documentation in Spanish (Astro Starlight) lives in [`docs-site/`](docs-site/), with its own `package.json`, lockfile and pnpm workspace: installing the app does not touch it. The app serves it at `/docs`: the Dockerfile builds it, and a local build includes it only if it was built first, with that base:

```bash
(cd docs-site && pnpm install --frozen-lockfile && DOCS_BASE=/docs pnpm build)
pnpm build
```

To preview it on its own (this build has no base: rebuild with `DOCS_BASE=/docs` before building the app):

```bash
cd docs-site
pnpm install --frozen-lockfile
pnpm build
pnpm preview   # http://127.0.0.1:4321
```

`pnpm dev` in that folder serves it with live reload (no search).

## Deployment

The `Dockerfile` builds the app and runs `.output/server/index.mjs` on port 3000, with data in the `/data` volume and a health check on `/healthz`. The image sets `NODE_ENV=production` and `DATABASE_PATH=/data/app.db`: do not set `DATABASE_PATH` in the `--env-file` (it would override it, and the databases, `platform.db` and `tenants/` would end up outside the volume; `.env.example` leaves it commented out). The image does not set `TRUST_PROXY`, and in production the server refuses to start without it: set `TRUST_PROXY=1` in the hosting environment (the `--env-file`, or the provider's variables) when a single trusted proxy (the provider's, or nginx) really sits in front, and bind the port to loopback so the proxy is the only way in (published directly, clients could forge `X-Forwarded-For` and dodge the per-IP sign-in limit); set `TRUST_PROXY=0` when there is no proxy. Existing installs must set it before upgrading.

Printed QR codes keep the `APP_URL` they were made with: after a domain change they work only if the old address still reaches the app.

The TLS proxy must serve **HTTP/2**: over HTTP/1.1 a browser opens at most 6 connections per origin and every open tab holds one for live updates, so with enough tabs pages and requests stall (see [`docs/stack.md`](docs/stack.md#deployment)).

If `platform.db` is missing and `TENANTS_DIR` already holds restaurant databases, the server refuses to start, names the paths and creates nothing: restore the file from a backup. A data volume that is not mounted at all looks like a new installation and starts empty, so check the mount and `/platform` after moving or redeploying (see [`docs/stack.md`](docs/stack.md#deployment)).

If the database file of a registered restaurant that is not deleted is missing, the server refuses to start (`Missing database of restaurant`, with its path) and does not create an empty one: restore the file from a backup. A file that exists but cannot be opened or migrated does not stop the start: the failure is logged and only that restaurant is unavailable.

```bash
docker build -t cubierto .
docker run -p 127.0.0.1:3000:3000 -v cubierto-data:/data --env-file .env cubierto # proxy: TRUST_PROXY=1 in .env; no proxy: TRUST_PROXY=0
```

## Workflow

A change is done when `pnpm test` and `pnpm typecheck` pass.
