---
id: ADR-097
title: Only Clickable Cards Move
status: active
date: 2027-01-01
---

# ADR-097: Only Clickable Cards Move

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F7).

## Context

Every elevated rialto `Card` lifted 3px and glowed on hover. Most cards are not clickable, so the movement promised an action that did not exist.

## Decision

`Card` lifts and glows only when it is `interactive` or has `tilt`. `interactive` means the card is clickable as a whole.

## Consequences

- A clickable card opts in. At the time of this decision that was one: the section cards on the rialto site's overview page.
- A test in `Card.test.tsx` fails when any other class of the card gets a hover rule.

## Alternatives

**Keep the hover as brand atmosphere, as a glow with no lift.** It still answers the pointer as if something could be clicked.
