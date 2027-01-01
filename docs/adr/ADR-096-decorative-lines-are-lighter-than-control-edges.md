---
id: ADR-096
title: Decorative Lines Are Lighter Than Control Edges
status: active
date: 2027-01-01
---

# ADR-096: Decorative Lines Are Lighter Than Control Edges

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F6).

## Context

`--rialto-border` is 3.06:1, which the edge of a control needs so people can find it. The same token also drew card outlines, table rules, gridlines and dividers, so a screen read as boxes inside boxes and the inputs did not stand out.

## Decision

1. `--rialto-border-subtle` draws card and panel outlines, dividers and gridlines.
2. `--rialto-border` draws the edges of controls: inputs, buttons, selects, toggles, choice cards.
3. Subtle is never the only edge of something a person can operate.
4. Under `prefers-contrast: more`, subtle takes the strong value.

This amends [ADR-091](ADR-091-surfaces-share-one-outline-and-docked-chrome-one-row.md): its outline stays and becomes the subtle one.

## Consequences

- Stylelint rejects `--rialto-border` on a one-sided line, which is always a divider. A full outline can be either: `subtle-border-operable.test.mjs` fails when a class outlined with subtle also takes a hover, focus or pointer style.
- `text-and-line-levels.test.ts` in rialto keeps subtle visible and keeps it lighter than the control edge in every scope.

## Alternatives

**Drop outlines and separate by shadow only.** ADR-091 already rejected it: a shadow vanishes in dark mode and forced colors.
