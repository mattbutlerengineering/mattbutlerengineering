---
id: ADR-104
title: Links in Running Text Are Underlined
status: active
date: 2027-01-01
---

# ADR-104: Links in Running Text Are Underlined

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U8).

## Context

The shared reset removed the underline from every link, and most pages did not put it back. A link inside a paragraph looked like the words around it.

## Decision

1. A link inside a sentence is underlined at rest. Rialto's `reset.css` sets this once, for links in a paragraph.
2. Nav lists, buttons and row actions are not running text and are exempt. One that has to sit in a paragraph sets `text-decoration` in its own class.

## Consequences

- Pages no longer need a link class of their own just to show that a link is a link.
- `reading-text.spec.ts` in marketing and rialto-web fails on a link in a sentence without an underline.

## Alternatives

**Color alone.** It failed contrast before (#14211), and gold is not allowed as text.
