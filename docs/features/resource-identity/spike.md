---
stage: implement
run: feature:resource-identity
date: 2026-11-29
---

# Spike: palette, glyphs and hide-the-text pass (automated half)

Status: the automated half ran. The 5-tester hide-the-text pass is **NOT RUN — needs 5 human testers**. The spike's exit rule is therefore **pending that pass**: no verdict on whether glyph shape carries identity, and Milestone 2 must not start until the pass is scored. The breakdown box for this item stays unchecked.

Code: throwaway branch `spike/resource-identity` (worktree `/Users/mbutler/github/mbe-wt-resource-identity-spike`, commit `1c5d669e5`), never merged. Everything below lives in `spike/resource-identity/` there.

## What was built

- `color.mjs` (sRGB, WCAG contrast, OKLab/OKLCH) with `color.test.mjs` (5 `node --test` cases, green). Note: the math tests were written alongside the module in one pass; a separate RED run was not recorded.
- `palette.mjs`: 7 families of 3, generated in OKLCH per theme. Shapes inside a family are circle, rounded square, hexagon (ux.md). Hue nudge inside a family is ±6°.
- `report.mjs`: prints the contrast and OKLab tables below and writes `colors.identity.json` (21 slots; per theme: fill, stroke, glyph, edge, plus a `more` block for `prefers-contrast: more`) and `report.txt`.
- `sheet.mjs`: verifies every glyph name exists in the installed lucide-react (1.78.0) and has no duplicate, then writes `sheet.html` (21 unlabeled chips, shuffled, four panels: light, dark, light+more, dark+more), `key.html` (answer key) and `labelled.html` (review only).

## Candidate palette (stroke colors, light / dark)

| Slot       | Resource (shape, glyph)                                     | Light   | Dark    |
| ---------- | ----------------------------------------------------------- | ------- | ------- |
| place-1    | Venue group (circle, Building2)                             | #863e00 | #d29064 |
| place-2    | Venue (square, Store)                                       | #844100 | #cf925f |
| place-3    | Floor Plan (hexagon, Map)                                   | #804400 | #cc955b |
| seating-1  | Section (circle, LayoutPanelTop)                            | #a8477a | #f89dc9 |
| seating-2  | Table (square, UtensilsCrossed)                             | #ab4671 | #fb9cc0 |
| seating-3  | Party size (hexagon, UsersRound)                            | #ad4568 | #fe9cb8 |
| hours-1    | Regular hours (circle, Clock)                               | #723b8f | #be8edb |
| hours-2    | Seasonal hours (square, Sun)                                | #77398a | #c48cd5 |
| hours-3    | Special hours (hexagon, AlarmClock)                         | #7c3783 | #ca8acf |
| rules-1    | Special date (circle, CalendarHeart)                        | #475bb2 | #95acfe |
| rules-2    | Closure (square, DoorClosed)                                | #5157b1 | #9eaafd |
| rules-3    | Booking rules (hexagon, ScrollText)                         | #5a54af | #a6a7fb |
| guest-1    | Guest (circle, User)                                        | #007db4 | #66ceff |
| guest-2    | Reservation (square, Ticket)                                | #007ab9 | #70ccff |
| guest-3    | Walk-in (hexagon, Footprints)                               | #0077bc | #79c9ff |
| queue-1    | Waitlist (circle, Hourglass)                                | #006e6b | #1bbcb6 |
| queue-2    | Deposit (square, Coins)                                     | #006d73 | #15bbbe |
| queue-3    | No-show (hexagon, Armchair)                                 | #006c7a | #15bac6 |
| offering-1 | Service (circle, ConciergeBell)                             | #00793b | #6fc78e |
| offering-2 | Availability (square, CalendarClock)                        | #007a46 | #64c897 |
| offering-3 | Booking widget (hexagon, AppWindow) | #007b50 | #59c99f |

Glyph and edge equal the stroke in the base modes. Fill is the stroke at 14% (light) or 20% (dark) over `surface-elevated`. Under `prefers-contrast: more` the stroke is darker (light, -0.12 OKLCH L) or lighter (dark, +0.09), the fill drops to the surface, and the frame stroke is 2.25 instead of 1.5 (24-unit viewBox). Full values: `colors.identity.json`. Family anchors (OKLCH hue): terracotta 60, rose 356, plum 318, indigo 277, azure 238, teal 197, sea green 160. Terracotta was moved once (55 to 60, darker, less chroma) after the first run put Venue group 0.049 from error red.

## (a) Contrast (WCAG, 3:1 non-text floor)

Each cell is the worst ratio of stroke and glyph against the chip fill, `surface`, `surface-elevated`, `surface-recessed` and a muted card fill (8% stroke over elevated). The worst background in light was always the chip fill.

| Mode                            | Min over the 21 slots | Cells under 3.0 |
| ------------------------------- | --------------------- | --------------- |
| Light                           | 3.70 (guest-1)        | 0               |
| Dark                            | 3.96 (place-1)        | 0               |
| Light, `prefers-contrast: more` | 6.21                  | 0               |
| Dark, `prefers-contrast: more`  | 6.55                  | 0               |

Per-slot table: `report.txt`. Light azure is the tightest (3.70 to 3.87); it has 0.7 of headroom, so the Guest-flow family cannot get lighter in light theme.

## (b) OKLab distance floor

Distance is Euclidean OKLab between stroke colors, per theme. Same-family pairs are exempt (shape separates them; their minimum is 0.0077, so within a family hue is effectively one color and shape does all the work).

