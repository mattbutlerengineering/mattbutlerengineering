---
id: ADR-042
title: A Time-Based Waitlist Opens Only on no_table or pacing and Re-Runs the Check
status: active
date: 2026-11-28
---

# ADR-042: A Time-Based Waitlist Opens Only on no_table or pacing and Re-Runs the Check

> **Status: active** (accepted by the Owner on 2026-12-18; implemented in #10480).

## Context

Today's waitlist is a walk-in queue. An entry has no date or time, staff notify the next party by hand, and nothing links it to why a time was unavailable. The pipeline design adds a waitlist for a requested time that a guest could not book.

## Decision

1. A guest may join the waitlist for a time only when the refusal code is `no_table` or `pacing` and the waitlist channel is open. Those two codes mean the venue is full.
2. No other refusal offers the waitlist. A closed day, a block, a channel that is off and an audience rule are decisions the venue made, and waiting does not change them.
3. When a time frees up, the full pipeline runs again for the waiting guest before anything is held. A freed table does not go straight to a hold.
4. A waitlist entry ends when the guest leaves it or the date passes.

The walk-in queue stays as it is.

### Confirmed Operating Defaults (#10480)

1. **Freed time:** automatic SMS notification, first come first served (`createdAt ASC`), with a hold created only when the guest opens the claim link.
2. **Claim window for a future date:** 30 minutes (`TIME_WAITLIST_CLAIM_WINDOW_MS = 30 * 60 * 1000`).
3. **Time matching:** a guest is only ever offered the exact time they asked for. When a booking is cancelled or moved, every waiting time it overlapped is checked, longest-waiting guest first, and one offer is made (#14417); before, only guests waiting for that booking's own start time were. A larger party may stay longer than the booking did, so times up to four hours before it count as overlapped. When an offer comes to nothing (it runs out, the guest leaves, or the table has gone), everyone waiting for a time that day is checked the same way (#14893). Expired holds and time upgrades still check only the time they gave up.
4. **Notification channel:** SMS only, reusing the existing waitlist notifier (`waitlist-notifier.ts`).
5. **Unseatable parties:** do not offer the waitlist to a party that no bookable table at the venue could ever seat.
6. **Widget walk-in button:** the walk-in "Join waitlist" button stays for today only; future dates use time-based waitlist eligibility.
7. **A guest who has booked:** a guest who claims an offer and books it is passed over for that date's other waiting times. They keep their place in line, and are offered tables again if they cancel the booking (Owner, 2026-12-30, #14922). A waiting time they join after booking is one they still want, so they are offered it (Owner, 2026-12-30, #15188).

## Consequences

- The waitlist depends on reason codes, so it needs the pipeline (ADR-037) first.
- A guest is never told to wait for a time the venue has chosen not to offer.
- Re-running the check means a waiting guest can still be refused, for example when a block was added in the meantime.

## Alternatives Considered

- **Offer the waitlist on any refusal.** It invites guests to wait for a closed day.
- **Hold the freed table for the first waiting guest at once.** It skips the booking window, blocks and guest rules that may have changed since the guest joined.
