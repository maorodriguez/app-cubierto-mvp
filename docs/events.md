# Events

`/events` is the restaurant's event calendar. Administrators only (permission `extras`); the host does not see events anywhere. Events are information for the staff: they change **no** availability, booking, limit or public page. To close or limit a day, use Settings (`docs/availability.md`).

## Data

Table `calendar_events` in each restaurant's database (migration `023_calendar_events.sql`). Rules shared by the form and the server: `src/lib/calendar-events.ts`.

| Field | Rule |
|---|---|
| Name | required, up to 100 characters, no control characters; `name_key` is its identity without accents or case |
| Date | required, not past and at most 730 days ahead. The date the event already has is always accepted |
| Start, end | required, `HH:MM`, start before end. No event crosses midnight: 23:59 is the latest end |
| Capacity | optional, 1 to 5000. Not enforced against bookings |
| Price | optional, up to 60 characters, free text |
| Description | optional, up to 1000 characters, plain text |
| Active | on by default. Events are deactivated, never deleted |

An inactive event stays in the calendar, the day list and the search, with the label "Inactivo", and never appears in "Próximos".

## Saving

`src/server/calendar-events.ts`; functions `getCalendarEvents`, `createCalendarEvent`, `updateCalendarEvent`.

- **Repeated events**: same name, date and start as another event (active or not) is rejected.
- **Retry**: the creating form sends a `requestKey`. Sending it again edits the event it already created instead of adding another.
- **Concurrent edit**: the form sends the `version` it was opened with. If the stored one differs, nothing is written and the answer says the event changed. Values identical to the stored ones succeed and write nothing.
- **An answer that is not the server's** (a proxy's or an error page, even with 200) is a failed save: the form stays open with its text and says the operation could not be completed.
- **Closing the form** after a failed or refused save reloads the list; if the server does not answer, the screen stays with a notice and "Reintentar". A page served by something in front of the server (a proxy's) counts as no answer, as in Encuestas.
- **Reload**: "Cargando…" shows above the list until the reloaded data is in, also while a save whose form was closed is still running, and "Editar" is locked meanwhile. A save that finishes after leaving `/events` and coming back reads the list again but does not move to the saved day. A save that finishes after `/events` was left reloads nothing and does not bring it back, and neither does a search text still waiting its 300 ms (`src/components/use-still-here.ts`; the same for the Encuestas, Clientes and Base de reservas boxes). In those four boxes, and in the people minimum and maximum of Base de reservas, what is still waiting is applied if the user comes back before the other screen had opened.

## URL

| Parameter | Values |
|---|---|
| `date` | selected day, default today; years 2000 to 2100. A chosen or saved day is always written, even today's, so it stays after midnight; "Hoy" removes it |
| `q` | search text, up to 100 characters |
| `status` | `active` or `inactive`; absent means all |
| `page` | page of the search results, only with `q` |

Other devices do not update by themselves: they see changes on the next navigation or reload. A later live version should send only a "something changed" signal, because `/api/events` (the live channel, unrelated to this module) also reaches hosts.
