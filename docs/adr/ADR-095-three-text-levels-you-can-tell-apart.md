---
id: ADR-095
title: Three Text Levels You Can Tell Apart
status: active
date: 2027-01-01
---

# ADR-095: Three Text Levels You Can Tell Apart

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F5).

## Context

There were three text tokens and two visible levels: secondary and tertiary differed by 1.03:1. A page could not show what matters less without also changing size or weight.

## Decision

1. `--rialto-text-secondary` is darker, 7.16:1 on the light surface. Tertiary stays near 4.5:1.
2. In every theme and surface scope, tertiary is at least 4.5:1, and secondary stands at least 1.25 times above it.

## Consequences

- `text-and-line-levels.test.ts` in rialto measures each scope, so a new surface cannot collapse the levels again.
- Helper text reads stronger on most screens.

## Alternatives

**Delete tertiary and admit two levels.** Honest, but every quiet label would then need a size or weight change instead.
