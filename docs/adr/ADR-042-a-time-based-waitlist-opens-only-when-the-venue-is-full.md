---
id: ADR-042
title: A Time-Based Waitlist Opens Only on no_table or pacing and Re-Runs the Check
status: active
provisional: true
date: 2026-11-28
---

# ADR-042: A Time-Based Waitlist Opens Only on no_table or pacing and Re-Runs the Check

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). The Owner agreed the rule on 2026-11-28. It is not built and is tracked in #10480. Confirm or supersede it when that work is designed.

## Context

Today's waitlist is a walk-in queue. An entry has no date or time, staff notify the next party by hand, and nothing links it to why a time was unavailable. The pipeline design adds a waitlist for a requested time that a guest could not book.

## Decision

1. A guest may join the waitlist for a time only when the refusal code is `no_table` or `pacing` and the waitlist channel is open. Those two codes mean the venue is full.
2. No other refusal offers the waitlist. A closed day, a block, a channel that is off and an audience rule are decisions the venue made, and waiting does not change them.
3. When a time frees up, the full pipeline runs again for the waiting guest before anything is held. A freed table does not go straight to a hold.
4. A waitlist entry ends when the guest leaves it or the date passes.

The walk-in queue stays as it is.

## Consequences

- The waitlist depends on reason codes, so it needs the pipeline (ADR-037) first.
- A guest is never told to wait for a time the venue has chosen not to offer.
- Re-running the check means a waiting guest can still be refused, for example when a block was added in the meantime.

## Alternatives Considered

- **Offer the waitlist on any refusal.** It invites guests to wait for a closed day.
- **Hold the freed table for the first waiting guest at once.** It skips the booking window, blocks and guest rules that may have changed since the guest joined.
