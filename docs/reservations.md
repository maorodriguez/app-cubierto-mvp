# Reservations and customers

Model (migration `004_reservations.sql`, on top of `bookings` from `003`):

- `customers(id, name, country_code, phone, email, search, created_at)`, unique by `(country_code, phone)`. `search` is the normalized name (no accents, lowercase) + the phone; the application maintains it for searching.
- `bookings` gains `customer_id`, `date` (`YYYY-MM-DD`), `time` (`HH:MM`), `origin`, `notes`, `cancelled_at`, `cancelled_by`. A reservation (`type = 'reserva'`) always has a customer, date and time; SQLite does not allow adding that `CHECK` with `ALTER`, so `createReservation` guarantees it and the tests cover it. Walk-ins also store `date` and `time`, so they show up in the day's panel.
- Statuses: `proxima` (upcoming) → `sentada` (seated) → `finalizada` (finished), or `proxima` → `cancelada` (cancelled). A table's occupancy is still its `sentada` `booking` (partial unique index).

## Dates and time zone

`date` and `time` are the restaurant's wall-clock time, without UTC. `TIMEZONE` (default `America/Bogota`) only decides what "today" is and the time when seating a walk-in; it is validated at startup. The utilities are in `src/lib/dates.ts`. Server responses carry `today` so the client does not use its own clock.

## Rules

- A reservation cannot be within the rotation time (configurable, 120 minutes by default; see `docs/availability.md`) of another `proxima` or `sentada` reservation of the same table on the same day. Walk-ins, cancelled and finished ones do not count.
- People between 1 and the table's maximum capacity; no booking on past dates; a new booking cannot be for a time of today that has already passed.
- Reusing the customer by phone does not change their name; it only fills in the email if it was missing.
- Only a reservation for today can be seated and only an upcoming one can be cancelled.

## Server functions (`src/server/`)

All receive the `DatabaseSync` as their first parameter and return `{ ok: true, … }` or `{ ok: false, error, fields? }`; only "not authenticated" throws.

```ts
import { createReservation, seatReservation, cancelReservation, listReservations } from './reservations'
import { findOrCreateCustomer, searchCustomers } from './customers'

createReservation(db, { customer: { name, countryCode, phone, email }, date, time, pax, tableId, origin, notes }, userId)
seatReservation(db, { id, userId })       // today, free table
cancelReservation(db, { id, userId })     // upcoming; notifies reserva.cancelada
listReservations(db, '2026-10-20')        // the day's reservations + walk-ins, by time
```

Creating and cancelling call `notify()` (`reserva.creada`, `reserva.cancelada`). Every change publishes `booking.changed` (and `table.changed` if occupancy changes).

## Screen

`/reservations?zone=<id>&date=YYYY-MM-DD&view=map|list|timeline&panel=collapsed`: plan on the left and panel on the right from 1024px (stacked below). The panel's chevron button collapses it (`panel=collapsed`, Map only; any other value shows it open): from 1024px to a 3rem bar at the right with the vertical text "Reservas", below that to one row under the plan. The bar shows the date when it is not today, and its content is hidden, not unmounted, so tab, filters and card errors survive. Toggling replaces the history entry and loads no data, but it is a route navigation, so like the view and zone switches it needs the server (the session check of `_app.tsx`). The panel has date navigation, tabs "Próximas" / "Sentadas" / "Finalizadas" (the latter includes cancelled ones) and actions Seat, Cancel (with confirmation) and Release table. Each hour header of the panel shows the time, the walk-ins of the group (left out when there are none) and its people, excluding cancelled ones, grouped with `groupByHour` like the List. On today's date the panel and the Timeline toolbar also have "Walk-in +", which opens the picker (`walk-in-dialog.tsx`): people from 1 to the largest table capacity, then a free, unblocked table that fits, from any zone. It follows the live plan, holds the day change while open and, when a call gets no answer, warns if the table then shows occupied, because the party may already be seated. The date does not change the plan, except for the list of cancelled bookings at the end of the table detail, which is that date's (`docs/floor-plan.md`). The form opens from "Reserva +", the empty state and the "Reserva" action in the table detail.

## Startup

Nitro v3 does not scan `server/` by default (`serverDir: false`), so `server/plugins/startup.ts` is registered in `vite.config.ts`. That plugin validates `SESSION_SECRET` (required unless `NODE_ENV` is `development`/`test`), `TRUST_PROXY` (production-like it must be `0` or `1`, see `docs/auth.md`) and `TIMEZONE` at startup: with invalid values the process exits instead of staying up and listening.

## Indicators (KPIs), List and filters