| Check                                       | Light                         | Dark                          |
| ------------------------------------------- | ----------------------------- | ----------------------------- |
| Min different-family pair                   | 0.0681 (queue-1 / offering-3) | 0.0650 (queue-1 / offering-3) |
| Min slot vs error, warning, success, accent | 0.0660 (place-3 / warning)    | 0.0534 (place-3 / accent)     |

Measured minimum across both: **0.0534**. Chosen floor for the Milestone 2 test: **0.050** (measured minimum rounded down to 0.005). The floor is a regression guard on this palette, not a claim that 0.05 is distinguishable by people; that is what the tester pass decides. Teal (queue) against sea green (offering) is the closest cross-family boundary and should be watched in the tester pass.

## Flagged pairs

Screening threshold 0.06 (my choice, to list near-misses; not a requirement):

- Dark: Floor Plan (place-3) against accent gold, d = 0.0534. Floor Plan against warning amber, d = 0.0545.
- Light: none under 0.06 (closest Floor Plan against warning, 0.0660).
- Terracotta is the family at risk of reading as status or "selected" in both themes; the hide-the-text pass should watch Venue group, Venue and Floor Plan.

Visually confusable by eye on `labelled.png` (judgement, not measured, not a tester result): Special date (CalendarHeart) and Availability (CalendarClock) share a calendar silhouette, separated by hue (indigo vs green) and shape (circle vs square); Guest (User) and Party size (UsersRound); Regular hours (Clock) and Special hours (AlarmClock), separated only by shape. These are the pairs most likely to trip the 2-of-5 confusion rule. Pattern escalation is not sized because no pair is confirmed confused.

## (c) Glyph list (all verified to exist in lucide-react 1.78.0, no duplicates)

Building2, Store, Map, LayoutPanelTop, UtensilsCrossed, UsersRound, Clock, Sun, AlarmClock, CalendarHeart, DoorClosed, ScrollText, User, Ticket, Footprints, Hourglass, Coins, Armchair, ConciergeBell, CalendarClock, AppWindow.

Finding for the next item: none of these 21 are in `packages/rialto/src/tokens/icons.ts` today (it holds ~75 generic concepts, with `user`, `dollar` and `credit-card` only). All 21 need new `identity` entries; the registry imports named lucide icons, so each is one import. Names are by picture (Armchair, Hourglass), as architecture.md requires.

## (d) Hide-the-text pass

Test redefined 2026-11-29 by the Owner: learned recall (two minutes on the labelled chips, then name each hidden chip). A cold attempt is informational only.

Cold attempt, Owner alone, 2026-11-29 (anecdote, one person, not the 5-tester pass): the chips looked good but did not identify their resources without labels. This is the expected cold result and does not fail the run.

Owner decision 2026-11-29: skip the tester pass ("Skip the tester") and start Milestone 2. The PRD's hide-the-text criterion therefore stays unproven and Verify must report it NOT RUN, never as a pass. A quiz page (`quiz.html`, spike branch only) exists if the pass is run later.

Learned-recall pass: NOT RUN — skipped by the Owner; no tester picks, scores or confused pairs exist. No tester picks, scores or confused pairs exist; none are invented here. Per-resource pass (4 of 5) is unknown for all 21 resources, light and dark.

## (e) Card edge reuses the existing border width

NOT RUN as a render check (no Card with identity exists in the spike). Source reading of `packages/rialto/src/components/Card/Card.module.css` gives a finding for Architect and the Card item: the default `.card` has no border (it uses `box-shadow`), and only the `.flat` variant has `border: 1px solid`. A 4px inline-start edge therefore cannot "reuse the border width the element already has" on the default card; it needs a non-layout-shifting technique (an inset `box-shadow`, or a `::before`) or it will shift content by 4px. This does not change the palette.

## How to open the sheet and run the 5-tester pass

1. `cd /Users/mbutler/github/mbe-wt-resource-identity-spike/spike/resource-identity`
2. Optional regenerate: `node report.mjs` (contrast and distance, rewrites `colors.identity.json` and `report.txt`) then `node sheet.mjs`. Math tests: `node --test color.test.mjs`.
3. Open `sheet.html` in a browser (`open sheet.html`). It shows 21 numbered chips, shuffled, in four panels (light, dark, light with `prefers-contrast: more` values, dark with them) and the alphabetical list of the 21 names. Screenshot: `sheet.png`. Reference screenshot with names (not for testers): `labelled.png`.
4. Give each of 5 testers `labelled.html` for two minutes, then take it away and give them `sheet.html` only (not `key.html`). Each writes one name per chip number per panel. Score against `key.html`.
5. Pass: at least 4 of 5 name each resource correctly in light and in dark. Any pair confused by 2 or more testers gets the pattern escalation and a retest. Record results here under (d).
6. If glyph shape cannot carry identity even with patterns, stop and take it to the Owner (exit rule); do not start Milestone 2.

The `more` panels use the actual `prefers-contrast: more` values rendered unconditionally; they do not depend on the tester's OS setting.

## Limits of this half

- Palette values are candidates for contrast and distance only; tester-confirmed identity is the open question.
- Contrast is computed from hex values with the repo's surface colors copied by hand from `colors.css` (light `#f8f6f3`/`#fdfcfa`/`#edeae5`, dark `#1e1c1a`/`#2a2725`/`#141312`); it was not read from CSS.
- Sheet rendered in headless Chrome only; `sheet.png` at 1000px width. Forced-colors and a real phone width were not checked.
- The Playwright MCP browser was busy in another session, so screenshots came from headless Chrome.
