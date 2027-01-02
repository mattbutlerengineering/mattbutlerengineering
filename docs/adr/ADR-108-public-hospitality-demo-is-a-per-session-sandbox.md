---
id: ADR-108
title: Public Hospitality Demo Is a Per-Session Sandbox
status: active
date: 2027-01-02
---

# ADR-108: Public Hospitality Demo Is a Per-Session Sandbox

## Context

Every staff Hospitality route sits behind Auth0, so a visitor cannot try the product. A shared demo venue would let one visitor deface it for everyone, and a demo login that reused staff JWTs could reach real venues. Demo traffic must also never send email, SMS, payments, or webhooks, and must not spend the live chat budget.

`main` already has ADR-107 (header-triggered create dialogs, #15740). Open PR #15746 claims ADR-108. Issue #15753 has no open PR yet and may claim the next free id. This file uses ADR-108 because that is the next free number on `main`, and `check-adr` requires a gap-free sequence. If #15746 merges first, renumber this ADR to the next free id.

## Decision

1. **Sandbox tenant.** The seeded `demo-bistro` venue is the template (`isDemo` + `demoTemplate`). Each anonymous demo session clones that template into its own venue. Session clones are `isDemo` and not the template.
2. **Signed demo bearer.** `POST /public/v1/demo/sessions` mints an HMAC token (`mbe_demo_…`) bound to one session id and one clone venue id. Reservations accepts that bearer in place of an Auth0 JWT. The identity is never an admin.
3. **Server-side isolation.** Membership for a demo identity exists only on its clone. Venue create, team invites, access-token minting, and any venue that is not the session clone are refused even if a membership row were wrong. Real Auth0 users never receive membership on a session clone.
4. **Reset and expiry.** Reset wipes the clone and recopies the template. Sessions expire after 24 hours; an in-process sweeper deletes expired clones.
5. **No outbound effects.** `isDemo` venues use `outbound: "suppressed"`, simulated deposits, and waitlist/time-upgrade sends that no-op. Demo chat never calls a model: the Hospitality client returns a canned reply, and the agent service rejects the demo bearer as an invalid Auth0 JWT.
6. **Public booking.** `/hospitality/book/demo` books the visitor's clone. `/hospitality/book/demo-bistro` stays the long-lived public template page, with outbound effects suppressed.

## Consequences

- One visitor cannot change another visitor's demo, and a demo token cannot read or write a real venue.
- Clone-on-start costs a bounded set of rows per session; the sweeper keeps the table from growing without bound.
- Merge order: if ADR-108 is taken on `main` before this lands, renumber to the next free id and keep the sequence gap-free.

## Alternatives

- **Shared demo venue with a scheduled reset.** Simpler, but one visitor can spoil the demo until the next reset.
- **Auth0 anonymous users.** Still an identity-provider dependency, and harder to keep off real venue membership.
- **UI-only demo with mocked APIs.** Visitors would not exercise the real reservation pipeline, and a crafted request could still hit production data.
