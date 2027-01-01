---
id: ADR-103
title: Each User-Facing Feature Names One Number It Should Move
status: active
date: 2027-01-01
---

# ADR-103: Each User-Facing Feature Names One Number It Should Move

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U6).

## Context

Nothing showed where guests stop on the booking page, so a change to it could not be judged after it shipped. Features were kept whether or not anyone used them.

## Decision

1. The PRD of a feature that staff or guests see states the assumption behind it, one measure, and the bar below which the feature is dropped.
2. The measure is a count. It holds no personal data, no session and no device detail.
3. The retro (`operate` stage) reports the number, or says "no users".
4. The public booking page counts each step the first time a visit reaches it: date and party, time, details, payment, confirmation. A count is kept per venue, service day and step. `GET /reservations/v1/metrics/daily` returns them as `steps`.

## Consequences

- A count is rough. Reloading the page counts again, and a script can add to it. Read it as a trend, not as a number of guests.
- The count has a rate limit of its own, so it cannot use up a guest's booking requests. A count that fails is dropped without the guest seeing it.
- The staff demo of the widget and the waitlist screens are not counted.

## Alternatives

**A third-party analytics SDK.** It adds consent, content security policy and privacy work for one number per step.
