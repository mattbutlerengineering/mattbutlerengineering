---
id: ADR-040
title: A Hold Is Re-Checked by the Full Pipeline, and Payment Comes Before Confirmation
status: active
provisional: true
date: 2026-11-28
---

# ADR-040: A Hold Is Re-Checked by the Full Pipeline, and Payment Comes Before Confirmation

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). The Owner chose "pay, then confirm" in session on 2026-11-28. The re-check half is built with the pipeline (#10473). The payment half is not built and is tracked in #10479. Confirm or supersede this ADR when that work is designed.

## Context

A guest picks a time, the table is held, and the guest confirms. Today the confirmation re-check runs under a lock but skips the booking window. The reservation is then created as `CONFIRMED`, and only afterwards is a deposit worked out and requested. An unpaid reservation stays confirmed, the payment webhook has no failure handler, and nothing cancels a booking whose deposit never arrives. An expired hold is simply ignored and deleted later.

## Decision

1. **Creating a hold runs the pipeline.** If the time was taken between search and hold, the hold is refused with `no_table`.
2. **Confirmation re-runs the full pipeline under the lock**, booking window included. A failure reports the same reason codes as the first check.
3. **Payment sits between the re-check and Confirmed.** When a deposit or card rule matches, the booking is not confirmed until the payment succeeds or is waived.
4. **Starting payment extends the hold once.** A failed payment returns the guest to the hold to retry while it lasts. If the hold runs out, the table is released and nothing is charged.
5. **An expired hold ends the guest's flow and releases the table.** It does not return the guest to a stale "available" result.

## Consequences

- No confirmed booking exists without its required payment, which removes the unpaid-booking state.
- A paid booking always has a table, because the hold outlives the payment attempt or the payment is abandoned.
- Decisions 3 and 4 change Stripe flows and the booking widget. They need the stripe-flow reviewer and the Owner's merge.
- Until #10479 ships, today's order (confirm, then deposit) stays in production, and this ADR describes the target.

## Alternatives Considered

- **Confirm first, then collect (today).** It needs an unpaid state, a rule for a deposit that never arrives, and a job to cancel those bookings. None of the three exists.
- **Let the hold expire during payment.** It allows a charge for a table that has gone to another guest.
