# Floor plan (zones, tables and occupancy)

Model (migration `003_floor_plan.sql`):

- `zones(id, name, position)`: zones with a fixed order.
- `tables(id, zone_id, shape, x, y, w, h, rotation, min_pax, max_pax)`: `shape` is `square | circle | rectangle`. `x, y` (center) and `w, h` are in units of a logical canvas of 100 × 62.5 (16:10); `rotation` is in degrees.
- `bookings(id, type, table_id, pax, status, seated_at, finished_at, created_by, finished_by, created_at)`: a table's occupancy is its `booking` with `status = 'sentada'` (seated). A partial unique index guarantees only one per table. Walk-ins (`type = 'walkin'`) use the statuses `sentada` (seated) / `finalizada` (finished); reservations (`reserva`) also use `proxima` (upcoming) and `cancelada` (cancelled), see `docs/reservations.md`.

There is no people counter on the table: `getPlan` (`src/server/floor-plan.ts`) joins each table with its `sentada` booking. Occupancy per zone (`seated / sum of max_pax`) is computed with `zoneOccupancy` (`src/lib/floor-plan.ts`), the same on server and client.

## Walk-ins

`seatWalkIn` and `releaseTable` (`src/server/walk-ins.ts`) return `{ ok: true, … }` or `{ ok: false, error }` (messages in Spanish); only "not authenticated" throws. The `releaseTable` server operation takes the `bookingId` and `seatedAt` on screen and is refused, changing nothing, when that party no longer occupies the table (already released, or another party seated since, even one that reuses the id of an undone walk-in); the screen shows the message and reloads the table. `seatWalkIn` has two callers: the table detail and the walk-in picker (`walk-in-dialog.tsx`, "Walk-in +" in the panel and the Timeline, and "Walk-in" in the KPI strip's "+" menu). `seatWalkIn` and `releaseTable` each publish `table.changed { tableId, occupation | null }` on the bus; the plan replaces that table's occupancy.

## Editing the sample plan

There is no editor yet. To change tables, add a new migration (the next free number in `migrations/`) with `INSERT/UPDATE` on `zones` and `tables`; do not edit `003`. Example:

```sql
INSERT INTO tables (id, zone_id, shape, x, y, w, h, rotation, min_pax, max_pax)
VALUES ('9S', 1, 'square', 60, 30, 9, 9, 0, 2, 4);
```

Keep each table inside the canvas (`x ± w/2` between 0 and 100, `y ± h/2` between 0 and 62.5); a test checks this for the sample plan.

## Screen

`/reservations?zone=<id>` (`src/routes/_app.reservations.tsx`): zone tabs, plan (`src/components/floor-plan/`) and table detail (bottom sheet below 1024px, anchored popover from 1024px).

The detail ends with that table's cancelled bookings for the date chosen in the panel ("Reservas canceladas del …"): booked time, name, status and people, ordered by time. The plan shows occupancy now and the list shows the chosen date, so the date is always written. It is read-only, has no search or filters and is not rendered when there are none. It updates live; a row arriving moves nothing above the list, so it may sit below the fold until the detail is scrolled.

## Blocking tables

A blocked table (`table_blocks`, row not closed) is drawn with a hatched fill and a padlock, and its accessible name says "bloqueada" (blocked). The detail of a free table offers "Bloquear mesa" (optional reason); that of a blocked one, "Desbloquear mesa" and "Reserva", without "Walk-in". `PlanTable.block` is the block active now (`{ id, reason, since, endsAt } | null`) and `PlanTable.blocks` lists every block of the table that has not ended or been unblocked (the active one first, then the scheduled ones); the `table.block { tableId, block, blocks }` event replaces that list live. The detail of an occupied table also offers "Mover mesa". See `docs/reservations.md`.

**Ranges** (`block-ranges`): "Bloquear mesa" also offers "Programar rango" with optional "Desde" and "Hasta" (date and time, restaurant time zone) and the quick choice "Hasta el cierre de hoy" (today's service closing, `Plan.todayClose`, hidden if there is none or it has passed). `todayClose` belongs to the day the plan was asked: from the restaurant's midnight it is hidden and the plan asked again. A block lasts from its start (included) to its end (excluded); an expired or not-yet-started block is not active, computed on read with no job. `usePlan` derives the active block from `blocks` at the server's clock (`server-clock.ts`, the one clock of the Reservas screen) and keeps one timer for the next start or end and for the restaurant's midnight, so the plan flips by itself. The detail of a blocked table shows "Hasta …" when it has an end, and every table lists its scheduled blocks ("Bloqueos programados") with "Cancelar bloqueo". The Timeline marks "Bloqueada" and draws a hatched band over the blocked part of the date shown.