Everything is computed on the client with the live plan and the day's list, without new queries. The logic is pure and tested in `src/lib/`: `kpis.ts`, `booking-filters.ts` and `booking-groups.ts`.

The KPI strip (`kpi-strip.tsx`) has two labeled groups, always over unfiltered data:

- **Ahora** (now; from the plan; does not change when viewing another date): *Personas sentadas* (seated people) = people at occupied tables (walk-ins and reservations) over the maximum capacity of all tables; *Walk-ins activos* (active walk-ins) = tables occupied by a walk-in.
- **Del día** (of the day; of the chosen date, reservations only): *Reservas próximas* (upcoming), *Reservas sentadas* (seated) and *Reservas canceladas* (cancelled).

A "+" button in the strip, in the three views, opens a menu with "Reserva" (the booking form) and, on today's date only, "Walk-in" (the walk-in picker); on other dates the menu keeps "Reserva" alone. It is the List's way to seat a walk-in.

There is no "Personas en espera" (people waiting) figure: there is no waiting list.

`view=list` replaces the plan and the panel with the List (`booking-list.tsx`): groups by hour with counters (walk-ins, reservations and people, excluding cancelled), 56px rows with a colored dot and status text, a timer for seated ones with a single timer, a "…" menu with Seat, Cancel (with confirmation) and Release table, and a summary per zone (reservations, tables, people and walk-ins, excluding cancelled). An unknown `view` value falls back to Map.

The filters (`filter-bar.tsx`) are text search (name, phone with or without its dialing code, notes, table, zone or the customer's VIP mark, accent- and case-insensitive; "walk" finds walk-ins; "vip" finds VIP customers and also any table, note, name or zone with that text), type, zone and, in the List and the Timeline, status. They are shared between the Map panel, the List and the Timeline, survive changing date and view, and are lost on reload (they are not in the URL). The actions on reservations (`use-booking-actions.ts`) are the same in the panel and in the List.

## Edit, move and block

- **Edit** (`updateReservation`): replaces date, time, people, table, origin and notes of an **upcoming** reservation; the customer is not edited. Same rules as when creating, with the overlap computed without counting the reservation itself. With no changes it returns success without writing or notifying. The form (`reservation-form.tsx`) works in edit mode with `editing`.
- **Move** (`moveBooking`): changes the table of a **seated** group (reservation or walk-in) to another free, unblocked table with enough capacity, keeping `seated_at` (the timer does not restart). For a reservation the overlap at the destination is also checked. Upcoming reservations are moved by editing their table. The caller passes the `seatedAt` it shows and a group that is no longer that one is refused (see Undo). The destination is chosen in `move-dialog.tsx`.
- **Notification `reserva.actualizada`**: only if editing or moving changes the date, time, people or table of a reservation; notes, origin, walk-ins and rejections do not notify. Text: `Reserva de {cliente} actualizada: {dd/mm} - {HH:MM}, mesa {id}`.
- **Block** (`src/server/blocks.ts`, table `table_blocks`): takes a free table out of service, with an optional reason (up to 200 characters), until someone unblocks it. You cannot seat on it, create reservations for it or move reservations to it (`La mesa está bloqueada`); the upcoming reservations it already had are kept and edited to move them. An occupied table cannot be blocked. Blocking an already blocked table and unblocking one that is not blocked are idempotent. Each block is a row: unblocking closes it and the history is kept (shown in Configuración → Seguimiento). The plan carries `block` on each table and receives the `table.block` event.
- Each edit or move stores `updated_at` and `updated_by` in `bookings` and publishes `booking.changed` (and `table.changed` for the tables involved when moving).
- **Block ranges** (`block-ranges`, migration `020_block_ranges.sql`: `starts_at`, `ends_at`, epoch ms; NULL = from `blocked_at` until unblocked): `blockTable` takes optional `startDate`/`startTime`/`endDate`/`endTime` (wall-clock in the restaurant time zone, converted by `zonedToEpoch` in `src/lib/block-range.ts`). A block is active from its start (included) to its end (excluded). Walk-ins, seating, moving a seated party and restoring a finished booking only look at the block **active now**; creating a booking, or editing one onto another table or to a date or time where it newly meets a block (a booking already inside a block window can still be adjusted on its table while it only meets blocks it already met), is rejected (`La mesa está bloqueada`) when a live block overlaps the booking's window (time + `rotationFor`, strict overlap), so open-ended blocks still reject every later date. Blocks of a table never overlap (`La mesa ya tiene un bloqueo en ese rango`); validation: end in the future and after the start, nothing more than 365 days ahead, date and time together. `unblockTable` takes an optional `blockId` to end the active block or cancel a scheduled one. Blocking an occupied table is only rejected when the block starts now.
- Out of scope: recurring blocks, blocking several tables at once, notifying about bookings that already fall inside a new block, and excluding blocked tables from the indicators' capacities.

## Undo

`undoBooking(db, { id, seatedAt, action, userId }, now)` (`src/server/undo.ts`; `src/lib/undo.ts` decides with `canUndo` what is offered and the buttons use it too) reverts the last step according to the row's status. The `id` alone does not identify a party (an undone walk-in's id is handed to the next booking), so `seatedAt` must match the row's, as in `releaseTable`, and `action` (`seat`, `walkin` or `release`, what the screen offered) must still be the step the row allows, so a stale "Undo release" does not delete a walk-in that is already back; otherwise it answers `Esa reserva cambió desde que se mostró. No se hizo ningún cambio.`

