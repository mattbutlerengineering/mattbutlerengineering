---
id: ADR-037
title: Availability Is One Ordered Pipeline of Eight Gates, with One Reason Code per Refusal
status: active
amends: ADR-030
date: 2026-11-28
---

# ADR-037: Availability Is One Ordered Pipeline of Eight Gates, with One Reason Code per Refusal

> **Amends [ADR-030](ADR-030-availability-layered-rows-pure-engine.md)** decision 3. The engine stays one pure package that every booking path calls. This ADR fixes the order of its checks and the shape of its answer. The Owner approved the design and the pipeline-first scope in session on 2026-11-28 (tracking issue #10486).

## Context

`@mbe/availability` answers "can this time be booked?" in three places, and each runs its checks in a different order: `judge` (the booking check), `listSlots` (search) and `traceDay` (the staff trace). The booking window is checked outside the engine, in hold creation and as a filter after listing, and it is not checked at confirmation. The three paths return four overlapping sets of reason strings, and the public slot list returns none. Property tests hold the paths together, but a Manager who asks why a time is closed gets only the first rule the trace happened to reach.

## Decision

Availability is one ordered pipeline. A request (venue, date, time, party, channel, guest) passes through eight gates, coarse to fine:

1. **Venue gate**: booking and the channel are switched on.
2. **Booking window**: the date is released, past the lead time and inside the maximum advance.
3. **Resolve day**: the date exception or weekly schedule yields the day's services.
4. **Service filter**: a service offers this channel and the party is in range.
5. **Seating times**: the time is inside service hours and, for online channels, on the seating grid.
6. **Blocks**: no venue, service or channel block covers the time.
7. **Guest access**: the guest's audience is allowed and the guest is under the booking cap.
8. **Capacity**: an unblocked table is free for the turn time plus the earlier booking's service buffer, and pacing allows the covers. Both must pass. The buffer is the `bufferMinutes` of the service the earlier booking starts in, and is 0 outside every service. It is not part of the booking: the stored end time stays the turn time. The rules for the buffer (decided in #10482):
   - An edit that keeps the start, end and table is not blocked by a buffer set after the booking was made. A changed time or table must respect it.
   - Walk-ins skip the gate, so they skip the buffer. Guest and phone bookings respect it and see `no_table`.
   - Active holds count toward the buffer; expired holds do not.
   - The SQL re-check in `book-slot.ts` stays a plain overlap check. The gate under the table lock is the authority for the buffer.

Each gate returns `pass`, `stop`, `soft` or `skipped`. The pipeline returns an outcome (`available`, `unavailable` or `needs_override`), exactly one reason code for a refusal, and one step record per gate: what was checked, the venue setting that decided it, and the result.

The reason codes are: `booking_off`, `not_released`, `too_soon`, `too_far`, `closed`, `channel_not_offered`, `party_size`, `outside_service`, `after_last_seating`, `blocked`, `members_only`, `guest_cap`, `no_table`, `pacing`.

Search, hold creation, the confirmation re-check, staff bookings, the agent tools and the staff trace all call this pipeline. No caller runs an availability check of its own before or after it. Facts the engine cannot compute, such as the current time and a guest's membership and booking count, are passed in as plain inputs so the engine keeps no database, framework or clock dependency.

## Consequences

- One ordering replaces three. `judge`, `listSlots` and `traceDay` become adapters over the pipeline and then go away.
- The booking window moves into the engine, so it is also checked at confirmation.
- Every refusal carries a code, so search, the lost-demand ledger, the staff trace and the agent tools read one list.
- The per-gate record is what the Manager walkthrough displays (ADR-043).
- The rewrite carries risk for a correctness-critical package. It ships in shadow mode first: callers return the old answer and log any disagreement, and each caller switches only when its log is clean.
- Codes for rules that do not exist yet (`not_released`, `members_only`, `guest_cap` for all guests) are reserved now and unused until those rules are built.

## Alternatives Considered

- **Keep three orderings and add property tests.** The tests already exist and the orderings still drift, because each new rule must be added three times.
- **Return every failing rule, not one code.** It reads as more complete, but callers then need their own precedence rule to pick a message, which recreates the divergence. The per-gate record already shows everything the pipeline evaluated.
- **Evaluate all gates even after a stop.** It would let the walkthrough show later gates, but a later gate has no defined input once an earlier one stops (no service means no seating grid). The pipeline stops at the first hard stop; soft limits are noted and the run continues (ADR-039).
