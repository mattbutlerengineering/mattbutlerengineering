---
id: ADR-011
title: Edge Routing Architecture
status: active
date: 2026-04-06
---

# ADR-011: Edge Routing Architecture

## Context

The platform serves multiple frontend apps (marketing, hospitality, rialto, gen) and a multi-service API backend from a single domain (`mattbutlerengineering.com`). We needed a routing layer that unifies these under one origin, handles security headers, and avoids stale content after deploys.

## Decision

A single **Cloudflare Worker** (`edge-router`) acts as the front door for all traffic. It routes requests by path prefix, using **Service Bindings** for static sites and **HTTP subrequests** for the API.

### Edge Topology Registry

Route prefixes, service bindings, cache classes, health paths, and deploy-KV keys
are all owned by a single config file:

```
infrastructure/worker/routes-config.json
```

The edge-router reads this config at module load time — no topology is hardcoded in
`edge-router.js`. A sync test (`routes-config.test.js`) fails when `wrangler.toml`
service bindings diverge from the config's `staticRoutes[*].binding` list.

### Routing Table

| Pattern          | Target                    | Mechanism                           |
| ---------------- | ------------------------- | ----------------------------------- |
| `/api/*`         | DigitalOcean App Platform | HTTP proxy to `API_ORIGIN`          |
| `/public/*`      | DigitalOcean App Platform | HTTP proxy to `API_ORIGIN`          |
| `/hospitality/*` | Hospitality Worker        | Service Binding (`env.HOSPITALITY`) |
| `/rialto/*`      | Rialto Worker             | Service Binding (`env.RIALTO`)      |
| `/gen/*`         | Gen Worker                | Service Binding (`env.GEN`)         |
| `/*`             | Marketing Worker          | Service Binding (`env.MARKETING`)   |
| `/health/system` | Edge router itself        | Aggregated health (see ADR-004)     |

All entries in this table are defined in `routes-config.json`; the table above is
derived documentation only. Edit the config file to add or change routes.

### Service Bindings for Static Sites

Static site Workers are called via `env.BINDING.fetch()`, which is an in-process function call that **bypasses the Cloudflare CDN entirely**. This eliminates stale HTML after deploys -- the critical problem that motivated this architecture.

The edge router strips path prefixes before forwarding (e.g., `/hospitality/foo` becomes `/foo` on the app Worker), because each app is built with a Vite `base` path but the Worker serves from root.

### HTTP Proxy for API

API requests are forwarded via standard `fetch()` to the DigitalOcean App Platform origin. The edge router:

- Preserves the original path (including `/api/` prefix).
- Sets `X-Forwarded-Host`, `X-Forwarded-For`, and `X-Request-ID` headers.
- Wraps the proxy in a **circuit breaker** (KV-backed state) that opens after repeated 5xx responses and returns a branded error page.

