---
id: ADR-040
title: A Hold Is Re-Checked by the Full Pipeline, and Payment Comes Before Confirmation
status: active
date: 2026-11-28
---

# ADR-040: A Hold Is Re-Checked by the Full Pipeline, and Payment Comes Before Confirmation

> **Status: active.** The Owner chose "pay, then confirm" in session on 2026-11-28 and cleared the build on 2026-12-18. The re-check half shipped with the pipeline (#10473). The payment half shipped in #10479. The four questions left open at the time are answered under Decision 3 and 4.

## Context

A guest picks a time, the table is held, and the guest confirms. Before #10479 the confirmation re-check ran under a lock but skipped the booking window. The reservation was then created as `CONFIRMED`, and only afterwards was a deposit worked out and requested. An unpaid reservation stayed confirmed, the payment webhook had no failure handler, and nothing cancelled a booking whose deposit never arrived. An expired hold was simply ignored and deleted later.

## Decision

1. **Creating a hold runs the pipeline.** If the time was taken between search and hold, the hold is refused with `no_table`.
2. **Confirmation re-runs the full pipeline under the lock**, booking window included. A failure reports the same reason codes as the first check.
3. **Payment sits between the re-check and Confirmed.** When the venue requires a deposit of this guest, the hold survives until the deposit is authorised, and only then is the reservation created `CONFIRMED`, linked to that deposit. The rule is the one `rebookRequiresDeposit` already applies: an amount is configured and either the venue's policy is on or the guest is risky.
   - **Deposits only.** No other "card rule" exists, so none is built.
   - **No waiver.** A required deposit is paid, never waived. Nobody can waive one in this flow.
   - **Payments not configured.** If a deposit is required but the widget has no publishable key, the booking is refused online and the widget shows the venue's phone number. It never confirms unpaid.
   - **Mechanics.** A `Deposit` can belong to a hold (`holdId`, with `reservationId` empty until confirm). The server confirms only when the hold's deposit is `held`; the guest's confirm call after paying makes the reservation. A confirm that arrives before the webhook has marked the deposit held is refused with 402 and retried by the widget.
4. **Starting payment extends the hold once, to 10 minutes from that moment.** The extension is tied to creating the hold's deposit row, which is unique per hold, so a retry or a race cannot extend it twice. A declined card (`payment_intent.payment_failed`) changes nothing: the guest retries on the same intent while the hold lasts. If the hold runs out, the table is released and nothing is charged.
5. **An expired hold ends the guest's flow and releases the table.** It does not return the guest to a stale "available" result. The deposit's PaymentIntent is cancelled, whether the guest had authorised it or not, and an authorisation that lands after expiry is voided. Nothing is ever captured for a hold. The same release runs when the re-check fails after authorisation (for example a closure saved during payment) and when the guest walks away from the hold.

## Consequences

- No confirmed booking exists without its required payment, which removes the unpaid-booking state for the guest online flow.
- A paid booking always has a table, because the hold outlives the payment attempt or the payment is abandoned.
- Decisions 3 and 4 change Stripe flows and the booking widget. They need the stripe-flow reviewer and the Owner's merge.
- Staff and phone bookings still have no hold (ADR-038), and manage-rebook and closure rebooking still refuse when a deposit is required. Existing unpaid `CONFIRMED` bookings are not backfilled or cancelled.
- A hold is released for non-payment when it is next read, when the guest releases it, and before the next public hold is taken. There is no scheduled sweep, so an unpaid intent on a hold nobody touches again lapses at Stripe (about 7 days) and is never captured.
- A deposit that belongs to a hold is scoped to its venue through the hold (the `deposit_isolation` policy and `app_resolve_venue_id`), and through its reservation once confirmed.

## Alternatives Considered

- **Confirm first, then collect (the old order).** It needs an unpaid state, a rule for a deposit that never arrives, and a job to cancel those bookings. None of the three existed.
- **Let the hold expire during payment.** It allows a charge for a table that has gone to another guest.
- **Confirm from the webhook.** The webhook has no guest details, which only the guest's confirm call carries. Storing them on the hold for the webhook to use was not worth a second confirm path.
