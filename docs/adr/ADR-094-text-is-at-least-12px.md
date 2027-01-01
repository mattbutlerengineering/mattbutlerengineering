---
id: ADR-094
title: Text Is at Least 12px
status: active
date: 2027-01-01
---

# ADR-094: Text Is at Least 12px

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F4).

## Context

[ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md) sets a 12px floor for text and names `--rialto-text-xs` as that floor, but the token was 11.1px. Badges, command palette, navbar, timeline and tape chart went down to 10px. Staff read these screens at arm's length, in dim rooms.

## Decision

1. `--rialto-text-xs` is `0.75rem`, and it is the smallest text size.
2. A raw size below it is not allowed. Pictures are the exception: a `Kbd` key cap and the labels inside a floor plan thumbnail.

## Consequences

- `text-and-line-levels.test.ts` in rialto fails when the token or a raw `font-size` drops below 12px.
- Dense views grow slightly. Responsive budgets and visual baselines were regenerated with this change.

## Alternatives

**Lower the floor to 11px.** Cheaper, but it settles the contradiction against the reader.
