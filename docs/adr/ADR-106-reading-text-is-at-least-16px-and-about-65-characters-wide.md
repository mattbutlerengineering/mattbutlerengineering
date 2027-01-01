---
id: ADR-106
title: Reading Text Is at Least 16px and About 65 Characters Wide
status: active
date: 2027-01-01
---

# ADR-106: Reading Text Is at Least 16px and About 65 Characters Wide

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U22).

## Context

Paragraphs on the public sites were as small as 12px and as wide as 106 characters. Both make text slower to read.

## Decision

1. A paragraph on marketing, rialto-web or a guest page is at least 16px, with lines of about 65 characters (`65ch`).
2. Staff data, labels, captions and the rows of a list or table are exempt.

## Consequences

- Text narrows while cards and images stay wide. Centered pages center the narrower text.
- `readingTextProblems()` in `@mbe/ui-quality-capture/reading-text` measures the page as it is drawn. It counts a paragraph from 90 characters.

## Alternatives

**Narrow the whole container.** It squeezes cards and screenshots.
