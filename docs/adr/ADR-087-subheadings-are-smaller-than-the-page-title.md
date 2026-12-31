---
id: ADR-087
title: Subheadings Are Smaller Than the Page Title
status: active
date: 2026-12-30
---

# ADR-087: Subheadings Are Smaller Than the Page Title

## Context

`PageHeader` draws the title as `Text variant="display"`, which is `text-xl`. A `Heading level={2}` with no `size` renders at `text-3xl`, and `size={4}` equals the title. So on Terminology the section headings are far larger than the page's own title, and on Group and Walk a request they match it.

## Decision

| Role                        | Element                          |
| --------------------------- | -------------------------------- |
| Page title (one per page)   | `PageHeader`                     |
| Page section                | `<Heading level={2} size={5}>`   |
| Subsection                  | `<Heading level={3} size={6}>`   |
| Label above a card or group | `<Text as="h2" variant="label">` |

1. A `Heading` below level 1 always sets a `size` of 5 or 6.
2. `Text variant="display"` is never an `h2` or lower.
3. Levels follow the outline: no `h3` without an `h2` above it.
4. Guest pages are exempt. A confirmation or a thank-you may be larger than its page title.

`src/pages/page-anatomy.test.ts` checks rules 1 and 2 (`oversized-subheading`).

## Consequences

- Today's offenders are allowlisted and only shrink.
- Rule 3 relies on review and the accessibility lint.

## Alternatives Considered

- **Make the page title larger.** It moves every page below the fold budget, and `size={1}` to `{3}` would still be open to misuse.
- **Change `Heading`'s default size in rialto.** Other apps rely on it.
