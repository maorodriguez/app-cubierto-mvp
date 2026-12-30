# Color themes

Each person chooses a **theme** (`classic`, `ocean`, `forest`, `sunset`) and a **mode** (`system`, `light`, `dark`) from the profile menu (and "Más" on phones); it applies at once and is saved on their account.

## How it works
- Colors are CSS variables written as `light-dark(<light>, <dark>)` in `src/styles.css` (`@theme`). `color-scheme` decides the side: `light dark` follows the device (`system`), `html[data-mode='light'|'dark']` forces one.
- **Roles** (what a theme redefines, in `src/themes/themes.css`): `primary` (actions, active states, focus), `secondary` (upcoming bookings, informational accents), `tertiary` (walk-ins, secondary accents), each with `on-primary` / `on-secondary` / `on-tertiary` for the text over it. `classic` is the default and lives in `styles.css`.
- **Shared by every theme**: neutrals (`background`, `surface`, `ink`, `muted`, `line`, `libre`, `scrim`, hatch), status colors (`sentada`, `alerta`, `cancelada`, `nuevo`, `on-status`; `nuevo` is the fixed blue of a new survey) and the chart series (`--series-1…6`, plus `--stripe-qr`, the second band of the QR stripes).
- The server paints `<html data-theme data-mode>` (from the account, else the `theme`/`mode` cookies, else `classic`/`system`), so there is no flash; `system` is resolved by CSS. `data-mode` is omitted for `system`.
- The public pages under `/r` always use the default look (`classic`, `system`) and read no cookie (`docs/public-page.md`).
- Preference: `users.theme` / `users.color_mode` and the same on `platform_admins` (migrations 012 and 003); `getMe`/`getPlatformMe` return it, `setAppearance`/`setPlatformAppearance` save the caller's own (the `self` permission).

## Older browsers
`light-dark()` needs Chrome 123+, Safari 17.5+ or Firefox 120+. `src/themes/fallback.css` (imported last by `styles.css`) redefines every mode-dependent variable with plain values inside `@supports not (color: light-dark(#000, #fff))`: light by default, dark by the device setting and by `html[data-mode='dark']`. It is **generated**: after changing a color in `styles.css` or `themes.css`, run `node scripts/build-fallback.ts`; `test/fallback.test.ts` fails if the committed file is out of date.

## Saving the look
The selector applies a choice at once and saves the whole look in order (`src/themes/saver.ts`). If a save fails or the server refuses it, the screen goes back to the last look the server confirmed (unless a newer choice exists) and a short message says it could not be saved. The language and the look of a page come from the session of its area (`/platform` uses the platform administrator's, the rest the restaurant user's), see `src/server/look.ts`.

## Adding a theme
1. Add the name to `THEMES` in `src/themes/themes.ts`.
2. Add a `[data-theme='name'] { … }` block to `src/themes/themes.css` with the six role variables as `light-dark(light, dark)` hex colors.
3. Add `theme.<name>` to `src/i18n/es/shell.ts` and `src/i18n/en/shell.ts`, and extend the `CHECK` of `users.theme` / `platform_admins.theme` with a migration.
4. `pnpm test`: `test/themes.test.ts` checks every role is defined and the contrast of every theme in light and dark.

Pick secondary and tertiary hues that do not collide with the status meanings (green = seated, amber = warning, red = cancelled): the tertiary must stay at an OKLab distance (×100) of at least 12 from the three status colors in light and in dark (tested). Occupied walk-in tables and blocks also carry a dashed inset outline, and selected toggles a check mark and, in forced-colors mode, an outline, so meaning never depends on color alone.

## Contrast
`test/themes.test.ts` reads the real palette from the CSS and checks, for each of the 4 themes × light/dark: ink and muted on background and surface ≥ 4.5; text on primary ≥ 4.5; text on secondary, tertiary and status fills ≥ 3 (`on-status` is white in light mode and near-black in dark mode); muted text on the free-table fill ≥ 4.5; roles, status colors and chart marks against the surface ≥ 3. The only pairs below the floor are the ones the original light look already had, kept so that look does not change, and they are an explicit list in the test (`KNOWN_BELOW_FLOOR`): white text on the seated green and the warning amber, muted text on the free-table fill in light mode, and those two colors as marks on white. Chart colors have no exception (WCAG 1.4.11): every series against the surface, series 1 and 2 also on the free-table fill (the track of "Satisfacción por origen"), and `--stripe-qr` on both. On the area charts the walk-in and QR scan lines carry a 1px edge in the surface color, drawn beneath every data line (`area-chart.tsx`, guarded by `test/chart-line-edge.test.ts`): against the 10% tint below them, in light, the QR scan line, and the walk-in line in General only, would be under 3:1 (the Walk-in segment keeps the edge for consistency).

Chart colors, validated with the `dataviz` skill (`validate_palette.js`):
- light, surface `#ffffff`, series `#2a78d6 #dd5b25 #0aa975 #ce8400 #dd719a #008300`: all checks pass (worst adjacent CVD ΔE 9.1, normal vision 17.1, every mark ≥ 3:1).
- dark, surface `#171b21`, series `#3987e5 #d95926 #199e70 #c98500 #d55181 #008300`: all checks pass (worst adjacent CVD ΔE 8.4, normal vision 19.3, every mark ≥ 3:1).

## Guard tests
`--color-qr-dark` (#000000) and `--color-qr-light` (#ffffff) are plain values, the same in every theme and mode, only for a QR image and its quiet zone (`survey-qr.tsx`, `qr-card.tsx`); `test/palette-scan.test.ts` keeps them out of every other file.

The same test also fails if a component uses a default Tailwind color class, `text-white`/`bg-white` (use `on-*` tokens), a hex/rgb/oklch literal, or the old `reservada`/`walkin` classes.
