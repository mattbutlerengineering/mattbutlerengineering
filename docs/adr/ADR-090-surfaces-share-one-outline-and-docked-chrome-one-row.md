---
id: ADR-090
title: Surfaces Share One Outline and Docked Chrome One Row
status: active
date: 2026-12-31
---

# ADR-090: Surfaces Share One Outline and Docked Chrome One Row

The Owner reported on 2026-12-31 that `/availability` looked off because its borders did not agree. Extends [ADR-086](ADR-086-dashboard-pages-share-one-rhythm-and-three-widths.md), whose audit covered spacing and copy but not surfaces.

## Context

`apps/hospitality` drew a resting panel three ways: rialto `Card` (outline and shadow), hand-written panels with a shadow and no outline (the Availability hub, menus, the public menu), and hand-written outlines with no shadow (weekly schedules). The divider under the venue switcher sat below the one under the breadcrumb bar, and the search and chat toggles in the chrome drew as raised, rounded cards.

## Decision

1. A panel is rialto `Card`. Where it cannot be (a list, a strip), it composes `panel` from `src/styles/panel.module.css`: `--rialto-border` outline, `--rialto-radius-soft`, `--rialto-surface-elevated`, `--rialto-shadow-sm`.
2. A surface that casts a resting shadow (`sm`, `md`, `lg`, `elevated`) also has an outline, overlays included.
3. A tile or row inside a grid or list composes `row`: outline, `--rialto-radius-default`, no resting shadow.
4. The venue switcher and the breadcrumb bar take `--hospitality-chrome-row` as their height, so their dividers are one line. It is 3rem, and 3.5rem on a coarse pointer: a taller bar pushes page content past the fold budget.
5. Controls docked in the chrome (search, chat and sidebar toggles) cast no shadow, at rest, hover or press. Focus still draws its ring.

## Consequences

- `src/style-scales.test.ts` (`borderless-panel`) fails on a new rule that casts an `sm`, `md`, `lg` or `elevated` shadow with no outline (cases in `src/borderless-panel.test.ts`; nested rules and literal shadows are not read); `src/chrome-row.test.ts` pins rules 4 and 5.
- Rules 1 and 3 (which radius, and `Card` before hand-written CSS) are checked in review only.
- The UI-quality tell `agent-built/gray-card-border` does not apply to this outline, which is the design system's own.
- The identity edge ([ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md)) is unchanged: it marks a resource, it is not an outline.

## Alternatives

- **No outlines, shadow only**, as the `gray-card-border` tell prefers. It means restyling rialto `Card`, which every app uses, and the light shadow alone barely separates a panel from the page.
