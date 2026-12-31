---
id: ADR-090
title: Stylesheets Are Linted With Stylelint
status: active
date: 2026-12-31
---

# ADR-090: Stylesheets Are Linted With Stylelint

## Context

The styling rules (Rialto tokens, logical properties, fixed breakpoints) applied to every app, but only hospitality enforced most of them, with a regex scanner over its own CSS. The other apps and rialto had drifted: the first Stylelint run found raw values in all of them. [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md) named Stylelint as the long-term tool.

## Decision

- One root `stylelint.config.js` covers `{apps,packages}/*/src/**/*.css`. The token sheets in `packages/rialto/src/tokens` are exempt because they define the values.
- It enforces color and scale tokens, easing and duration tokens in transitions, left/right logical properties and the ADR-050 `@media` widths, in every app.
- Existing debt is counted per file and rule in `stylelint-suppressions.json`. `scripts/check-stylelint.mjs` (`pnpm lint:css`, in `pnpm repo-audit`) fails on a new violation and on a count that a fix left too high. `pnpm lint:css --prune` lowers counts and never raises them. The check compares the files with the record in the same checkout, so a hand-raised count passes it: review rejects any increase to `stylelint-suppressions.json`.
- lint-staged runs Stylelint on staged source stylesheets.
- A value that must stay raw takes a `stylelint-disable-next-line` comment with a reason.

## Consequences

- A new raw value or left/right property fails at commit, before push and in CI.
- `animation` timing, the `ease` keyword and inline `style` in TSX are not checked.
- Stylelint marks its suppressions feature as experimental. The check script compares counts itself.

## Alternatives Considered

- **`@eslint/css`.** Reuses ESLint, but has no rule for disallowed values, so the token rules would be custom code.
- **Extend the hospitality scanner.** No dependency, but no editor feedback, and more regex code to maintain.
- **A token plugin such as `stylelint-declaration-strict-value`.** The built-in rules express the same checks, including rejecting `rgb()`.
