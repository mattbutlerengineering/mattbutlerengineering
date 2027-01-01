---
id: ADR-098
title: A Component Token Exists Only If It Is Read
status: active
date: 2027-01-01
---

# ADR-098: A Component Token Exists Only If It Is Read

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F13).

## Context

`component-tokens.css` declared 140 component tokens, and 115 of them were read by nothing. `packages/rialto/docs/ai-usage.md` told people to theme a button through `--rialto-button-primary-bg`, which had no effect. Tests asserted values of tokens that never reached a screen.

## Decision

1. A component token is declared only when shipped CSS or a component reads it.
2. A component that needs no override reads semantic tokens directly and has no component token.
3. Add the token in the same change as the rule that reads it.

## Consequences

- `scripts/__tests__/component-tokens-unread.test.mjs` fails on a token nothing reads.
- The unread `--rialto-*` names are gone. Rialto is workspace-only, so the repo's own apps were the only possible readers.
- `--rialto-link-color` is gone too: it painted link text gold, which [ADR-093](ADR-093-gold-is-never-text.md) rules out.

## Alternatives

**Wire every component to its tokens.** Much more work, for theming nobody has asked for.
