---
id: ADR-044
title: Every User-Facing Refusal Offers a Path to Fix It
status: active
date: 2026-11-29
---

# ADR-044: Every User-Facing Refusal Offers a Path to Fix It

The Owner confirmed this in session on 2026-11-29 (run `floor-plan-chat`, tracker #10620). The number 044 is provisional: it was the next free number against `origin/main` at writing, and the final number is taken at merge per the ADR protocol.

## Context

The floor plan by chat and by photo run (`docs/features/floor-plan-chat/`) can propose changes the server must refuse: removing or moving a table with upcoming reservations, or cutting its seats below an upcoming party size. The Owner decided that any blocked row refuses the whole proposal, so Apply is disabled and nothing saves. A disabled button with no explanation would leave the manager stuck.

The existing UI shows refusals that stop at a status. In `apps/hospitality/src/i18n/catalogs/en-US.json`, `reservations.tableUnavailable` reads "Table unavailable" and `kpi.unavailable` reads "{{label}}, unavailable"; neither says what the user can do next. This ADR does not claim that is the full list; no audit of every refusal was done.

## Decision

Anywhere the UI tells a user no (blocked, disabled, rejected, over a limit, a validation failure), it also says what the user can do next, with a control or link where one exists.

1. A disabled control says why, in text next to it, not only in a tooltip.
2. The message names the concrete next step (move or cancel these bookings; keep seats at or above the party size; pick a smaller image; try again tomorrow).
3. Where a control or link can do the step (Open reservation, Retry, Discard), it sits beside the message.
4. Where the user truly cannot fix it (an outage, a limit only an admin can change), the message says who can and what to do meanwhile.

## Consequences

- The blocked rows in the floor plan Proposal panel carry fix guidance, and the chat reply for a blocked change repeats it (`docs/features/floor-plan-chat/ux.md`).
- New refusal copy is reviewed for a next step; existing refusals without one are fixed as they are touched, not in one sweep.
- Refusal messages need translations for en-US, en-GB, es-MX and fr-CA like any other UI string.

## Alternatives Considered

- **Status-only messages.** They are shorter, and they leave the user stuck, which this run's Apply-disabled state would make worse.
- **A shared refusal component now.** It could enforce the rule, but no inventory of refusals exists to design it against. Deferred until one is done.
