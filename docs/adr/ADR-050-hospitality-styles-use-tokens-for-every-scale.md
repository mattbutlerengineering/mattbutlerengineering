---
id: ADR-050
title: Hospitality Styles Use Tokens for Every Scale
status: active
date: 2026-12-01
---

# ADR-050: Hospitality Styles Use Tokens for Every Scale

Part of the 2026-12-01 hospitality design-consistency audit (see [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md)).

## Context

`apps/hospitality/CLAUDE.md` already requires `var(--rialto-*)` colors, and about 97% of spacing declarations comply. The other scales drifted because nothing checks them (there is no stylelint config, and the antipattern ratchet has no CSS):

- 34 of 36 `z-index` values are raw numbers, from 1 to 10000, though rialto defines seven tiers. Modals sit at 50, 100 or 10000.
- 73 `@media` rules use 14 distinct widths. The phone edge is written 767px, 768px and 48rem; the small-phone edge 639px, 640px and 40rem.
- `font-weight: 600` appears seven times and rialto has no 600. `letter-spacing: 0.05em` repeats where `--rialto-tracking-wide` exists. Monospace and `9999px` radii are hard-coded.
- About 50 transitions and animations use raw durations.
- `SystemHealthBadge` reads `--rialto-color-green-500`, which does not exist, so it always paints its hex fallback.

## Decision

In `apps/hospitality/src/**/*.css`:

1. **Tokens only** for spacing, font-size, font-weight, letter-spacing, font-family, border-radius, z-index, transition timing, and every color. `0`, `auto`, `inherit`, `50%` radius and `100%` radius are allowed. A fallback inside `var()` must not be a raw color.
2. **z-index** uses the rialto tiers (`--rialto-z-local`, `-sticky`, `-popover`, `-dropdown`, `-toast`, `-modal`, `-overlay`). Stacking inside one component uses `isolation: isolate` with `calc(var(--rialto-z-local) + n)`. The one exception is a list portaled to `<body>` that must clear rialto's `Dialog` (10000) or `Drawer` (9998/9999): those are literals in rialto, above every tier, so `GuestLookup`'s list keeps `z-index: 10000` and a test pins it.
3. **Breakpoints.** CSS cannot read a token in `@media`, so the set is fixed, in px:

   | Edge        | max-width | min-width |
   | ----------- | --------- | --------- |
   | small phone | 639       | 640       |
   | phone       | 767       | 768       |
   | tablet      | 1024      | 1025      |

   `src/breakpoints.ts` holds the same numbers for TypeScript, and `useViewport` reads them.

4. **Weights** are the rialto weight tokens. The old `600` becomes `--rialto-weight-medium`.
5. **Visually hidden** content in new code uses rialto `VisuallyHidden`. The 19 existing copies of the clip-rect class stay until their file is next touched; the scanner allows their `margin: -1px`.
6. **Inline `style`** is for runtime values only (a computed width, a position). Static layout goes in a CSS module.

Stylelint enforces rules 1 to 3, repo-wide since [ADR-090](ADR-090-stylesheets-are-linted-with-stylelint.md), which replaced this app's `style-scales.test.ts` scanner. `stylelint-suppressions.json` counts the remaining debt.

## Consequences

- A new raw value fails the test at commit time instead of waiting for the daily `mbe-ui-quality` routine.
- Snapping outlier breakpoints (720, 860, 480, 1200 and the rem forms) can move a layout edge by a few pixels. Each is checked at 375, 768 and 1024 wide.
- The scanner is regex-based: it reads declarations, not computed styles, and it does not see inline `style` in TSX (rule 6 stays a review rule).
- Keyframe `animation` timing is not covered. Rialto has no duration tokens past 0.6s, and the looping pulses and entrance sequences (confirmation checkmark, onboarding launch, offline banner) are bespoke motion under ADR-033.
- A value off the scale is written from the 4px unit, `calc(var(--rialto-space-2xs) * 1.5)` for 6px, so it keeps its exact size and the scanner sees a token. `1px` hairlines are allowed.
- Spacing has no step between `2xs` (4px) and `xs` (8px). Values of 6px move to the nearest token rather than adding one.

## Alternatives Considered

- **Stylelint.** The right long-term tool, but a new dependency and config for a ratchet that a file scan covers today. Revisit if rules outgrow the scanner.
- **A breakpoint token via `@custom-media`.** Needs a PostCSS plugin and a rialto change; the fixed list gets the same consistency now.
- **Do nothing and keep a written rule.** That is the current state, and it drifted.

## See Also

- [ADR-001](ADR-001-rialto-over-tailwind.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md)
