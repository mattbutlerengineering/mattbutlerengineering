---
id: ADR-067
title: Every Route Declares a Schema, Auth and a Rate Limit
status: active
date: 2026-12-14
---

# ADR-067: Every Route Declares a Schema, Auth and a Rate Limit

Route-contract test (#12077), part 3/10b of tracker #12009, following the audit in `docs/evaluations/2026-12-13-fastify-api-practices.md` (#12076). The issue reserved this as "ADR-061"; ADR-061 to ADR-066 were taken by the time work started, so this is the next free id.

## Context

Nothing asserted, per route, that a service route validates its input, authenticates, or is rate limited. Reservations has 163 routes and only a hand-written fixture list (`venue-scope-coverage.test.ts`) covering one of those properties. A new route that forgot a control would pass every existing test.

## Decision

- **One route source: Fastify's `onRoute` hook.** `installRouteCollector(app)` in `packages/service-bootstrap/src/assert-route-contract.ts` records every route registered after it is installed. Each service's `src/route-contract.test.ts` wraps `createServiceApp` to install it on the returned app, so the bootstrap's own routes (docs, health) are outside the contract.
- **The contract**, per route (HEAD skipped):
  - **schema**: `params` when the path has a `:param`, `body` for POST/PUT/PATCH, otherwise any of body, querystring, params, headers or response.
  - **auth**: a route-level `onRequest`/`preValidation`/`preHandler` hook whose function name starts with `require`, or `config: { public: true }` as the explicit public marker, or a service-supplied `isAuthenticated(route)` (reservations: a `venueScoped` handler).
  - **rateLimit**: its own `config.rateLimit`, or the global limiter `createServiceApp` registers; `config: { rateLimit: false }` fails.
- **Existing gaps are a ratchet allowlist**, `src/route-contract-allowlist.json` per service, entries `{ key: "METHOD /path", gaps: [...] }`. A gap not listed fails; an entry for a gap the route now closes, or for a route that no longer exists, also fails, so the list only shrinks. A missing file is an empty allowlist (users has none). The files are edited by hand and only ever lose entries; the failure message names each one to remove. (No env-var regeneration switch: `check-env-sync` attributes any `process.env` read in the helper to every service.)
- The test fails when zero routes are enumerated.
- **Out of scope:** fixing allowlisted routes (burn-down per service), OpenAPI generation, changing route behaviour.

## Consequences

A new route without schema, auth or limit fails the service's ordinary `test` job with its key and the missing property. The checks are structural: a limiter or authentication done inside a handler, or Zod `safeParse` in place of a Fastify schema, is invisible, so such a route is allowlisted or marked, not proven unsafe. The rate-limit check shows a limiter is configured, not that its number is right.

## Alternatives

- **Lint rule:** rejected. Routes are registered through `registerEndpoint` and plugins, so the static shape does not show the effective hooks and config.
- **Spectral over OpenAPI:** rejected. It sees the schema but not auth hooks or limiter config, and needs a generated spec.
- **Extend the reservations fixture sweep:** rejected. It is hand-written, reservations only, and records expected behaviour, not what the route declares.

## Links

- Helper: `packages/service-bootstrap/src/assert-route-contract.ts`
- Tests: `services/{users,reservations,agent}/src/route-contract.test.ts`
- Audit: `docs/evaluations/2026-12-13-fastify-api-practices.md`
