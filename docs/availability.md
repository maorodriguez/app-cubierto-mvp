# Availability and settings

Screen `/settings` (`src/routes/_app.settings.tsx`), with three tabs in the URL (`?tab=information|tracking|sessions`; an unknown value falls back to Información). Sesiones is described in `docs/auth.md`, "Open sessions".

## Model (migrations `006_availability.sql`, `008_schedule_exceptions.sql`, `009_capacity_limits.sql`, `014_limit_filters.sql`, `015_zone_hours.sql`, `016_rotation_rules.sql` and `019_rotation_weekdays.sql`)

- `schedules(kind, weekday, open, start, end, updated_at, updated_by)`: schedule per day of the week, in two sets (`atencion` (service) and `reservas` (bookings)). **No row means "undefined" and restricts nothing**; `open = 0` is "closed". `weekday` follows `Date.getUTCDay()` (0 = Sunday); the screen shows Monday to Sunday.
- `settings(key, value, …)`: `rotation_minutes` (15–480, default 120), `anticipation_minutes` (0–1440, no row = no minimum; typed in hours on `/settings` and stored in minutes; a restaurant gets a row with 60 when it is created) and `max_advance_days` (1–365; no row = no limit).
- `config_log(kind, action, user_id, created_at)`: one row for each thing that changes, with the text already written. A change of the minimum lead time is written in hours (`Anticipación mínima: 1 → 1,5 horas`); rows recorded before this keep their minutes.

- `schedule_exceptions(date, open, start, end, reason, updated_at, updated_by)`: one exception per date (the date is the key) that **replaces** the booking schedule of that day; `open = 0` is "closed", `reason` is optional (up to 100 characters).
- `capacity_limits(id, kind, weekdays, date, start, end, max, zone_id, pax_min, pax_max, updated_at, updated_by)`: limits of people or bookings per time window. `weekdays` is an ordered list of days (`'1,2,3,4,5'`, 0 = Sunday) or `NULL`; `date` is a date or `NULL`; a `CHECK` requires exactly one of the two. A unique index by kind, scope and window makes saving the same limit update its maximum.

With no rows the system behaves as it did before this change.

## Rules (`src/lib/availability.ts`, pure)

