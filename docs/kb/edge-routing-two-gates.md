---
summary: New API prefix returns HTML 200 or 404 unless listed in both routes-config.json originRoutes and Pulumi DO ingress.
sources: infrastructure/worker/routes-config.json, infrastructure/worker/origin-proxy.js, infrastructure/pulumi/ingress-coverage.test.ts, docs/adr/ADR-011-edge-routing-architecture.md
verified: ab0bf47c91e879f1abac41aa0b4e466a82fdd714
related:
---

# Edge Routing: Two Gates in Series

- Guest requests from `apps/hospitality` hit the apex domain (`VITE_API_URL`) and pass **two gates in series**: Cloudflare Worker `edge-router` (`infrastructure/worker/routes-config.json` `originRoutes`) and DigitalOcean App Platform ingress (`infrastructure/pulumi/index.ts`).
- Missing a prefix at the Worker silently falls through to the marketing catch-all and returns `200 text/html` (measured on `/public/v1/venues/x`, 2026-08-24). Missing it at DO falls through to `users-api` and returns Fastify 404. `infrastructure/pulumi/ingress-coverage.test.ts` guards both sides by reading real route source files.

## Separate matchers (`originRoutes` vs `staticRoutes`)

- `originRoutes` (`/api`, `/public`) match exact-or-slash, case-sensitively on `url.pathname`, and forward verbatim (order irrelevant). `origin-proxy.js` strips inbound `X-Feature-Flags` (#3349) and enforces per-service KV circuit breakers (`users`, `agent`, `reservations`), mirroring DO ingress order. Breaker state is cached in memory per isolate for 10s (#14055), so a trip made elsewhere applies late.
- Origin 5xx/unreachable/open-circuit responses return `application/problem+json` (ADR-008); pre-existing `problem+json` 5xx bodies pass through untouched. Branded HTML error pages apply only to static-site routes.
- Static-site HTML carries the edge CSP: per-request nonce on `script-src` and `style-src`, no `'unsafe-inline'` (ADR-011, #15758).
- `staticRoutes` (`/hospitality`, `/rialto`, `/gen`, catch-all `""`) match first-match-wins and strip the prefix before forwarding over **Service Bindings** (bypassing CDN cache; Cloudflare Pages was rejected because cached HTML references dead bundle hashes after deploys).
- `shellRoutes` (`/_shell`, `/_nav`, ADR-084) are matched before `staticRoutes` and kept apart so health checks do not require those Workers. Their bindings exist only when the Pulumi `shellWorkers` config is set.
