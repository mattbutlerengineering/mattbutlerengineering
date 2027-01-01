# Refactoring UI audit, December 2026

Components and UX patterns, judged against the `refactoring-ui` skill from `wondelai/skills`. The Owner accepted all seven draft ADRs on 2027-01-01 (#15532). Each takes effect when it lands in `docs/adr/` with its change.

## Verdict: 6/10

The system underneath is strong: spacing tokens, one radius family, page anatomy rules and lint. The problems are in **meaning** (color and hierarchy), which no lint checks.

| Skill diagnostic               | Result   | Why                                                  |
| ------------------------------ | -------- | ---------------------------------------------------- |
| Hierarchy reads when squinting | **Fail** | Dashboard has six equal tiles and five equal buttons |
| Works in grayscale             | Pass     | Statuses carry words or icons                        |
| Enough white space             | Pass     | Some wrapped rows leave orphans                      |
| Labels quieter than values     | Pass     | Though often too small                               |
| Spacing on a scale             | Pass     | Tokens and Stylelint. Rialto debt is #15498          |
| Text width constrained         | Pass     | ADR-086 widths                                       |
| Contrast sufficient            | **Fail** | Gold text, 11px text                                 |
| Shadows match elevation        | **Fail** | Static cards lift on hover                           |

Scope: source and tokens, computed contrast, and CI screenshots from `main` (`c80497257`) at 1280 and 375, light theme.

## Findings

### High: a venue or guest sees it

**F1. One status, several colors.**

| Surface                                                                                   | Confirmed | Pending  | Cancelled |
| ----------------------------------------------------------------------------------------- | --------- | -------- | --------- |
| Dashboard, Reservations (`utils/reservation-display.ts`, `dashboard/ReservationList.tsx`) | green     | warning  | red       |
| Timeline on a phone (`TimelineMobileView.tsx` `statusVariant`)                            | **gold**  | **gray** | red       |
| Timeline grid (`ReservationBlock.module.css`)                                             | **gold**  | warning  | **gray**  |

- Completed is gray in lists and green on the phone timeline and grid.
- There are at least three copies of the map.
- Gold also means primary action and selection.

**F2. Gold and warning are the same hue** (42° and 41°). "Reserved soon" and "Needs bussing" on the Host stand differ mainly by lightness. Pending and Confirmed blocks on the timeline look alike.

**F3. Gold is used as text**, which `packages/rialto/CLAUDE.md` forbids. It measures 3.16:1 on the page and 2.80:1 on its own tint.

- `TimeSlotPicker.module.css` `.selectedSummaryText`, `.selectedSummaryNote` (guest booking).
- `TableChoiceStep.module.css` `.upgradeBadge`.
- `DatePartySelector.module.css` `.partySizeNoteLink`.
- `VenueSwitcher.module.css` `.optionSelected`.
- Hover colors on several guest links.

This has recurred: #14211 fixed gold link text on marketing `/metrics` (#14215), one page at a time.

**F4. The text floor contradicts the token.** ADR-054 sets 12px and names `--rialto-text-xs` as the floor. That token is 11.1px.

- It appears 77 times in hospitality CSS and 123 times in rialto CSS.
- The responsive budget carries `smallText: 136`.
- Badge `sm`, `CommandPalette`, `Navbar`, `TapeChart` and `Timeline` go down to 10px.

**F5. Only two text levels exist.** Secondary `#6b6660` and tertiary `#6c6868` differ by 1.03:1. The skill asks for three.

**F6. One border does every job.** `--rialto-border` is 3.06:1 and draws card outlines, table rules, timeline gridlines and control edges. Screens read as boxes inside boxes.

**F7. Every elevated card lifts 3px and glows on hover** (`Card.module.css`). Settings cards are not clickable, so the lift promises an action that does not exist.

### Medium: existing rules not followed (issues, no new ADR)

- **F8. Stat tiles.** Dashboard `StatRow` centers value over label on a gray fill. Reservations, Guests and Timeline put the label first, left-aligned. ADR-086 rule 6 requires `KpiStat`.
- **F9. Primary action placement.** Timeline "Walk-in" is a primary in the toolbar. Host stand "Walk-in" is secondary in the header. Dashboard shows five equal small buttons. See ADR-046.
- **F10. Layout.**
  - Guests: the search box floats centered and unaligned.
  - Guests and Dashboard: tiles wrap 3+1 and 4+2.
  - Timeline at 1280: "Tonight" wraps alone under the date.
- **F11. Guest booking at 375.** Two titles and two subtitles stack before the form. (An earlier version also listed the pinned "Find Available Times" button. It is deliberate, #15400, and #15505 closed it as not planned.)
- **F12. Two tab looks.** Guests uses an underlined band. Settings uses a row of boxed buttons.

### Low: hygiene

- **F13.** 114 of 140 tokens in `component-tokens.css` are read by no source file. `packages/rialto/docs/ai-usage.md` presents them as theming hooks, so overriding one does nothing. The unused success, warning and error badge pairs would measure 2.9:1 if wired up.
- **F14.** `TableStatusBadge.module.css` is imported by nothing. Delete it.

### What works

- Primary, secondary and ghost buttons are clearly ranked.
- Host stand tables use color, icon and word together.
- Form and reading widths are constrained.
- Empty, loading and error states have one pattern each (ADR-057).

## Proposed ADRs

Numbers start at 092 and are provisional. The structural check rejects `status: proposed`, so drafts stay in the audit file until you accept them.

### ADR-092: One status has one tone everywhere (F1, F2)

- **Decision:** one shared map in `apps/hospitality`, read by every surface. Confirmed is success. Pending is warning. Completed and Cancelled are neutral. No-show is error. Gold never marks a status. "Reserved soon" moves to plum.
- **Consequences:** Cancelled stops being red in lists. Confirmed stops being gold on the timeline. Baselines change.
- **Alternative:** keep gold for Confirmed on the timeline. It keeps the brand color but still collides with Pending.

### ADR-093: Gold is never text (F3)

- **Decision:** no `color: var(--rialto-accent*)` on text. Links use text-primary with an underline. Selection uses a gold edge or fill. Stylelint enforces it, with a disable comment for icons.
- **Consequences:** guest hover states look quieter.
- **Alternative:** add a darker gold text token. It reads close to the warning color, which F2 already flags.

### ADR-094: Text is at least 12px (F4)

- **Decision:** `--rialto-text-xs` becomes `0.75rem`. Raw sizes below it go, except `Kbd`.
- **Consequences:** the `smallText` budget should fall sharply. Dense views grow, and height budgets and baselines need checking.
- **Alternative:** lower ADR-054's floor to 11px. Cheaper, but staff read these screens at arm's length.

### ADR-095: Three text levels you can tell apart (F5)

- **Decision:** darken secondary to about `#57524d` (7.16:1). Tertiary stays at the 4.5:1 end. Repeat for each surface scope.
- **Consequences:** most baselines change.
- **Alternative:** delete tertiary and admit two levels, separating the third by size or weight.

### ADR-096: Decorative lines are lighter than control edges (F6, amends ADR-091)

- **Decision:** add `--rialto-border-subtle` for card outlines, dividers and gridlines. Keep `--rialto-border` at 3:1 or more for inputs and buttons. `prefers-contrast: more` maps subtle back to the strong value.
- **Consequences:** calmer screens. The outline rule in ADR-091 stays.
- **Alternative:** remove outlines and use shadow only. ADR-091 already rejected it.

### ADR-097: Only clickable cards move (F7)

- **Decision:** `Card` lifts and glows only when it is interactive (new `interactive` prop, or `tilt`).
- **Consequences:** clickable cards must opt in. Each current use needs a check.
- **Alternative:** keep the hover as brand atmosphere (ADR-033), with a glow and no lift.

### ADR-098: A component token exists only if a component reads it (F13)

- **Decision:** delete unread tokens, fix `ai-usage.md`, and add a test that fails on an unread token.
- **Consequences:** `--rialto-*` names are removed. In-repo consumers are the only consumers.
- **Alternative:** wire every component to its tokens. Much more work with no requested theming need.

## Suggested order

1. F3 and F14: small fixes.
2. ADR-092, then F9 and F8: what staff see every shift.
3. ADR-094, 095, 096 together, so baselines regenerate once.
4. ADR-097, 098.

## Not checked

- Dark theme, open dialogs and drawers, and hover or focus states on screen.
- `apps/gen`, the `rialto-web` showcase pages, and marketing beyond the home page.
- Open PRs #15525, #15527 and #15528 change hospitality pages, so recheck F8-F12 after they merge.