> **Amendment (2026-07-11, #3349):** The edge router previously injected feature
> flags from KV as an `X-Feature-Flags` header on every `/api/*` request and
> exposed a token-authed `/api/flags/*` admin CRUD (percentage-rollout evaluation
> plus a KV store) for editing them. That entire pipeline has been deleted. The
> service-side flag stack it fed was already torn down (#2085 inlined it, #2926
> removed the ghost package), leaving the header with **zero consumers** across
> `services/` and `apps/`. Removing it reclaims a hot-path KV read on every API
> request and eliminates a divergent edge error shape. The `X-Feature-Flags` name
> is preserved in this note for historical context only; it is no longer emitted.

> **Amendment (2026-08-24, `docs/fixes/public-ingress-never-applied/`):** origin
> path prefixes are now owned by `routes-config.json`'s **`originRoutes`** key,
> and `/public/*` proxies to `API_ORIGIN` alongside `/api/*`. This closes a
> standing violation of this ADR's own "no topology is hardcoded in
> `edge-router.js`" rule: the origin branch tested a literal
> `startsWith("/api/")`, which is why the public booking-widget and
> guest-self-service surface (`/public/v1/**`) died at the edge — measured
> 2026-08-24, `GET https://mattbutlerengineering.com/public/v1/venues/x`
> answered `200 text/html`, the marketing SPA, and never left Cloudflare. The
> shipped `apps/hospitality` bundle is built with `VITE_API_URL` set to the
> apex, so the edge is in the path for every real guest request.
>
> `originRoutes` and `staticRoutes` deliberately keep **separate matchers**.
> An `originRoutes` prefix is a path segment on a shared origin: matched
> **exact-or-slash** (`path === prefix || path.startsWith(prefix + "/")`, on
> `url.pathname` only, case-sensitive) and forwarded verbatim for DO ingress to
> re-match under `preservePathPrefix: true`. Order carries no meaning — the
> branch is one boolean, so the array is a set and no entry can shadow another.
> A `staticRoutes` prefix is a mount point: stripped before forwarding, ordered
> first-match-wins, and total (it ends in a catch-all). Converging them would
> change what `/hospitality-anything` returns today and is a recorded non-goal.
>
> The edge is one of **two gates in series**. The DO app spec's ingress rules
> are the other, and `infrastructure/pulumi/ingress-coverage.test.ts` now
> asserts every served prefix is covered on both sides — reading only the DO
> side is what let this gate hide.

> **Amendment (2026-10-12, #6379):** the "returns a branded error page" behaviour
> applies to **page routes only** (the static-site Service Bindings). Origin
> routes (`/api`, `/public`) follow ADR-008 Problem Details: an origin 5xx that
> is already `application/problem+json` passes through with its body intact,
> and any other origin 5xx, an unreachable origin, or an open circuit is
> answered with a synthesized `application/problem+json` response (503 for
> unreachable and open). Branded HTML is never returned for an origin route.
>
> The circuit breaker is now keyed **per service**, not once for the whole
> origin: `circuit-breaker:users` (`/api/v1/users`), `circuit-breaker:agent`
> (`/api/gen`) and `circuit-breaker:reservations` (every other origin route),
> mirroring the DO ingress order. One service's 5xx no longer opens the circuit
> for the other two. Thresholds are unchanged (3 failures, 30s open window).
> `proxyToOrigin` in `infrastructure/worker/origin-proxy.js` owns the breaker
> state, KV, forwarded headers and error rendering.

### Security Headers

Every static site response receives security headers injected by the edge router:

- `Strict-Transport-Security` (HSTS with `includeSubDomains`)
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Content-Security-Policy` with a **per-request nonce** for `script-src` and `style-src` (replaces `unsafe-inline`; #15758)
- `Referrer-Policy`, `Permissions-Policy`

HTML responses are processed by `HTMLRewriter` to inject the nonce into all `<script>` and `<style>` tags, allowing Vite-generated inline scripts and any remaining `<style>` elements to execute under the nonce-based CSP. Style attributes are not covered by a nonce: they are classes, or React `style={}` props applied through CSSOM.

### Cache Policy

- Hashed assets (`/assets/*` with content hashes): `public, max-age=31536000, immutable`.
- HTML documents: `public, max-age=0, must-revalidate`.
- API responses: passed through unmodified.

### Additional Edge Behaviors

- **Rate limiting**: Per-IP, per-path rate limits backed by KV.
- **www redirect**: `www.mattbutlerengineering.com` -> 301 to bare domain.
- **Legacy redirects**: `/dashboard/*` -> `/hospitality/*`.
- **Source map blocking**: `.map` files return 404 (defense in depth; maps are uploaded to Sentry and deleted from dist).
- **Trailing-slash normalization**: SPA prefixes (`/rialto`, `/hospitality`, `/gen`) redirect to trailing-slash versions to prevent React Router confusion.

## Consequences

**Benefits:**

- **No stale deploys**: Service Bindings skip the CDN cache, so HTML is always fresh. This was the primary driver for this architecture.
- **Single domain**: All apps and APIs share one origin, avoiding CORS complexity and cookie domain issues.
- **Centralized security**: Security headers are applied once at the edge, not duplicated across each app's build configuration.
- **Circuit breaker**: API outages produce a branded error page instead of raw connection errors.

**Trade-offs:**

- The edge router is a single point of failure for all traffic. Mitigated by Cloudflare Workers' global distribution and automatic failover.
- Adding a new static site requires: create the Worker, add a Service Binding in `wrangler.toml`, and add one entry to `routes-config.json`. The sync test catches any drift between the config and `wrangler.toml`.
- The HTTP proxy to DigitalOcean means API latency includes the extra hop from Cloudflare's nearest PoP to the DO region. Acceptable because the DO API region is chosen for database proximity, not client proximity.

## Alternatives Considered

### Cloudflare Pages with `_redirects` / `_headers`

Rejected because Pages does not support Service Bindings between multiple apps on the same domain, and its CDN cache requires purge-on-deploy to avoid stale HTML.

### Nginx reverse proxy on the API server

Rejected because it does not solve the static site routing problem and loses Cloudflare's global edge network for static content.

### Separate subdomains per app (`hospitality.mattbutlerengineering.com`)

Rejected because it introduces CORS configuration for API calls, complicates cookie sharing, and requires separate TLS certificates or a wildcard cert. A single domain with path-based routing is operationally simpler.

### Cloudflare CDN cache with purge-on-deploy

Rejected as the primary strategy because cache purge is eventually consistent -- users can still see stale HTML for seconds to minutes after a deploy. Service Bindings provide instant consistency.
