---
id: ADR-105
title: On Public Sites the Page Title Is the Largest Heading
status: active
date: 2027-01-01
---

# ADR-105: On Public Sites the Page Title Is the Largest Heading

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U21).

## Context

On phones the page title stepped down in size to fit, and the section headings did not. Sections then looked as important as the page, or more so.

## Decision

On marketing and rialto-web the `h1` is larger than every `h2`, at every width. A page that makes its title smaller on a phone makes its section headings smaller too.

## Consequences

- Component pages on rialto-web have a larger title.
- A component shown as a demo keeps its own heading sizes, and is not a section of the page.
- `reading-text.spec.ts` in both apps checks this at 1280px and 390px.

## Alternatives

**Change `Heading`'s default sizes in rialto.** Other apps rely on them.
