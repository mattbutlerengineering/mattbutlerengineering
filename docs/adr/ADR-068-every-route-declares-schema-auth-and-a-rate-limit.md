---
id: ADR-068
title: Every Route Declares a Schema, Auth and a Rate Limit
status: active
date: 2026-12-14
---

# ADR-068: Every Route Declares a Schema, Auth and a Rate Limit

Route-contract test (#12077), part 3/10b of tracker #12009, following the audit in `docs/evaluations/2026-12-13-fastify-api-practices.md` (#12076). The issue reserved this as "ADR-061"; ADR-061 to ADR-067 were taken by the time work started, so this is the next free id.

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

## Addendum: error responses are problem-details bodies (#12078)

Part 3/10c of #12009. Of the two remaining audit gaps, this one was picked first: it covers every service's error path (the wire contract of ADR-008), where the other (a lint rule on unvalidated request input) mostly flags reads that the audit already found validated by a handler-level Zod parse, so it would start almost entirely suppressed. The other candidate is filed as a follow-up. The issue called the base ADR "ADR-061"; it is this ADR.

- The same collector also records every response with status 400 or above (an `onSend` hook on the app), keyed `METHOD /route-pattern`, or `METHOD (unmatched)` when no route matched.
- `assertProblemResponses(collector, allowlist)` fails any such response whose body is not a JSON object with `type`, `title` and `status`, or whose `status` member differs from the HTTP status. It also fails when no error response was observed, so a service test must send probes that provoke a 404 and a 401.
- Each service's `src/route-contract.test.ts` sends those two probes. Responses that predate the check sit in an inline allowlist of response keys that only shrinks (an entry whose responses now conform, or that never occurred, fails). Today each service lists `GET (unmatched)`: the not-found body deliberately mirrors Fastify's default (see `create-service-app.ts`).
- Asserted: the media type. Error bodies are sent as `application/problem+json` (RFC 9457): the shared error handler and not-found handler set it, and an `onSend` hook in `errorHandlerPlugin` re-types problem bodies that routes or auth hooks send directly (#12273). `assertProblemResponses` fails any other content type, and the `GET (unmatched)` allowlist entries are gone.
- The check proves the shape for the responses a probe provokes, not for every handler.

## Consequences

A new route without schema, auth or limit fails the service's ordinary `test` job with its key and the missing property. The checks are structural: a limiter or authentication done inside a handler, or Zod `safeParse` in place of a Fastify schema, is invisible, so such a route is allowlisted or marked, not proven unsafe. The rate-limit check shows a limiter is configured, not that its number is right.

## Alternatives

- **Lint rule:** rejected. Routes are registered through `registerEndpoint` and plugins, so the static shape does not show the effective hooks and config.
- **Spectral over OpenAPI:** rejected. It sees the schema but not auth hooks or limiter config, and needs a generated spec.
- **Extend the reservations fixture sweep:** rejected. It is hand-written, reservations only, and records expected behaviour, not what the route declares.

## Addendum: a lint rule for unvalidated request input (#12272)

The other remaining audit gap (#12078's addendum named it as the follow-up). `mbe-local/no-unvalidated-request-input` (`packages/config/eslint/local-rules.js`) flags a `request.body` or `request.query` value (a member read or a `const { body } = request` destructure) that never reaches a schema parse call and is not covered by a Fastify schema. It is a small data-flow check on resolved scope: a read counts as validated only when the value flows, through casts, spreads into an object/array literal, or `const` aliases, into the first argument of a `safeParse`/`parse` call (also through `await`, optional chains, `??`/`||`/`&&` operands and ternary branches; known limits: the callee is not verified to be a schema, so `foo.parse(request.body)` counts, and control flow is not analysed, so a parse in a dead branch counts) (`JSON.parse`, `Date.parse` and similar decoders are not schema parses). Reads of the same property off the same `request` variable share that validation, nested closures included, while another route's `request` does not. It also allows a Fastify schema declared inline as a sibling argument to the handler in the same `.get`/`.post`/`.put`/`.patch`/`.delete(...)` call — including a named handler function passed by reference (matched by scope, so a same-named import is a different handler), and a quoted `"schema"` key. Neither sees a contract-derived schema built by a shared route factory (`registerEndpoint`, `createGenRoute`) — same blind spot the base ADR's alternatives section gives for a lint rule on schema/auth/limit generally — so those routes' existing reads are debt, not proof of a bug.

It is an `error` in `packages/config/eslint/service.js`, consumed by the three Fastify services (`services/{agent,reservations,users}`) and, via that module's `serviceBaseConfig`, by `packages/service-bootstrap`. It is deliberately **not** in the shared `base.js` preset: flat-config `files` globs resolve relative to each consuming package's own directory (CLAUDE.md), so a path glob inside a shared preset cannot tell a service's `src/` apart from an app's `src/` — only which preset a package imports can. Apps import `react.js` instead, which never reaches this rule, so `apps/hospitality`'s and `apps/rialto-web`'s client-side chat-stream code (which reads an unrelated `ChatStreamRequest.body` shape, never a Fastify request) is correctly out of scope; `apps/gen` is also client-side (its `.get`/`.post`/etc. calls are `@mbe/api-client` requests, not Fastify route registrations) and stays out too. The three `services/agent` hits are not gaps needing a human to add validation — they are false positives from the rule's limited visibility: `feedback.ts`'s `request.body` read picks a rate limiter in a `preHandler` run before the real handler's own `safeParse`; `gen-form-fill.ts`'s is a cast inside `onRunCost`, called only after `createGenRoute`'s schema already parsed the body; `mcp.ts`'s hands the raw body to the MCP SDK transport, which validates JSON-RPC itself. Existing violations (163 in `services/reservations`, 3 in `services/agent`) sit in each service's `eslint-suppressions.json`; counts only shrink.

## Links

- Helper: `packages/service-bootstrap/src/assert-route-contract.ts`
- Tests: `services/{users,reservations,agent}/src/route-contract.test.ts`
- Audit: `docs/evaluations/2026-12-13-fastify-api-practices.md`
