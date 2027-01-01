---
id: ADR-092
title: One Status Has One Tone Everywhere
status: active
date: 2027-01-01
---

# ADR-092: One Status Has One Tone Everywhere

Accepted by the Owner on 2027-01-01 from the [December 2026 UI audit](../audits/refactoring-ui-2026-12.md) (findings F1 and F2) and the [UX audit](../audits/ux-skills-2026-12.md) (U14).

## Context

Five places in `apps/hospitality` gave a reservation status its color, and they disagreed. Confirmed was green on Dashboard and Reservations but gold on the timeline, where gold also means a primary action or a selection. Cancelled was red in lists and gray on the grid. Completed was gray in lists and green on the grid.

Gold and the warning color share a hue, so Confirmed and Pending blocks looked alike on the timeline, as did "Reserved soon" and "Needs bussing" tables on the Host stand. One table state also had two names: "Seated" on the floor plan and "Occupied" in the drawer, "Needs bussing" and "Dirty".

## Decision

1. `STATUS_BADGE_VARIANT` in `apps/hospitality/src/utils/reservation-display.ts` is the only map from a reservation status to a tone. Confirmed is success, Pending is warning, No-show is error, Completed and Cancelled are neutral.
2. The timeline grid paints its blocks in the same tones.
3. Gold never marks a status. A "Reserved soon" table is plum.
4. A table state has one name, the floor plan's: Available, Seated, Needs bussing, Ready.
5. Color is never the only sign: a status also carries its word or a glyph.

## Consequences

- `src/status-tone.test.ts` fails on a second literal map from a status to a tone, on a timeline block whose edge or fill leaves the shared tone, and on a second stylesheet with selectors named after a status. A tone chosen some other way is for review to catch.
- `gen-table-status-words.test.ts` in `services/agent` holds the assistant to the floor plan's table words in every language.
- A cancelled booking no longer stands out in red. It is settled, so nobody has to act on it.
- Completed and Cancelled share a tone, so the timeline grid shows both words.

## Alternatives

- **Keep gold for Confirmed on the timeline.** It keeps the brand color on the busiest screen but still collides with Pending.
