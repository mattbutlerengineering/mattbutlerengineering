---
summary: Cancel runs SlotAlert (15m pre-hold) before TimeWaitlist (30m pipeline recheck, no hold), then time upgrades.
sources: services/reservations/src/services/reservation-cancellation.ts, services/reservations/src/transitions/index.ts, services/reservations/src/app.ts, services/reservations/src/services/slot-alert-backfill.ts, services/reservations/src/services/time-waitlist.ts, services/reservations/src/services/time-waitlist-eligibility.ts, docs/adr/ADR-042-a-time-based-waitlist-opens-only-when-the-venue-is-full.md
verified: 050fd265b4fb6a77651edfbd3e786ace3a63e208
related:
---

# Dual Waitlist vs SlotAlert Cancellation Flow

Two separate future-date waitlist mechanisms coexist and fire in unified opener priority order (all wrapped in `runWithVenueContext`, best-effort so failures never roll back a cancel or move):

1. **`SlotAlert` backfill (`onCancelledBackfill` / `backfillSlot`)** — runs first for committed cancellations (`reservation-cancellation.ts`, `app.ts`), hold expiry (`app.ts`), time-upgrade-vacated slots (`time-upgrade-matcher.ts` via `setTimeUpgradeVacatedHandler`), and hold releases (`routes/holds.ts`, `routes/public-holds.ts`). Matches FIFO by inclusive `[windowStartMin, windowEndMin]` and `partySize <= capacity`, skipping alerts with no deliverable channel (an email address, or a phone number while SMS is configured; a skipped alert stays `WAITING`, and if none is reachable it counts as no match), **pre-holding** the freed table for `SLOT_ALERT_HOLD_DURATION_MINUTES` (15 min). Confirming the hold marks the alert claimed via `onHoldConfirmed`. When `SlotAlert` matches, legacy `TimeWaitlist` and time upgrades stop.
2. **`TimeWaitlist` (`onSlotFreed`)** — legacy fallback called only when no `SlotAlert` matches (in `transitions.cancel` / `app.ts` / `routes/holds.ts` / `routes/public-holds.ts`) via `timeWaitlistService.onInstantFreed`. Matches **exact requested time** only, re-runs the full ADR-042 availability pipeline before offering, and grants `TIME_WAITLIST_CLAIM_WINDOW_MS` (30 min) with **no pre-hold**.
3. **Time upgrades (`onOpeningFreed`)** — emitted after `onSlotFreed` (skipped when the actor is `system:time-upgrade`). Requires a supported contact method before commit; post-commit delivery is queued via `TIME_UPGRADE_NOTICE` (falling back inline when Redis is unavailable) in `app.ts`.

- `SlotAlert` lifecycle guards (`slot-alert-backfill.ts`): `expirePastDates` sweeps stale `WAITING` rows for past venue-local dates; `claimByToken` checks venue date, revalidates availability rules excluding the alert's own hold, and atomically claims via CAS (`markClaimed`); fulfillment suppresses remaining `WAITING` alerts for `(venueId, date, email/phone)`; `declineByManageToken` / `cancelByManageToken` void any hold deposit, release the hold, and cascade offers.
- `TimeWaitlist` eligibility admits only pipeline refusals `no_table` (with at least one unblocked suitable table) or `pacing`, with `bookingOpen.waitlist` true and a seatable table. Blocking every suitable table reports `blocked`, not full capacity.
- Because `SlotAlert` pre-holds first, a freed table claimed by a matching `SlotAlert` consumes capacity before `TimeWaitlist`'s pipeline recheck runs.
