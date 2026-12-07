---
stage: verify
run: feature:resource-icons
date: 2026-11-29
---

# Verification: Resource identity (icon and color per resource)

## Summary

Verified on main at `f33c45035` (the squash of PR #10691). 7 criteria PASS, 1 PARTIAL, 2 NOT RUN, 1 FAIL (disclosed clause). The two NOT RUN items are the hide-the-text recognisability test (the Owner skipped the 5-tester pass) and a real-browser walk of the full demo. The 5-tester pass was never run, so the PRD's headline success sentence is unproven: the code does what the design says, and nobody has shown that people can tell the chips apart.

## Criteria & evidence

### Hide-the-text test (learned recall)

- Check: the spike's quiz and sheet (`quiz.html`, `sheet.html` on the throwaway branch `spike/resource-identity`). The Owner's own cold attempt on the sheet.
- Evidence: Owner, 2026-11-29: "the icons look great, they are not identifying for me alone". No tester picks or scores exist.
- Result: NOT RUN (skipped by the Owner; the cold attempt is informational and is not a pass)

### One icon and one color per resource; a test fails on a duplicate or a missing entry

- Check: `apps/hospitality/src/resource-identity/registry.test.ts` and the rialto identity tests.
- Evidence:
  ```
  hospitality: Test Files 10 passed (10)   Tests 154 passed (154)
  rialto:      Test Files  6 passed (6)    Tests 167 passed (167)
  ```
- Result: PASS

### Surfaces read identity from the one source; a test fails if a surface hard-codes it

- Check: `no-hardcoded-identity.test.ts` (RED shown with a fixture containing a literal `data-identity`; GREEN after removal), `surfaces.test.tsx`.
- Evidence: included in the 154 hospitality tests above.
- Result: PASS

### Contrast of every identity color in light, dark and `prefers-contrast: more`

- Check: `packages/rialto/src/test/identity-contrast.test.ts`: 21 slots by 4 modes, 3:1 non-text floor, OKLab distance floor 0.050.
- Evidence: included in the 167 rialto tests above.
- Result: PASS (forced-colors mode is not covered: the Card and header edge strips are not drawn there; the chips keep shape and glyph)

### Icon always accompanies color; every label stays visible

- Check: component tests; real Chromium render of the Terminology page and the 375px Reservations page, light and dark.
- Evidence: Terminology diagram labels clipped at 94px nodes in the render; fixed (122px nodes) and re-measured with no overflow (commit `afd613958`).
- Result: PARTIAL. Other surfaces (Hub rows, services editor, floor plan cards, waitlist cards) were covered by jsdom tests only, not rendered in a browser.

### Catalogs unchanged

- Check: `git diff --name-only f33c45035~1 f33c45035 | grep -c 'i18n/catalogs'`
- Evidence: `0`
- Result: PASS

### Sidebar items with no resource show a plain utility icon and no color

- Check: `nav-sections.test.ts`, `DashboardSidebar.test.tsx`, `nav-resource` tests.
- Evidence: included in the passing suites above.
- Result: PASS

### No identity styling reaches the guest booking widget, marketing site or emails

- Check: `guest-isolation.test.tsx` (mutation RED: wrapping `GuestSurface` in the scope failed 2 tests).
- Evidence: included in the passing hospitality suites.
- Result: PASS

### The demo runs as written (click Floor Plan, header and cards take its color and icon)

- Check: route resolver table test, `PageIdentityScope` composition test, Card edge render (4px, 0px layout shift, light and dark).
- Evidence: the `PageHeader` edge and chip were not rendered on a signed-in page in a browser.
- Result: NOT RUN (end-to-end walk in a browser); the parts are tested separately

### Tables get a card or name-cell chip

- Check: searched for a table list surface.
- Evidence: tables draw only on the floor-plan canvas; no list surface exists.
- Result: FAIL (clause not met; recorded in `breakdown.md` Notes, not faked)

### Repo checks on the merged result

- Check: lint, typecheck, tests, drift, CI.
- Evidence:
  ```
  pnpm turbo run lint typecheck   78 tasks successful, 0 lint errors
  hospitality pnpm test           579 files, 8144 tests passed
  rialto pnpm test                268 files, 4222 tests passed
  rialto-catalog pnpm test        19 files, 301 tests passed
  pnpm regen:check                All generated artifacts are up to date.
  CI Gate (run 46375088296)       job conclusion: success (head bfed47de5)
  ```
- Result: PASS

## Failures

- Tables name cells: no list surface; not built. Routes to a follow-up if tables ever get a list view.
- Not a failure of this run, recorded for the reader: Visual Regression (hospitality) is red on a PR that changes every page, because PRs compare against main-derived baselines. Visual Regression and Functional (rialto-web) were already red on main.
- Two scripts tests failed locally and were red-herrings: `rialto-component-count` (cause: an exported `CardIdentity` type, fixed in `b9113289e`) and `check-destructive-migrations` (not run to green locally; passed in CI).

## Addendum 2026-11-30

The FAIL above (tables) is closed: the Reservations table's table column and the reservation cards now lead the table name with the Table chip (this PR; `ReservationsPage.test.tsx` and `surfaces.test.tsx` were RED first, then GREEN; hospitality suite 579 files, 8149 tests passed). No real-browser render of those two surfaces was made, so the "icon always accompanies color" criterion stays PARTIAL. The two NOT RUN items (hide-the-text pass, #10697; full demo walk in a browser) are unchanged. Recount: 8 PASS, 1 PARTIAL, 2 NOT RUN, 0 FAIL.

## Addendum 2026-11-30 (gaps run: real-browser walk)

Walk: Chromium via Playwright against the hospitality dev server with the demo session and `mockApi` (no credentials, fake API origin), at 1280px and 375px, light and dark, plus `forcedColors: active` and `contrast: more` (1280px, light). Screenshots were kept outside the repo. Measured per page: horizontal overflow in `main` (0 on every page and size), clipped leaf text (only visually hidden helper text matched), the header edge and chip computed paint.

- **The demo runs as written: PASS.** As a Manager, Availability panel then Floor plan (`Main Floor`): the header shows the Floor Plan hexagon chip and a 4px edge in the Floor Plan hue (light `rgb(128, 68, 0)`, dark `rgb(204, 149, 91)`). Defect found and fixed: the Floor Plans page cards carried the chip but no edge (a plain `article`, not a rialto Card); they now draw the same 4px strip (`92a6c348d`). Re-walked: the card edge shows, light and dark, 1280px and 375px.
- **Surfaces: PASS** for Hub rows (chips and Availability edge; each rule row keeps its own chip), the services editor (Regular hours page with a service: Service chip and edge), waitlist entry cards and the add form (Waitlist teal edge, chip beside each guest name), the Reservations table-name chip (Table chip, rounded square, rose, in the Table column) and the reservation cards at 375px.
- **Observation, not fixed (needs a call, filed in the handoff):** every Reservations row shows the Reservation chip beside the guest name. `ux.md` says a single-resource list shows its own chip once in the header and a different resource's chip (the Guest chip) on rows; the Table chip follows that rule, the guest-name chip does not. Also the services editor service cards and Hub rows draw a chip but no card edge (plain elements; only the floor plan card was in the demo).
- **Light and dark: PASS.** Chip stroke and edge swap per theme on every walked page.
- **375px: PASS.** No horizontal scroll on any walked page; the header chip measures 28px (32px at 1280px); labels wrap and are not clipped; the drawer shows the 20px chips with the Availability panel.
- **28px phone chip: PASS** (`f9f34318e`). Reading of `ux.md`: the 28px size is the page header chip on a phone (sizes line: "32 page header (28 on a phone)", scenario 7); sidebar and drawer chips stay 20px.
- **Forced colors: PASS for the edges** (`204471677`, `3ecce54b7`, `92a6c348d`). Under `forced-colors: active` the header, Card and floor plan card edges render in `CanvasText` (computed `rgb(0, 0, 0)`, 4px; screenshots show them) and chips keep frame shape and glyph. The mask keeps a card with no identity edge-free in rialto `Card`. Not covered by a screenshot: the `glass` variant (covered by a CSS test only).
- **`identity` on `glass` cards: PASS by test only.** The variant now anchors and draws the same 4px edge, no layout shift (rialto `Card.test.tsx`). Not rendered in a browser (no glass card on a walked page).
- **`prefers-contrast: more`: PASS (spot check).** Chip strokes and edges take the darker `more` values (for example Availability `rgb(0, 87, 38)`, Floor Plan `rgb(92, 34, 0)`); not compared pixel by pixel.
- **Waitlist test uses the real Card: closed** (`b25c9bf2c`); RED shown by stripping `identity` at the test's Card wrapper.
- **Not re-checked:** longer translated labels in the Terminology diagram (width is estimated at 6.6 units per character); the Terminology page was only checked for horizontal overflow (none) at both sizes.
- **Hide-the-text criterion: NOT RUN** (needs human testers, #10697).
- Criteria changes: "The demo runs as written" NOT RUN to PASS; "Icon always accompanies color; every label stays visible" PARTIAL to PASS for the walked surfaces; forced-colors note under "Contrast" now covered for the edges.

## Addendum 2026-11-30 (final gaps run)

Browser checks used Chromium via Playwright against the hospitality dev server (demo session, `mockApi`, fake API origin) and, for the glass card, a throwaway harness page that rendered rialto `Card` variants. Both were deleted; screenshots were kept outside the repo. Only the items below were re-checked; no other criterion changed.

- **`identity` on `glass` cards: PASS in a browser** (was "PASS by test only"). A `variant="glass"` Card with `identity` showed the 4px edge in light (`rgb(0, 125, 180)`) and dark (`rgb(102, 206, 255)`); a glass card with no identity and with `identity="none"` drew none. The cards with and without identity measured the same size (312 by 68) and the same text offset (25px, 25px): no layout shift. Under `forcedColors: active` the edge painted `CanvasText` (4px, `rgb(0, 0, 0)`) through the mask, and the no-identity and `none` cards stayed edge-free. Screenshots read: the edge sits flush on the card's start edge, border intact.
- **Translated Terminology labels: one defect found and fixed.** `/terminology` in es-MX, fr-CA and en-US, 1280px and 375px, light and dark (12 renders), measured each of the 21 diagram nodes (label against its box and its chip), plus horizontal overflow in `main` and the term sections. es-MX and en-US: no clipping or overlap. fr-CA: "Groupe d'établissements" wrapped as "Groupe" / "d'établissements" and ran 5px past the node's end and 2px over the chip. Fixed test-first in `diagram-geometry.ts` (a label may also wrap after an apostrophe; nodes widened from 122 to 130 units and cells from 138 to 146 so a 14-character line fits). Re-walked: all 21 nodes in all three locales fit (smallest end slack 3.8px in fr-CA, smallest gap to the chip 7.1px); no horizontal overflow in `main`; at 375px the diagram scrolls sideways inside its own focusable region as designed. The length test now covers all three catalogs, not only en-US. Other locales (en-GB) were not walked.
- **Forced-colors mask fallback: kept as is, invariant pinned.** `var(--rialto-identity-edge, transparent)` in the two masks fails `no-decorative-gradient.test.ts` (the test counts any `var(` that is not a bare rialto token inside a gradient as a raw colour), so the fallback was reverted. Experiment in Chromium forced colors: with a `[data-identity="none"]` wrapper inserted between the page scope and the header, the mask's `var()` is invalid, the mask computes to `none`, and the 4px `CanvasText` strip draws solid. That layout does not occur in the app (the page scope sets the resource and its slot together, and `.edge` is applied only when the resource is set), so the current code stands; a test now pins that the `.edge` class is applied only when a resource is set. If a nested `none` scope inside a resource page is ever added, the mask needs a fallback and the lint rule an exception.
- **Reservation name cell: changed to the Guest chip** (`ux.md`: "rows of a different resource inside it (the guest in a reservation row) show that resource's chip"). The row and card keep the Reservation scope and edge. `ReservationsPage.test.tsx` and a new `surfaces.test.tsx` case were RED first. Not rendered in a browser.
- **404 under `/availability/...`: neutral.** The resolver now returns no resource for a path under Availability that is not one of its routes (table-driven test, RED first). Not rendered in a browser.
- **Glass docs:** `packages/rialto/docs/data-display.md` now says opaque, border and shine.
- Still open: hide-the-text criterion NOT RUN (needs human testers, #10697); chip tooltip (#10684); card edges on plain elements (#10701 call 2, needs the Owner).
- Repo checks on this branch: hospitality 579 files, 8163 tests; rialto 268 files, 4224 tests; rialto-catalog 19 files, 301 tests; typecheck clean in all three; `pnpm regen:check` and `pnpm check:knip` clean.

## Addendum 2026-11-30 (browser walk of the merged result, 402451cd9)

Chromium via Playwright, demo session plus `mockApi`, light and dark, 1280px and 375px; screenshots and measurements were kept outside the repo.

- 404 under `/availability/`: PASS. Neutral header (no chip, no edge, `data-identity=none`); `/availability/closures` keeps its Closure chip and `rules-2` edge. Observation, not changed: the Availability sidebar panel on a 404 lists no sub-items.
- Reservations rows and phone cards: PASS. The Guest chip leads the name in each desktop row; each phone card keeps the Guest chip, the Table chip and the Reservation scope; no clipping; no `main` overflow at 375px. On the phone card the Guest chip leads the whole title line (before the time), not directly the name; kept as designed.
- Terminology in en-GB, fr-CA and en-US: PASS. 21 nodes, none outside its box or over its chip; smallest margin 9.1px (en-US, en-GB), 3.8px (fr-CA).
- DEFECT FOUND AND FIXED: at 1280px the Reservations table scrolled 26px sideways (the two chips widened nowrap cells) and cut off the Actions header. Fix: table cell padding `space-lg` to `space-md`, long emails and notes wrap instead of widening the table. Measured `.tableWrapper` overflow before/after: 1280 demo data 26 to 0; 1280 long email and notes 409 to 0; 1100 demo data 206 to 6; 1100 long data 589 to 6. The 6px at 1100 remains (the nowrap Time column sets a 768px minimum). The phone cards were not re-measured; their component is untouched.
- Unchanged: the hide-the-text pass is still NOT RUN (#10697); chip tooltips (#10684) and card edges on plain elements (#10701 call 2) are Owner calls.

## Addendum 2026-12-06 (#10698: remaining surfaces, light and dark, 1280px and 375px)

Walk: Chromium through the repo's Playwright test runner (not the Playwright MCP, whose page cannot load the e2e route mocks) against `pnpm demo:serve` on `:3002`, using the launch-demo stand-in Manager session and `mockApi` plus the demo venue (no credentials, fake API origin). Routes: `/availability`, `/availability/hours`, `/terminology`, `/reservations`, `/floor-plans`, `/waitlist`, `/guests`. Light and dark, 1280x800 and 375x800; `prefers-contrast: more` at 1280px in both themes. Screenshots: [`verification-shots/`](./verification-shots/) (`<route>-<theme>-<desktop|phone>[-contrast].png`, `sidebar-drawer-dark-phone.png`). The throwaway specs were deleted. Out of scope and not run: Safari, 1x display.

I read these screenshots by eye and with a DOM probe (`[data-identity]` count per page, leaf text clipped by `overflow`, page-level horizontal scroll).

- **Sidebar and rail (the Availability sidebar panel is the rail): seen, OK.** Desktop light and dark: Reservations, Waitlist, Availability, Guests, Booking Widget carry stickers; Dashboard, Tonight's Service, Timeline, The night in numbers and Menus keep plain utility icons with no colour. In the Availability panel: Overview, Regular hours (with Lunch and Dinner cloches nested), Seasonal hours, Special dates, Closures and pauses, Booking rules, Main Floor, Calendar and History all show a sticker; the selected row is tinted and the stickers keep their colours. At 375px the phone drawer (opened with the second menu button) shows the same panel at 20px in dark. The drawer in light was not captured.
- **Page header: seen, OK.** 4px edge plus sticker on Availability, Regular hours, Reservations, Floor Plan and Waitlist, light and dark, both widths; no edge on Terminology (no resource), consistent with the design. Header chip is visibly smaller at 375px.
- **Hub rows (Availability overview): seen, OK.** Five numbered rule rows, each with its own sticker beside the heading, light, dark, 1280px and 375px; no clipped text, no page horizontal scroll.
- **List rows: seen, OK.** Reservations (Guest and Table stickers on rows and phone cards), Floor Plans card (strip and sticker), Waitlist (teal edge), Guests; no overflow at 375px. The probe's "clipped" hits were only visually hidden helper text (for example "4 reservations shown").
- **Terminology: seen in the viewport only.** Term sections lead each term with its sticker, light and dark, 1280px and 375px. The diagram nodes I saw (Walk-in, Guest, Waitlist, Party size, Booking widget, Table, Reservation, Section, Floor Plan, Service, Venue group, Venue, Seasonal hours, Regular hours, Closure) show sticker plus full label, no clipping, in light and dark. The diagram sits in its own horizontal scroller (584px of content in a 464px box at 1280px, 343px at 375px), so some nodes are cut at the scroller's edge until scrolled, as designed. I did not scroll the diagram through to every node, and no usable full-diagram screenshot was kept.
- **Services editor: DEFECT, filed #11139.** On Regular hours, the Lunch and Dinner service cards have no Service sticker or edge (DOM: no `service` identity inside `main`). `ServicesEditor.tsx` (which draws the sticker) is only used by `AvailabilityDayEditor`; I did not reach a rendered `AvailabilityDayEditor` in the demo (`/availability/seasonal/new` showed no service rows), so that path stays unwalked. This contradicts the 2026-11-30 note that the Regular hours page showed the Service chip.
- **`prefers-contrast: more` (1280px, light and dark): seen, no defect.** Stickers draw the same colours as in normal mode; text and borders get heavier (for example the dark Availability page: bolder borders and links). I did not measure the identity edge and tint pixel by pixel, so I make no claim on the exact values (the earlier spot check gave them).
- **Observation, not a defect:** at 24px in the sidebar, Reservations, Waitlist and Availability share one booking-grid sticker and differ only by a small corner badge; Overview, Calendar and History use the Availability sticker by design. Whether people can tell them apart is the hide-the-text test (#10697, NOT RUN).
- **Result for #10698:** the walk is recorded. 1 defect (#11139); the rest of the listed surfaces rendered as designed, with the Terminology diagram and the services editor's `AvailabilityDayEditor` path only partly covered, as stated above.
