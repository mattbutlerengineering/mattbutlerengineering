---
id: ADR-039
title: Three Soft Limits, and a Staff Override Needs a Reason Stored on the Booking
status: active
date: 2026-11-28
---

# ADR-039: Three Soft Limits, and a Staff Override Needs a Reason Stored on the Booking

The Owner approved this in session on 2026-11-28 (tracking issue #10486).

## Context

Some limits protect the venue from itself and staff may knowingly exceed them; others describe facts no one can override. Today the engine treats `after_last_seating`, `pacing` and `party_size` as soft: they pass only on the `phone` channel with a non-blank reason, and the reason is stored on the reservation. The staff trace reports "after last seating" under the same heading as "outside service hours", so an override cannot tell a soft miss from a hard one by its code.

## Decision

There are exactly three soft limits: **last seating** (`after_last_seating`), **party size** (`party_size`) and **pacing** (`pacing`).

- For a guest channel a soft limit is a hard stop with that code.
- For the phone channel the pipeline notes the soft limit and carries on. If the run ends with only soft limits hit, the outcome is `needs_override`.
- An override requires a reason. With a reason the booking proceeds. Without one it is refused with the code of the first soft limit hit.
- The reason and the limits it overrode are stored on the booking. **New behaviour, not built:** today a move or edit re-judges the booking with only the new request's override, so moving an overridden booking without sending a reason is refused with `soft-limit`. Under this ADR a later re-check of that booking does not stop on the limits it already overrode. This is tracked in #10473.
- `after_last_seating` is its own code. `outside_service` means only a hard miss: outside service hours, off the grid for an online guest, or a local time that does not exist (a DST gap).

Every other refusal is hard for every channel.

## Consequences

- The list matches the `SoftLimit` type in `packages/availability/src/slots.ts` today (and `SOFT_LIMITS` in `packages/types`), so no venue loses or gains an override.
- A refusal still carries exactly one code (ADR-037), including an override without a reason.
- Adding a fourth soft limit is a new ADR, not a code change.

## Alternatives Considered

- **Lead time as a fourth soft limit.** Rejected in ADR-038: the phone channel skips the booking window.
- **Let a reason override a block or a full room.** A block is a deliberate closure and a missing table is a fact. Staff who want to book through a block should lift the block.
