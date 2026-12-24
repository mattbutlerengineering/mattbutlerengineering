---
summary: Cancel runs SlotAlert (15m pre-hold) before TimeWaitlist (30m pipeline recheck, no hold), then time upgrades.
sources: services/reservations/src/services/reservation-cancellation.ts, services/reservations/src/transitions/index.ts, services/reservations/src/app.ts, services/reservations/src/services/slot-alert-backfill.ts, services/reservations/src/services/time-waitlist.ts, services/reservations/src/services/time-waitlist-eligibility.ts, docs/adr/ADR-042-a-time-based-waitlist-opens-only-when-the-venue-is-full.md
verified: 91c83623b12938e6813cf4aa3ee9b2850216a1c4
related:
---

# Dual Waitlist vs SlotAlert Cancellation Flow

Two separate future-date waitlist mechanisms coexist and fire in sequence on a committed reservation cancellation (all wrapped in `runWithVenueContext`, best-effort so failures never roll back a cancel):

1. **`SlotAlert` backfill (`onCancelledBackfill`)** — called inside `cancelReservationWithDeposit` (`reservation-cancellation.ts`) via `slotAlertService.backfillCancelledReservation`. Matches FIFO by inclusive `[windowStartMin, windowEndMin]` and `partySize <= capacity`, **pre-holding** the freed table for `SLOT_ALERT_HOLD_DURATION_MINUTES` (15 min). Confirming the hold marks the alert claimed via `onHoldConfirmed`.
2. **`TimeWaitlist` (`onSlotFreed`)** — called afterwards in `transitions.cancel` (`transitions/index.ts`) via `timeWaitlistService.onInstantFreed`. Matches **exact requested time** only, re-runs the full ADR-042 availability pipeline before offering, and grants `TIME_WAITLIST_CLAIM_WINDOW_MS` (30 min) with **no pre-hold**.
3. **Time upgrades (`onOpeningFreed`)** — emitted after `onSlotFreed` in `transitions.cancel` (skipped when the actor is `system:time-upgrade`).

- `TimeWaitlist` eligibility admits only pipeline refusals `no_table` (with at least one unblocked suitable table) or `pacing`, with `bookingOpen.waitlist` true and a seatable table. Blocking every suitable table reports `blocked`, not full capacity.
- Because `SlotAlert` pre-holds first, a freed table claimed by a matching `SlotAlert` consumes capacity before `TimeWaitlist`'s pipeline recheck runs.
- Hold releases (`routes/holds.ts`, `routes/public-holds.ts`) invoke `onInstantFreed` directly with the hold's stored `serviceDate`.
