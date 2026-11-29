---
id: ADR-038
title: The Phone Channel Runs the Same Pipeline, Skipping the Booking Window and the Seating Grid
status: active
date: 2026-11-28
---

# ADR-038: The Phone Channel Runs the Same Pipeline, Skipping the Booking Window and the Seating Grid

The Owner approved this in session on 2026-11-28 (tracking issue #10486).

## Context

Staff book on the `phone` channel. Today that path never checks the booking window, may place a booking between seating-grid times, and creates the reservation directly without a hold. An earlier draft of the pipeline design made lead time a soft limit for staff, which would have asked a host for a reason every time a guest called to come in twenty minutes from now. ADR-030 requires every booking path to call the engine.

## Decision

Staff are the venue. A phone-channel request runs the same eight-gate pipeline (ADR-037) with two gates relaxed:

- **Gate 2, booking window, is skipped.** Lead time, maximum advance and the release schedule bind guest channels only.
- **Gate 5 checks service hours but not the seating grid.** A staff booking may start between grid times. A time outside service hours is still refused.

A skipped check is recorded in the step record as `skipped` with its reason, so the trace shows it was skipped and not passed.

Staff bookings do not take a hold. The pipeline runs under the same lock at creation that the confirmation re-check uses.

All other gates apply to staff unchanged. A closure, a block and a missing table stop a staff booking.

## Consequences

- No new step for staff: this matches what they can do today.
- Going through the engine with gates skipped satisfies ADR-030. Going around the engine would not.
- `too_far` does not stop staff, so a host can book beyond the guest window. That is today's behaviour, now written down.
- The agent's staff-side tools use the phone channel and inherit these rules.

## Alternatives Considered

- **Lead time as a soft limit for staff.** It adds a typed reason to the most common phone booking and protects nobody: the host is the person the lead time exists to protect.
- **The grid binds every channel.** It removes a freedom staff use today, for walk-up calls and for moving a party by a few minutes.
