---
id: ADR-020
title: Hybrid Role/Venue Authorization
status: active
date: 2026-07-05
---

# ADR-020: Hybrid Role/Venue Authorization

## Context

Every staff route in `services/reservations` (`/api/v1/guests`, `/reservations`,
`/venues`, `/tables`, `/waitlist`, `/floor-plans`, `/briefing`) was
`requireAuth`-only — authentication with no role or tenant scoping. The
booking-widget guest flow mints a credential from the **same** Auth0 pool via
`POST /api/v1/reservations` (`optionalAuth`), so any signed-in guest could reach
every staff list/CRUD route: dump every venue's guest PII, mutate any record,
and fire win-back emails (issue #3101).

Three divergent admin-gate shapes had also drifted apart
(`services/reservations/src/routes/deposits.ts`, `services/users/src/routes/users.ts`,
`services/agent/src/routes/sessions.ts`), each re-deriving "is this an admin?"
locally.

Two authorization models were viable:

- **Auth0 custom claims only** — role _and_ venue membership carried in the JWT.
  Stateless, but venue grants cannot be revoked without re-issuing the token: a
  removed staffer keeps access until their token expires — a stale-access hole,
  and precisely the PII exposure this work closes.
- **Server-side membership only** — every check (including coarse role) hits the
  database, taxing simple role checks with per-request I/O.

## Decision

Adopt a **hybrid** convention: coarse role in the JWT (stateless), fine-grained
venue membership resolved server-side (DB) per request. Two shared preHandlers
land in `@mbe/auth/fastify`:

### `requireAdmin` — coarse role, stateless

- **Which claim carries the role:** the Auth0 **`permissions`** RBAC claim on
  the access token (the array already populated by Auth0's RBAC add-on and read
  by `hasPermission`). Reusing this claim keeps a _single_ admin notion across
  `requireAdmin`, `requireOwnershipOrAdmin`, and the test bypass — no second
  convention.
- **Valid operator role values:** `admin` (platform administrator) and `staff`
  (venue operator). `requireAdmin` requires `admin`. Coarse `staff` alone grants
  nothing on its own — venue access is decided by membership (below), so a staff
  role is never a substitute for a membership row.
- **How booking-widget guest JWTs are distinguished from operator JWTs:** guest
  credentials are issued **without** any operator `permissions` entry and hold
  **no venue-membership row**. Operators carry `admin`/`staff` permissions and/or
  membership rows. A booking-widget guest therefore fails `requireAdmin` (no
  `admin`) and fails `requireVenueAccess` (no membership) — closing the gap.

### `requireVenueAccess` — fine-grained membership, per request

- A **factory** taking (1) an injected membership lookup
  `(userSub, venueId) => Promise<boolean>` and (2) a per-route `VenueIdResolver`
  that extracts the target `venueId` from the request (query, body, route param,
  or a resource → venue lookup). The shared package cannot own a service's
  `PrismaClient`, so `services/reservations` injects a Prisma-backed lookup
  (`createVenueMembershipLookup`) wired through a Fastify decorator.
- Decision matrix (assumes `requireAuth` ran first): missing user → 401;
  platform `admin` → allow (skip lookup); unresolvable `venueId` → 403 (never
  leaking resource existence); membership present → allow; absent → 403.
- **Revocation rationale:** membership lives in a server-side `VenueMembership`
  table (`user_sub ↔ venue_id ↔ role`) keyed to the Auth0 `sub` and is queried
  **per request**. Deleting a membership row denies access on the very next
  call — **instant revocation**, without waiting for a token refresh. This is
  the property pure-JWT claims cannot provide and the direct fix for the PII
  exposure.

### Amendment 2026-10-12: `requireVenueAccess` is declared through `venueScoped`

`services/reservations` no longer wires `requireVenueAccess` and a venue
resolver by hand on each route. A route declares its venue source (query, body,
params, an entity, or a custom resolve) and its access once through
`venueScoped` (`routes/venue-scope.ts`), which invokes `requireVenueAccess`
(or `requireOwnershipOrAdmin` for owner access) per request with the venue it
resolved. The `requireVenueAccess` decision matrix above is **unchanged**:
missing user 401, platform `admin` allowed without a lookup, unresolvable venue
403, membership per request, instant revocation. The admin 404 for an
unresolvable venue is `venueScoped` behaviour layered on top of that matrix,
not a change to it. Routes that cannot be expressed
that way (an admin who may omit `venueId`) are listed with a reason in
`routes/venue-scope-coverage.test.ts` and keep a direct `requireVenueAccess`
guard. See ADR-026's 2026-10-12 amendment for the venue-context half.

### `requireVenueCreateAccess` — the third case (amended 2026-08-22)

The two guards above assume every operator already belongs to a venue. That
assumption has one hole: `POST /api/v1/venues` carried `requireAdmin`, so the
only way to acquire a first venue — and therefore a first membership — was for a
platform admin to create it. A brand-new account could authenticate and then do
nothing, because every venue-scoped route needs a membership it had no way to
obtain. Membership was reachable only through membership.

A third guard closes that loop, scoped to venue **creation** alone:

- A **factory** taking an injected `HasAnyVenueMembership`
  (`(userSub) => Promise<boolean>`), wired the same way as
  `requireVenueAccess`'s lookup — the policy owns the interface, the service
  owns the Prisma implementation.
- Decision matrix (assumes `requireAuth` ran first): missing user → 401;
  platform `admin` → allow (skip the lookup, as with `requireVenueAccess`);
  **no** venue membership at all → allow (this is the new case); any membership
  → 403 (as amended 2026-11-28 below: owner or manager memberships may create
  more venues, up to a cap of 10).
- The relaxation is **creation-only**. `requireVenueAccess` still governs every
  read and write on an existing venue, and `DELETE /api/v1/venues/:id` still
  requires `admin`. Holding zero memberships grants exactly one thing: the
  ability to acquire the first one.

**Why the guard alone is not sufficient.** It reads membership _outside_ the
transaction that establishes it, so two concurrent requests from the same
identity can both be admitted and both create a venue. The invariant is
therefore re-checked _inside_ `venueService.create`'s existing transaction,
which now declares `isolationLevel: "Serializable"` — under READ COMMITTED both
racers legitimately read zero. The loser of a serialization race surfaces as a
retryable `409`, never a `500`. The service's `isAdmin` parameter defaults to
`false`, the fail-closed direction, so a caller that forgets to pass it gets the
invariant enforced rather than silently skipped.

**Residual risk, accepted:** anyone who can create an account can create a
bounded number of venues (one originally; up to 10 after the 2026-11-28
amendment below). That is the intended product behaviour for self-serve onboarding, but
it makes venue creation reachable by the public, so the route carries a
per-identity rate limit (5/minute, keyed on the verified `sub` rather than the IP
so a shared egress address cannot let one abuser lock out everyone behind it).

#### Amendment 2026-11-28 (#10445): owners and managers may create more venues

Owners of restaurant groups run several venues, so "any membership → 403" is
too strict. The decision matrix becomes: missing user → 401; platform `admin` →
allow; **no** membership → allow (first venue); **owner or manager** membership
on at least one venue → allow (another venue); only `staff` memberships → 403
with copy naming the owner-or-manager rule.

- `requireVenueCreateAccess` takes a second injected lookup,
  `hasManagingVenueMembership` (`(userSub) => Promise<boolean>`, same
  fail-closed contract: a rejection propagates). Omitted, the original rule
  applies.
- `venueService.create` re-checks inside its Serializable transaction: a
  non-admin with memberships is admitted only if one is `owner` or `manager`.
  The creator is seeded as `owner` of the new venue, as before.
- Venue-group placement stays platform authority (`venueGroupId` is still
  rejected from non-admins); the new venue is not auto-joined to a group.
- **Lifetime cap (Owner decision, 2026-11-28):** a non-admin account may own at
  most `MAX_VENUES_PER_ACCOUNT = 10` venues. `venueService.create` counts the
  caller's `owner` memberships inside the same Serializable transaction and
  refuses at the cap with a 403 problem
  (`urn:mbe:problem:venue-cap-reached`); platform admins are exempt. A
  self-signup can therefore create up to 10 venues, rate-limited at 5/minute.

**Self-signup is enabled — measured 2026-08-23, not assumed.** The earlier
version of this paragraph left the question open (`not verified here`), which
left the whole risk assessment conditional. It is now answered: an
unauthenticated `POST /dbconnections/signup` to
`dev-ytbgmz5ls3wh4xdx.us.auth0.com`, using the SPA client id the deployed bundle
already publishes and a password that cannot satisfy the tenant policy, comes
back `PasswordStrengthError` / `invalid_password`. That response is produced
_downstream_ of the connection's signup gate — a connection with
`disable_signup` answers `signup_disabled` before the password is ever
evaluated. So the request got past the gate, and no account was created (the
password was rejected), which is what makes this probe repeatable as a read.

Consequence: "any authenticated identity may create a venue" means **anyone on
the internet**, not "any invited operator". The rate limit (5/minute) bounds
rate and the per-account cap (10 venues, 2026-11-28 amendment) bounds total per
account, but nothing bounds the number of accounts. If the product ever wants invite-only onboarding, the control is
`disable_signup` on the `Username-Password-Authentication` connection — which is
tenant state, not code: nothing in `infrastructure/pulumi/auth0.ts` manages the
connection, so flipping it leaves no diff in this repo and no test goes red.

**That limit needs two layers, and the first shipped arrangement had only one
(corrected 2026-08-23).** The per-identity cap must run after `requireAuth` —
that is what populates `request.user` — so it was declared as a route-level
`config.rateLimit` with `hook: "preHandler"`. Declaring a route-level
`config.rateLimit` _replaces_ the service-wide `onRequest` limiter for that
route, so moving it to `preHandler` left everything upstream of that hook with
no bound at all: body-schema validation answers 400 and `requireAuth` answers
401, both before the limiter ever fires. Measured against the deployed service:
`GET /api/v1/venues` carried `x-ratelimit-limit: 100`, `POST /api/v1/venues`
carried no rate-limit headers on either its 400 or its 401. A public POST had
quietly lost the bound every other route on the service has.

The route now declares no `config.rateLimit` at all, which restores the
service-wide 100/minute per-IP limiter over the anonymous surface, and enforces
the 5/minute per-identity cap by hand in a preHandler via
`fastify.createRateLimit`. Two hooks would not have worked: `@fastify/rate-limit`
runs at most **one** limiter per request — `rateLimitRequestHandler` sets a
`rateLimitRan` flag and every later limiter short-circuits — and
`createRateLimit` is the one entry point that bypasses that flag.

### Consolidation

`deposits.ts`'s local `requireAdmin` is deleted in favor of the shared one.
Every listed reservations staff route now carries `requireAdmin` and/or
`requireVenueAccess`; the booking-widget **public** paths (`/public/v1/...`) and
the `optionalAuth` `POST /api/v1/reservations` create path are unchanged, as is
the guest-owner self-service route `GET /api/v1/reservations/me`.

## Consequences

### Benefits

- The cross-tenant PII/mutation hole is closed: a signed-in booking-widget guest
  gets 403 on every staff route; an operator scoped to venue-group A gets 403 on
  a venue in group B.
- Coarse role checks stay stateless (no I/O); only venue scoping costs a query.
- Venue grants are revocable immediately — critical for offboarding staff.
- One admin notion, one venue-access guard, shared across services.

### Trade-offs

- Venue-scoped routes incur one membership `count` per request (indexed on
  `(user_sub, venue_id)`); `admin` short-circuits it.
- Venue creation costs a second membership `count` (indexed on `(user_sub)`)
  inside the transaction, and runs at `Serializable` isolation — the strictest
  level, on the repo's lowest-frequency write path.
- `:id`-addressed routes resolve the owning venue from the resource (an extra
  read in the preHandler) so a venue member — not only a platform admin — can
  manage their own venue's resources.

## Alternatives Considered

### Auth0 custom claims only (role + venue in the JWT)

**Rejected:** cannot revoke venue access without re-issuing the token — the
stale-access hole this work exists to close.

### Server-side membership for everything (including role)

**Rejected:** taxes every coarse role check with per-request database I/O for no
revocation benefit (platform-admin status changes rarely and safely rides token
lifetime).

## See Also

- **ADR-003**: Auth Architecture — OIDC/JWKS foundation these guards build on.
- **ADR-010**: Service Authentication — service-to-service auth context.
- **ADR-002 / ADR-008**: RFC 7807 error format returned by both guards.
- **Issue #3101**: the HITL decision recorded here.
- **`docs/features/first-venue-self-serve/`**: the run that added the third
  case — PRD, architecture, and the accepted-risk record behind it.
- **Issue #3114**: consolidates the remaining local admin gates
  (`services/users/src/routes/users.ts`, `services/agent/src/routes/sessions.ts`)
  onto these shared preHandlers — deferred, out of scope for #3101.