- **Seated reservation → goes back to Upcoming**, without `seated_at`; it keeps the rest of its data and the table becomes free. It can be seated again (for example, after editing the table).
- **Seated walk-in → deleted** (`DELETE`): it disappears from the lists, the metrics and the reservation database and leaves no trace; it asks for confirmation. An already released walk-in is not deleted: first the release is undone.
- **Finished 10 minutes ago or less (`UNDO_RELEASE_MINUTES`, inclusive limit) → goes back to Seated**, with the same `seated_at` (the timer continues) and without `finished_at` or `finished_by`. It is rejected if the window has passed (`Ya no se puede deshacer: pasaron más de 10 minutos`), if another group occupies the table (`La mesa ya está ocupada`, because of the unique index) or if it is blocked.
- Upcoming, cancelled and old finished ones answer `No se puede deshacer`; a nonexistent reservation, `Reserva no existe`.

Events: `table.changed` and `booking.changed` as when seating or releasing, and `booking.removed { id, date }` (new) when deleting a walk-in; `useReservations` receives it and removes the row. "Deshacer" button on the panel card (Seated and recently Finished), in the List's "…" menu and in the detail of an occupied table. What is undone is not audited, there are no notifications and the window is not configurable.

## Survey link

A seated or finished reservation (never a walk-in) has "Encuesta" in its card and in the List's "…" menu, however long ago it finished (`docs/surveys.md`).

## Timeline (`view=timeline`)

Third view of `/reservations` alongside Map and List (an unknown `view` value falls back to Map). It shares with them the date, the indicators, the live state (`useReservations`, `usePlan`, `useBookingActions`) and the filters (`FilterBar` with status); `src/components/reservations/timeline.tsx` and `timeline-block.tsx` only draw what `src/lib/timeline.ts` (pure) computes.

- **Data**: `listReservations` also returns `rotationMinutes`, `window` (the date's booking schedule with its exception; `null` if there is none or the day is closed) and `timezone`. A change of rotation or schedule arrives when the day is reloaded.
- **Axis**: 30-minute columns (64px). It runs from the day's booking schedule or, without it, from 11:00 to 23:00, extended by any block and limited to 00:00–24:00 (it does not cross midnight). On opening it scrolls to the current time or to the first block.
- **Rows**: one per table, grouped by zone (collapsible header with `aria-expanded`); the zone filter hides the others. Table column and hour header are fixed (`sticky`); scrolling happens inside the container, not on the page. A blocked table shows "Bloqueada" and its reason. The "+" button on each row opens the reservation form with that table. On today's date the toolbar has "Walk-in +" (the same picker as the panel).
- **Block duration** (`blockInterval`): reservation = time + rotation, and if it is seated, is for today and has run over, until now; walk-in = from when it was seated until it was released or until now (minimum 30 minutes; with no end time on another date, the rotation). Cancelled ones are neither drawn nor counted, except with the Canceladas filter (dimmed).
- **Conflicts**: non-cancelled blocks of the same table that overlap (`a.start < b.end && b.start < a.end`; touching at an end does not count) get a hatched pattern, an icon and "Conflicto" in their `aria-label`, and are distributed into lanes within the row. Each block is a 44px button with "Cliente, N personas, mesa X, HH:MM a HH:MM, estado[, conflicto]".
- **Now line** only if the date is today and falls within the axis; it is refreshed every 30 seconds.
- **Actions**: clicking a block opens its `ReservationCard` in a dialog (Escape or clicking outside closes it and focus returns to the block); Edit and Move close the dialog and open their forms, the rest (seat, cancel, release, undo) leave the card open to see the result or the error.
- Out of scope: zoom, dragging or resizing, shifts, history, open reservations, printing, per-reservation custom durations and time-range blocks.
