# Manual walk-through (browser)

A repeatable end-to-end check of the main flows in a real browser, done with Chrome DevTools (or Playwright). It finds what unit tests do not: layout, focus, console issues, real network behavior.

## Setup

1. A throwaway database (an empty folder, or a copy of a previous version's database with no real data; the repository has no seed script), `pnpm exec vite dev --port 3211 --strictPort` with `DATABASE_PATH` and a `SESSION_SECRET` of at least 32 characters.
2. On an empty database, sign in at `/platform/login` with the development super-admin (see README) and create a restaurant and its administrator. Never use real credentials on a development database.

## Flow

| Step | What to check |
|---|---|
| Sign in, saved language | the sign-in, platform sign-in, forgot-password and reset-password pages are in English with no language switch, even with a `locale=es` cookie or a Spanish browser; the saved language applies after signing in; signing out shows English again |
| Change own password | from the profile menu, with a second browser signed in as the same user: a wrong current password is refused on its field; after saving, "Contraseña actualizada", this browser keeps working and the second one reaches the sign-in page within about 30 seconds |
| New booking (form) | the browser console shows no "form field without id or name" issue; the time field accepts a value; the booking appears in the list and a notification is raised |
| Customers: blacklist | the dialog (counter, focus), the badge in the table and on the booking card, a new booking for that phone is rejected with the reason **once**; the "Lista negra" card goes up and down by 1 with the mark |
| Reservations: VIP search | type "vip" in the search: the bookings of VIP customers stay in the Map panel, the List and the Timeline; a text with no match shows "No results" (empty rows in the Timeline); "Clear filters" brings the day back |
| Failed load (any page) | with a page open, stop the server and follow a link: translated message and retry, styled, no error text; retry recovers once the server is back |
| Customers: tags | create a tag, a duplicate ("prénsa" for "Prensa") is rejected, assign from the detail panel, the chip shows in the list |
| Table detail: block with a range | the popover stays inside the window with the "Programar rango" form open; the scheduled block is listed; a booking whose rotation reaches the block is rejected, one inside it cannot pick the table, one after it is accepted |
| CSV export | the downloads, metrics included (fetch the endpoints in the page), have the dated name, the byte-order mark, semicolons and the new columns |
| Language, theme, mode | switch to English, Ocean and light, then dark; every text changes at once |
| Phone width (390 px), dark mode | no horizontal scroll in Settings; the English tab bar never clips a label; the Settings jump links land on each editor below the sticky header |
| Accessible names | on Settings, the customer and reservation forms and the tag manager, with errors showing: each control's accessible name (DevTools accessibility tree, or `locator.ariaSnapshot()`) is exactly its visible label, the control shows `invalid`, its `aria-describedby` points at the alert, and the saved/deleted `role="status"` regions exist before any save. Form fields use the `Field` component (`src/components/field.ts`); `test/field-component.test.ts` guards the structure |
| Platform: soft delete | in `/platform`, "Eliminar" on a restaurant asks for its typed name (a wrong one shows the error on the field, the dialog's accessible name is its title); it moves to "Eliminados", its users get `Credenciales inválidas` on sign-in, "Restaurar" brings it back. In its users panel delete a host (it moves to "Eliminados", cannot sign in), the last administrator is refused, "Restaurar" returns the user. No horizontal scroll at 390 px |
| Not-found page | `/does-not-exist` and `/reservas` signed out: English page, no redirect, link goes to sign-in (check the status with `curl -i -H 'Accept-Language: es' -H 'Cookie: locale=es' http://localhost:3000/does-not-exist`: `HTTP/1.1 404`, `<html lang="en">`, and no `location` header); signed in as a Spanish user: Spanish page with their theme and mode, link goes to Reservations; unknown URL under `/platform` as a Spanish platform admin: Spanish page, link goes to `/platform` |
| Updates (admin) | `/updates` at 1440 and 375 px in both languages: the three cards and their counts; Anterior and Siguiente dim at the ends and stay in place; with focus in the slide, the arrows, Home and End move; "Otros servicios e integraciones" is empty with a link to Reservations; switching language keeps the slide; a host lands on `/reservations` |
| Events | create, edit and deactivate; a repeated name, date and start is refused on the name; save from two tabs (the second is told the event changed); with the network off, saving keeps the form and closing it leaves a notice with "Try again"; no horizontal scroll at 375 px |
| Offline | with the network off, saving in the configuration editors shows "The operation could not be completed" instead of nothing |
| Collapsed reservations panel | at 1440 the panel becomes a bar at the right and the plan widens; at 375 it is one row under the plan; tomorrow's date shows on the bar (and is read out), today's does not; Tab skips the hidden controls; reload and List and back keep it; Back does not step through toggles; the page does not jump to the top |
| Walk-in picker | "Walk-in +" (panel and Timeline, today only): Tab stays inside, Escape, backdrop, close and Cancelar return focus to the button; seating updates plan, figures and "Sentadas"; a second session that takes the table first gets "ya no está disponible"; with the network off the dialog keeps the table and says the operation failed |
| Survey link and answer | "Encuesta" on a seated and on an old finished booking (card, Timeline, List menu), not on a walk-in; create and copy; in a second browser without a session, open and answer; reopening says "Ya respondiste esta encuesta"; an expired one says "Este enlace venció"; a changed token is the not-found page; repeat with the public page off; 1440 and 375, light and dark |
| Survey list | as admin, `/surveys`: both averages and their totals; status, period, range, search and sorting, also by URL; change a status (four colors); add and delete a comment; "Llamar" and "WhatsApp"; empty with and without filters; a host gets no module; 1440 and 375, es and en, light and dark |
| Survey metrics | as admin, `/surveys` "Métricas": change of tab, range, rating and comments, also by URL; six figures with their comparison; charts with no data, one answer and a year; arrows on the bars and the line; "Exportar CSV" has the rows on screen and no customer data; 1440 and 375, es and en, light and dark |
| QR metrics | as admin, `/metrics` tab "Métricas QR": the period is kept on changing tab; total, peak hour and the three charts add up; never scanned and a period without scans show 0 and "Sin escaneos"; arrows reach the 24 hours; with the public page off the note links to Configuración; without a public `https` address there is no code; a host lands on `/reservations`; 1440 and 375, es and en, light and dark |
| KPI "+" menu | in the three views: "Reserva" and "Walk-in" today, only "Reserva" on other dates; Escape returns focus to "+", a press outside closes it, closing the picker returns focus to "+"; the menu stays inside the screen at 375 |

## Notes

- With DevTools, time and date inputs need their value set with the native setter plus an `input` event; the screenshot tool only saves inside the workspace folders (take them inline).
- Last run: 2026-10-20, findings fixed in the change `ui-polish`.
