---
id: ADR-093
title: Gold Is Never Text
status: active
date: 2027-01-01
---

# ADR-093: Gold Is Never Text

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (finding F3).

## Context

`--rialto-accent` measures 3.16:1 on the light page and 2.80:1 on its own tint. That is enough for a mark, which needs 3:1, and too little for words, which need 4.5:1. `packages/rialto/CLAUDE.md` already forbade gold text, yet it came back page after page: links, tags, hover colors, level numbers.

## Decision

1. No stylesheet sets `color` to `--rialto-accent` or `--rialto-accent-hover` on words. Words use a `--rialto-text-*` token, and a link is underlined.
2. Selection is a gold edge or fill, never a gold label.
3. Icons, check marks, stars, lamps and the wordmark may be gold. Each says so in a stylelint disable comment.
4. A `color-mix` of gold with a text color is allowed where it has been measured at 4.5:1 or more.

## Consequences

- Stylelint rejects a plain gold `color` in every app and package, and a disable comment without a reason fails.
- Hover states on links look quieter.
- `Heading color="accent"` now renders in the primary text color, as `Text` already did.
- An inline `style` is not covered by the lint and is for review to catch.

## Alternatives

**A darker gold text token.** It reads close to the warning color, which already shares gold's hue.