`checkReservation(rules, { date, time }, now)` returns the rejection reason or `null`, in this order (the date's exception, if any, replaces the weekly schedule in steps 2 and 3):

1. **Maximum days** in advance (`No se aceptan reservas con más de N días de anticipación`).
2. **Closed day** (`No se aceptan reservas ese día`; if an exception with a reason closes it, `No se aceptan reservas ese día (Nochebuena)`).
3. **Outside hours** (`Fuera del horario de reservas (12:00 - 22:00)`; the start and the end are valid).
4. Minimum **anticipation**, if the value is greater than 0: wall-clock time from now to the booking, also across midnight.

The schedule that applies to a date is that date's exception if it exists; otherwise the booking schedule if it exists, otherwise the service schedule, otherwise none. When saving, the booking schedule must fit inside the service schedule and, conversely, the service schedule cannot be shorter than that day's bookings. Schedules do not cross midnight (start before end).

## Where they apply

- While a restaurant's public page is on, its opening hours are public (`docs/public-page.md`). Booking hours and date exceptions are not.
- `createReservation` first rejects, with no rule configured, a time of today that has already passed (restaurant time zone).
- `createReservation`: always, before the overlap check (the day error is attached to the `date` field; the time and anticipation errors, to `time`).
- `updateReservation`: only if the date or time changes. Editing notes, people or table of a reservation that no longer meets the current rules works (no retroactive effect).
- Seating, moving and walk-ins do not consult the schedules.
- The table overlap check (`findClash`) uses the **rotation of the earlier booking** (see "Rotation by party size and zone") in create, edit and move.

## Saving and tracking (`src/server/availability.ts`, `tracking.ts`)

`saveSchedule` replaces the seven days of a schedule and `saveRules` the three values. Each save compares against what is stored, writes only what changes and records one entry per change (`Horario de atención · lunes: 12:00 - 22:00 → 12:00 - 23:30`, `Rotación: 120 → 90 min`), all in one transaction; with no changes or if rejected it records nothing. Expected errors are returned as `{ ok: false, error, fields }`.

The **Seguimiento** tab (`getTracking`) shows the last 200 entries of `config_log` and `table_blocks`, 25 per page (table block history with who blocked and unblocked and when, each block's period and its state: active, scheduled, ended by itself or unblocked; see `block-ranges` in `docs/reservations.md`), with dates in the restaurant's time zone (`TIMEZONE`).

Editing and reading the settings needs the `settings` permission (the restaurant administrator); the user is stored in `updated_by` and in the log.

## Last change of each setting ("Creación/Modificación")

`/settings`, Información tab, shows when each stored row was last saved and by whom: `updated_at` in the restaurant's time zone and the email of `updated_by` (also for a deactivated or deleted user). Only the last save is stored, so there is one date and the screen does not say whether it was the creation or a change; a zone interval is never updated, so its date is always the creation. A save that changes nothing moves no date. A day "Sin definir" or a value at its default has no row and shows nothing.

| Editor | Stamp |
|---|---|
| Opening hours, booking hours | per day |
| Rotation and lead time | per value (three), under its field |
| Rotation by party size, zone or day | per rule |
| Zone hours | per interval |
| Availability limits, date exceptions | none (no scenario table defines the column) |

From 1024 px it is a column with one heading per list (none while the list has nothing saved), and a long email is cut with the whole address as its `title`; below that it is a line under the row (`src/components/last-change.tsx`). `getConfig` returns the rules plus `stamps` (both schedules and the three values) and `timezone`; the items of `getRotationRules` and `getZoneHours` carry `stamp`. All three need the `settings` permission. `getRules`, which bookings and the floor plan call, returns no stamps: hosts must not receive these emails.

## Saving over a newer change

No save or delete on the Información tab writes over something its editor has not read. Each section has a **version**: every stored row and its `updated_at` (`src/lib/config-version.ts`). The editor sends the version it shows, and the server compares it with the stored one right before writing (`src/server/config-version.ts`). If they differ, nothing is written or logged, the page reloads the values and the section says "Esta sección cambió mientras la editabas. Ya muestra lo guardado: revísalo y vuelve a intentarlo." The message names nobody: the other write may come from the same user in another tab.

| Section | Version covers | After a refusal |
|---|---|---|
| Opening hours, booking hours | the stored days of that schedule | the form takes the stored values; unsaved edits are dropped |
| Rotation and lead time | the three stored values | same |
| Rotation by size, zone or day; zone hours; limits | the listed rows | the list reloads; what was typed in the add form stays |
| Date exceptions | the listed rows | the list reloads; an open edit is closed, a new entry stays |
| Public page: contact details | the saved row | the form takes the stored values; unsaved edits are dropped |
| Public page: switch | the time of its last change (platform database) | the section reads it again and shows the stored value |

- An add form sends the version it was started from (`useSeen` in `src/components/config-conflict.ts`), not the newest one: saving another section reloads the page, and the entry may be older than the list below it. Once saved, refused or emptied it follows the list again.
- The weekly schedule and turnover inputs are locked while a save runs and until the stored values are in. They stay enabled, to keep the focus after Enter, and are marked `aria-readonly`: the first change tried meanwhile, from any source, is not applied, takes the focus away so that nothing typed on after it lands either, and the form says so.
- The versions of limits and exceptions start with the day they were read on, and the server compares from that day on: a row that leaves the list at midnight is not a change.
- The check is per section, so an unrelated row added by someone else also refuses the next save once.
- Deletes are checked too: SQLite can give a new row the id of a deleted one.
- The weekly schedule and turnover editors keep their values, stamps and version together. An untouched one takes newer values when the page reloads, or once the focus leaves the form if a field or its Save button had it, so a save from there sends what is on screen and is refused; one with unsaved edits keeps the old ones, with the old stamps, until it is saved. After a save of the form itself it takes the stored values even with the focus inside, and if that changes what it shows the field loses the focus.
- The server runs as one process and checks and writes synchronously, so no request runs in between.

## Public page

The first section of the Información tab, "Página pública", turns the restaurant's public page on or off and edits its contact details (`docs/public-page.md`). Turning it on or off is recorded in Seguimiento as `regla` (`Página pública: apagada → encendida`); the contact details are not, and the section shows who saved them last. The switch keeps the newest answer it has read over an older copy of the page's loader (`useHeld`, `src/components/config-conflict.ts`).

## Date exceptions

From `/settings`, Información tab, section "Excepciones por fecha": for a specific date you define "closed" or "open from HH:MM to HH:MM" with an optional reason. Saving a date that already has an exception replaces it.

- **Replaces, does not add**: it takes precedence over that date's weekly booking and service schedule. It is **not** required to fit inside the service schedule, so that a normally closed day can be opened (an event). The maximum days and the minimum anticipation still apply.
- **Validation** (`exceptionInputSchema(today)`): real date, not before today nor more than 730 days ahead; `HH:MM` times with start before end (only if open); reason trimmed to up to 100 characters. Errors go per field (`date`, `start`, `end`, `reason`).
- **Where they apply**: `createReservation` and `updateReservation` (the latter only if the date or time changes) read the exceptions from today onward with `getRules(db, today)`. Seating, moving, walk-ins and reservations already made are not affected: if a day becomes closed, the list only shows how many upcoming reservations there are that day (`upcoming`, excluding cancelled, seated, finished and walk-ins) so they can be notified.
- **List**: `listExceptions(db, today)` shows from today onward, from the nearest date to the farthest; past ones are kept in the table but not listed. Editing fills the form with the values; deleting is immediate (it is recorded).
- **Tracking**: each creation, change or removal is recorded in `config_log` as kind `horario` (the `CHECK` on `kind` admits no other) with the text `Excepción de horario · 24/12/2026: sin excepción → cerrado (Nochebuena)`; the reason also counts as a change and saving the same thing records nothing.
- **API**: `getExceptions`, `saveException` and `deleteException`, session required; "today" is the one in the restaurant's time zone.

## Availability limits

Section "Límites de disponibilidad" of `/settings`, Información tab. A limit sets the maximum of **people** or **bookings** in a time window (start and end included), on weekdays or on a specific date.

- **How it counts** (`src/lib/capacity-limits.ts`, pure): a reservation falls in the window by its **start time**; duration is not modeled. The **non-cancelled** reservations of that date (upcoming, seated and finished) within the window are added up plus the new one, and it is rejected if it exceeds the maximum (exactly at the maximum is accepted). **Walk-ins do not count** and are not limited. If several limits apply, all must be met and the message is the one for the lowest maximum: `Se alcanzó el límite de 40 personas entre 20:00 y 22:00` (singular with 1).
- **Where it applies**: `createReservation` (after the schedules and before the table overlap check) and `updateReservation` if the date, the time, **the people or the zone of the table** change, not counting the edited reservation. The error goes to the time field, else to the people field, else (only the table's zone changed) to the table field. Seating, moving, cancelling and walk-ins do not consult limits; existing reservations do not change. `checkCapacity(db, …)` only reads the day's reservations if some limit applies to that time.
- **Validation** (`limitInputSchema(today)`): scope of days **or** date (not both nor neither; date from today up to 730 days), `HH:MM` window with start before end, integer maximum from 1 to 5000 people or 1000 bookings. All errors come out at once per field (`scope`, `days`, `date`, `start`, `end`, `max`, `zone`, `paxMin`, `paxMax`).
- **Saving** with the same kind, scope, window and restriction **updates the maximum**; to change the scope or the window, delete it and create another. The list (`listLimits`) shows the weekly ones and the date ones from today; past ones are kept without being listed.
- **Tracking**: creation, maximum change and removal are recorded as kind `regla`: `Límite de personas · lunes a viernes · 20:00 - 22:00: sin límite → 40`. Saving the same maximum records nothing.
- **Restriction by zone and party size** (migration `014_limit_filters.sql`: `zone_id`, `pax_min`, `pax_max`, all NULL = no restriction): a limit can apply only to the bookings of a zone (the zone of the booking's table) and/or to a party size range (inclusive, either bound optional, 1 to 500). A restricted limit **counts only the matching bookings and rejects only a matching new one**: "at most 3 bookings of 6 to 12 people between 20:00 and 22:00", "at most 30 people on the terrace". The message and the tracking text include the restriction (`Se alcanzó el límite de 3 reservas de 6 a 12 personas en Terraza entre 20:00 y 22:00`). Limits that differ only by restriction coexist; saving the same restriction updates the maximum. The editor has a zone selector ("Todas las zonas") and "Personas desde / hasta"; the zone must exist (checked on the server).
- **Moving a seated booking** (`moveBooking`) never consults the limits, as before; its count simply follows its new table's zone, so a move between zones can use up a zone limit and make later bookings in that zone be rejected. It is an explicit non-goal to block it.
- **Moving a booking to a table of another zone** (`updateReservation`) consults only the limits restricted to a zone, since no unrestricted count moves; a move inside the zone, or changing notes or origin, consults nothing.
- **API**: `getLimits` (also returns the zones for the selector), `saveLimit` and `deleteLimit`, session required.

## Booking hours per zone

Section "Horarios por zona" of `/settings`, Información tab. `zone_schedules(id, zone_id, weekdays, start, end, updated_at, updated_by)` (migration `015_zone_hours.sql`): an interval for a zone on some weekdays (same list format as limits; `CHECK (start < end)`; unique by zone, days and interval). A zone can have several intervals, including on one day (lunch and dinner).

- **Rule** (`src/lib/zone-hours.ts`, `zoneRejection`): if the zone of the booking's table has intervals for the weekday of the date, the time must be inside one of them (start and end included); a weekday without intervals for that zone is not restricted. It is an **extra** restriction: the restaurant's booking hours are checked first and keep their message, so the effective hours are the intersection. On a date with an **exception** the zone hours are skipped (the exception replaces them, e.g. to open the terrace for an event). Message, on the time field: `La zona Terraza solo acepta reservas de 12:00 a 16:00` (several intervals: `de 12:00 a 15:00, de 19:00 a 22:00`).
- **Where it applies**: `createReservation` always; `updateReservation` if the date, the time or the zone of the table change (editing notes, people or a table of the same zone consults nothing). Walk-ins, seating, moving seated bookings and cancelling do not consult it, and existing bookings do not change when intervals are added or removed.
- Like the restaurant-hours check, editing the time of a booking whose date is already past ignores any exception for that past date (past exceptions are not loaded), so the zone hours apply there.
- **Editor** (`src/components/config/zone-hours-editor.tsx`): zone, days, start and end; the same interval again says "Sin cambios"; the list is grouped by zone with a delete action; to change an interval, delete it and add another. Errors per field (`zone`, `days`, `start`, `end`); the zone must exist.
- **Tracking**: each creation or removal is recorded as kind `horario`: `Horario de zona · Terraza · sábado, domingo: sin horario → 12:00 - 16:00` (and the reverse when deleting).
- **API**: `getZoneHours` (also returns the zones for the selector), `saveZoneHours` and `deleteZoneHours`, permission `settings`.

## Rotation by party size, zone and weekday

Section "Rotación por tamaño, zona o día" of `/settings`, Información tab. `rotation_rules(id, zone_id, pax_min, pax_max, weekdays, minutes, updated_at, updated_by)` (migration `016_rotation_rules.sql`, rebuilt by `019_rotation_weekdays.sql` to add `weekdays`, ids kept): a rotation of 15 to 480 minutes for the bookings of a zone, of a party size range (inclusive, either bound optional, 1 to 500) and/or of some weekdays (`'5,6'`, 0 = Sunday, sorted, NULL = every day; the weekday of the booking's date). A rule must restrict the zone, the party size or the days (none or all seven days restrict nothing); the general rotation (`rotation_minutes`) stays the default and is not a rule. Saving the same restriction and days updates its minutes; rules that differ only by days coexist.

- **Which rule applies** (`rotationFor`, `src/lib/rotation.ts`, pure): among the rules that match the booking (its table's zone, its people, the weekday of its date), the one with more restrictions (zone, range and days count one each); with the same number, the narrower party size range (span `max - min`; an open end or no range at all is infinite, so 6-12 beats 6+ and also beats a rule by zone or days alone: "6-12 → 90" wins over "Terrace → 200" for a party of 8 on Terrace); then the longest. It is a total order by key, so the result does not depend on the order the rules are read (`getRules` reads them `ORDER BY id`); none = the general rotation.
- **Overlap** (`clashes`): the **earlier** of two bookings of the same table and day holds the table for its own rotation. A later booking clashes if it starts before that ends (`later - earlier < rotation of the earlier`); one requested earlier than an existing booking clashes if it would still hold the table when the existing one starts (its own rotation). At the same time they clash. With no rules it is exactly the old `|difference| < rotation`.
- **Where it applies**: `createReservation`, `updateReservation` when the table, date or time change (or the people, if that changes the rotation that applies), and `moveBooking` (the booking's own party size and date and the destination table's zone). Both bookings of a clash are on the same day, so the weekday is shared. The Timeline draws each block with the rotation of the day shown (`DayListing.rotationRules`, `buildTimeline`), so what it shows agrees with what the server accepts. Existing bookings are never rewritten.
- **Editor** (`src/components/config/rotation-rules-editor.tsx`): zone ("Todas las zonas"), people from and to, day toggles (none = every day), minutes; errors per field (`zone`, `paxMin`, `paxMax`, `days`, `minutes`, `restriction`); the list shows each rule with its days and a delete action; a failed call shows a message.
- **Tracking**: kind `regla`: `Rotación de 6 o más personas en Terraza · viernes, sábado: sin regla → 150 min` (days alone: `Rotación sábado: …`), `150 min → 180 min`, `180 min → sin regla`.
- **API**: `getRotationRules` (also returns the zones), `saveRotationRule` and `deleteRotationRule`, permission `settings`.

## Out of scope

Limits by number of tables (a booking holds one table, so it equals a bookings limit), subzone, with operators or over several dates at once; counting walk-ins; waiting list; showing occupancy when booking and the shift grid; service-schedule exceptions, by date range or recurring, cancelling or moving reservations when closing a day, zone hours per date or for walk-ins, rotation by subzone, with operators, per rule anticipation or for walk-ins and schedules that cross midnight.
