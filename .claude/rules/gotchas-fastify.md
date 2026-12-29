---
paths:
  - "services/**/src/**"
  - "packages/service-bootstrap/**"
---

# Gotchas — Fastify / rate limiting

Path-scoped sibling of [gotchas.md](./gotchas.md#fastify--rate-limiting).

- **A route-level `config.rateLimit` REPLACES the global limiter for that route** (100/min per address, 600/min per signed-in person). With `hook: "preHandler"`, schema-validation 400s and `requireAuth` 401s answer before any limiter, leaving the route unbounded (#4492 → #4499). Detect with a live probe: compare `x-ratelimit-*` headers against a sibling route.
- **`@fastify/rate-limit` runs at most ONE limiter per request** (`rateLimitRan` flag), so a second hook is silently skipped. For a per-identity cap, declare no `config.rateLimit` and enforce by hand in a preHandler after `requireAuth` with `fastify.createRateLimit(opts)`, replying 429 on `isExceeded` (narrow on `isAllowed` first).

- **A PR that changes the chat system prompt, a tool definition or schema, or the model id must show the chat eval run** (#11914): `pnpm --dir services/agent eval:chat --live` (trigger list: `services/agent/evals/chat/trigger-paths.json`).
