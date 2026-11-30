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
