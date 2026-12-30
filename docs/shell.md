# App shell

All authenticated screens live under the `src/routes/_app.tsx` layout (session guard + rail/tab bar + topbar + notifications panel). A new screen is a file `src/routes/_app.<name>.tsx` with `createFileRoute('/_app/<name>')`; it does not repeat the guard. To make it appear in the navigation, add it to `src/components/nav.ts` and to `MODULES` in `src/lib/permissions.ts` with the permission it requires; if it is not part of the floor, its route adds `beforeLoad: guard('<permission>')` (`src/components/route-guard.ts`). The navigation (rail, bottom bar and "Más") shows only the modules the user's role can use; the bottom bar lays out up to five destinations plus "Más" (`src/lib/nav-layout.ts`).

**Naming: "Clientes" is `customers`.** The module called "Clientes" in the UI shows the restaurant's customers, so in code and URLs it is `customers` (`/customers`, `src/routes/_app.customers.tsx`), not `users`. In code, `users` are the restaurant's own accounts (staff who log in).

## Real time

The shell opens a single SSE connection (`LiveProvider`). A screen subscribes with `useLiveEvents((e) => ...)` (see `PlanView` in `src/components/floor-plan/`). Events are typed in `src/server/events.ts` (`AppEvent`).

While the connection is down the browser retries by itself. It gives up when a reconnection gets a non-200 answer (redeploy, database unavailable, expired session); `LiveProvider` then asks who is signed in and opens a new connection, waiting from 1 s up to 30 s between attempts, or sends the user to login when the session is gone. A screen that needs fresh data after a gap reads `useLive().connected`.

A full page load runs no React cleanup and the old page may stay in the back/forward cache, so `LiveProvider` closes the connection on `pagehide` and opens it again on `pageshow` when the page is restored (`persisted`). Production also needs HTTP/2 (see Deployment in `docs/stack.md`).

## Language

The profile menu (and "Más" on phones) has the `ES | EN` selector: it applies at once and is saved on the account. Navigation titles and every text come from the catalog (`docs/i18n.md`).

## Updates

The "Novedades" screen (`/updates`, `src/components/updates.tsx`) shows static texts. The entries and their three sections are in `src/lib/updates.ts`; the texts are in `src/i18n/es/updates.ts` and `src/i18n/en/updates.ts`. To add an entry, add one item to `ENTRIES` (unique `id`, section, title and text keys) and its two texts in both catalogs; the counts follow from the array. A new batch of entries goes first in its section, before the older ones. Announce only features that are already built. The owner approves the texts, in both languages, before the change is merged.

## Change password

The profile menu has "Cambiar contraseña" above "Salir", for hosts and administrators. It opens a dialog (`src/components/change-password-dialog.tsx`) that the shell renders outside the top bar, whose blur would trap a fixed child. The server side is in `docs/auth.md`.

## Appearance

The profile menu (and "Más" on phones) also has the appearance selector: four themes and the mode `Sistema | Claro | Oscuro`. See `docs/themes.md`.

## Notifications from other modules

```ts
import { notifyMessage } from './notifications'

// `db` is the database of the restaurant making the request (ctx().db in api.ts)
notifyMessage(db, NotificationType.created, 'notification.created', { name: 'Ana Pétest', shortDate: '2026-10-20', time: '20:00', origin: originMsg(Origin.web) }, 'Cliente')
// notificationMessage keys: 'notification.created' | 'notification.updated' | 'notification.cancelled'; each viewer reads
// `${key}.title` and `${key}.body` in their own language. `notify(db, { type, title, body, actor })` still works for plain text.
```

It stores the notification and publishes it live to all connected users. The feed is shared; the "unseen" counter is per user.

## Testing the panel in development

With `pnpm dev` running:

```
node scripts/seed-notifications.ts 3 http://localhost:3000
```

It uses `POST /api/dev/notify`, which exists only in development (404 in the production build).
