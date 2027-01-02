---
id: ADR-054
title: Controls in a Row Use One Size Token and Meet a Touch Floor
status: active
amended_by: ADR-108
date: 2026-12-12
---

# ADR-054: Controls in a Row Use One Size Token and Meet a Touch Floor

Part of the 2026-12-12 hospitality polish pass (#11923). Builds on [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md).

## Context

The Owner reported uneven element sizes in rows and weak responsive behavior. A four-width audit (375, 768, 1024, 1440) of every hospitality route measured 161 captures:

- Rialto defines `--rialto-button-{sm,md,lg}-height` (32/40/48) and `--rialto-input-{sm,md,lg}-height`, but no component read them. Button sized itself from padding and line height, so a default Button rendered 34px and an Input 39px against a 40px token.
- Across the app, interactive controls rendered at more than 30 distinct heights (22 to 266px). 981 sat at 32px, 681 at 34px, 342 at 38px, 328 at 44px.
- 86 captures had controls in one visual row that differed by 4px or more (a 36px button beside a 48px menu button, an input beside a calendar button, "Walk-in" 44px beside "Tonight" 34px).
- 114 captures at 1024px or narrower had controls under 44px.
- The phone breadcrumb bar carried a raised white menu button unlike the header's flat one, and the reservation card ran its time and guest name together in one line.

## Decision

1. **Mouse density is unchanged.** Rialto `Button` and `Input` set no desktop `min-block-size`. A first attempt read the 40px size tokens as a desktop floor; it grew every default Button from 34px and every Input from 39px, which pushed the availability pages past their height budgets (Hospitality E2E, #11937). The size tokens stay the target for new controls that sit in a row with them, but a literal control height in app CSS is a review finding. **Amended by [ADR-108](ADR-108-form-controls-and-buttons-share-control-height-tokens.md):** desktop controls now take `block-size` from `--rialto-control-{sm,md,lg}-height`.
2. **Touch floor.** Under `@media (pointer: coarse)`, `Button` and `Input` of every size are at least 44px tall (WCAG 2.5.8). Mouse density is unchanged.
3. **One row, one size.** Controls on one visual row use the same size token. A row mixing sizes needs a comment saying why.
4. **Text floor.** Rendered UI text is at least 12px, except keycap hints (`Kbd`). `--rialto-text-xs` is the floor; do not set a smaller size.
5. **Two menu buttons are one family.** A control that opens navigation is flat, 44px square, and uses `--rialto-text-secondary`. The phone sidebar toggle follows the site header's menu button.
6. **A card line is one thing.** A time, a name and a status do not share a wrapping line; each gets its own line or its own cell.

`packages/rialto/src/components/control-heights.test.ts` enforces rules 1 and 2 (no desktop floor, 44px on touch). The responsive audit ([ADR-055](ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md)) measures rules 3 and 4 on rendered pages.

## Consequences

- Desktop (mouse) heights do not change: Buttons and Inputs keep their current density, so desktop visual baselines do not move from this rule.
- On touch devices (`(pointer: coarse)`) all Buttons and Inputs become at least 44px. Dense toolbars on phones get taller. That is the intent.
- Rialto source changed, so a patch changeset ships with it.
- `IconButton` (28/36/44) and `Segmented` keep their own sizes for now. They are the next candidates once the audit shows their rows uneven.

## Alternatives Considered

- **Fix each uneven row in app CSS.** 86 rows, and the next row drifts again. The cause was that tokens were unread, so the fix belongs in the component.
- **A fixed `height` instead of `min-block-size`.** Clips wrapped or enlarged text (zoom, longer locales). `min-block-size` keeps the floor and lets text grow.
- **A single 44px height everywhere.** Too heavy for dense desktop staff screens.

## See Also

- [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md), [ADR-055](ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md), `packages/rialto/src/tokens/component-tokens.css`.
