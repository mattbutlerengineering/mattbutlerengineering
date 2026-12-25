---
id: ADR-081
title: Read-Only Code Mode Alongside Narrow MCP, and CLI-First Developer Tooling
status: active
date: "2026-12-24"
---

# ADR-081: Read-Only Code Mode Alongside Narrow MCP, and CLI-First Developer Tooling

## Context

Under [`PRODUCT.md`](../../PRODUCT.md), hospitality work is ranked by what a venue operator or guest feels, with **no new paid infrastructure**, no Auth0 changes, and no destructive schema migrations. This repository has two distinct MCP surfaces with different trade-offs (documented in [2026-12-24-code-mode-and-mcp-alternatives.md](../evaluations/2026-12-24-code-mode-and-mcp-alternatives.md)):

1. **Product runtime (`services/agent`):**
   - `POST /api/gen/mcp` ([`mcp.ts`](../../services/agent/src/routes/mcp.ts), [ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md)) serves 6 read tools and 3 two-step HMAC-confirmed write tools over `@modelcontextprotocol/server@2.5.0`, scoped by the caller's personal access token (PAT).
   - `POST /api/gen/agent` uses [ADR-051](ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md) grouped tool loading (`load_tools`, 12 groups) and already includes a feature-flagged Tier 2 read-only QuickJS WASM Code Mode tool (`run_venue_query`, `#12948`, gated by `BOT_CODE_MODE_ENABLED=false`) built on [`QuickJsSandboxRunner`](../../services/agent/src/services/code-sandbox-runner.ts) and [`VenueReadSdk`](../../services/agent/src/services/venue-read-sdk.ts).
   - Compound cross-domain queries (_"Which VIPs arriving after 7 have allergies or unpaid deposits, and which patio tables are free?"_) still require sequential round-trips over MCP, and no ADR codifies the Code Mode sandbox security invariants alongside `ADR-052`.
2. **Developer tooling ([`.mcp.json`](../../.mcp.json) + `.claude/skills/`):**
   - `.mcp.json` runs `@sentry/mcp-server@4.8.0` and `@playwright/mcp@0.0.87`.
   - Unattended `/sentry-triage` already bypasses MCP via direct REST (`triage.mjs`) because OAuth-backed MCP auth repeatedly expired, and the global `github` MCP plugin duplicates `gh` CLI + `packages/gh-client`.
   - `@playwright/mcp` pushes tool schemas and page accessibility trees directly into coding-agent context windows, whereas `@playwright/cli` keeps state on disk and returns concise stdout.

## Decision

### 1. Product Runtime — Hybrid Narrow MCP + Read-Only Code Mode

- **Keep narrow MCP and two-step writes unchanged.** [ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md) remains in force for typed tools, PII projection (R4), `mcpResult` boundary escaping (R1), T8 snapshots, and two-step HMAC-confirmed writes (Z3/Z4, `PAT_WRITE_ROUTES` Z5). **Write operations are never permitted inside a code sandbox.**
- **Codify mandatory invariants for `CodeSandboxRunner` (`run_venue_query`).** Any Code Mode tool exposed in staff chat or over MCP must enforce:
  - Read-only typed SDK (`VenueReadSdk`: 9 domains, 15 methods; zero mutating methods).
  - Caller JWT or PAT forwarded verbatim to `reservations-api` so [ADR-020](ADR-020-hybrid-role-venue-authorization.md) role checks and [ADR-026](ADR-026-postgres-rls-venue-backstop.md) Postgres RLS remain authoritative.
  - Hard-capped `WebAssembly.Memory` (`≤ 16 MB`), wall-clock timeout (`≤ 1,000 ms`), concurrency semaphore (`≤ 3` on `apps-s-1vcpu-0.5gb`), and upstream API subrequest cap (`≤ 6` calls/run).
  - Zero network, filesystem, environment, or Node.js globals inside the sandbox.
  - PII projection before data enters the sandbox and `mcpResult` random-boundary output escaping capped at `16 KB` UTF-8.
- **Expose opt-in `run_venue_query` on `POST /api/gen/mcp` behind `MCP_CODE_MODE_ENABLED` (default `false`).** Reuse `QuickJsSandboxRunner`, `createVenueReadSdk`, and `formatCodeModeOutput` with a strict `{ venueId, code }` input schema (`additionalProperties: false`), `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`, and T8 conformance snapshot coverage once enabled.
- **Preserve the `CodeSandboxRunner` seam for Cloudflare Dynamic Workers (`worker_loaders`).** Do not add new paid infrastructure; retain the interface so execution can offload to Cloudflare V8 isolates if DO `agent-api` 512 MB RAM pressure or concurrent queueing exceeds SLA.

### 2. Developer Tooling — CLI + Agent Skills First

- **Default to local CLIs + `SKILL.md` runbooks** for coding-agent integrations rather than adding persistent MCP servers.
- **Trial `@playwright/cli` (`playwright-cli`)** alongside a skill against `/site-audit` and `packages/ui-quality-capture` during the `#13267` session token audit. Retire `@playwright/mcp@0.0.87` from `.mcp.json` once parity and token savings are confirmed.
- **Keep `@sentry/mcp-server@4.8.0` interactive-only.** Unattended `/sentry-triage` stays on direct REST (`triage.mjs` + `SENTRY_ACCESS_TOKEN`) so MCP OAuth expiry never blocks automated loops.
- **Retire the redundant global `github` MCP plugin** in favor of `gh` CLI and `packages/gh-client`.

### 3. Watchlist / Re-Evaluation Triggers

- **WebMCP (`navigator.modelContext`):** Revisit for `apps/hospitality` public booking (`/book/:slug`) once browser support advances beyond experimental flags.
- **Cloudflare `worker_loaders`:** Revisit offloading from QuickJS WASM if DO `agent-api` RSS headroom or semaphore wait times breach operational targets.

## Consequences

- External MCP clients gain a single-turn path for compound venue analytics without proliferating endpoint-shaped tools or weakening write safety.
- With `MCP_CODE_MODE_ENABLED` defaulting to `false`, existing `mcp-conformance.test.ts` snapshots and production behavior remain completely unchanged until Slice 1 and Slice 2 eval gates pass.
- Running QuickJS WASM in-process avoids a cross-cloud hop and keeps tests 100% local in Vitest, at the cost of a bounded 3-slot concurrency limit (≤48 MB peak WASM heap).
- Moving developer browser automation toward `@playwright/cli` trims persistent context overhead for coding agents while keeping [check-mcp-servers.mjs](../../scripts/check-mcp-servers.mjs) and [check-mcp-json-wiring-documented.mjs](../../scripts/check-mcp-json-wiring-documented.mjs) green.
- Proposed changes to `.mcp.json`, user-global plugin settings, and `MCP_CODE_MODE_ENABLED` defaults require explicit Owner approval per slice before editing runtime or config files.

## Alternatives Considered

- **Replace MCP with Code Mode including writes:** Rejected. Violates `ADR-052` Z3/Z4 (two-step confirmation cannot be delegated to model-generated control flow) and expands prompt-injection blast radius.
- **Adopt Anthropic Programmatic Tool Calling (PTC) as primary:** Rejected. Couples execution to Anthropic's API and breaks our provider-neutral Gemini fallback (`GEN_PROVIDER=google`, `ADR-051`).
- **Replace MCP with UTCP:** Rejected for the product surface. Lacks native support across major MCP clients (Claude, Cursor, VS Code, ChatGPT) and bypasses centralized R1/R4/Z3 middleware.
- **Adopt GraphQL or auto-generated OpenAPI tools:** Rejected. Duplicates our Fastify + `defineEndpoint` + OpenAPI stack and reproduces the 1-tool-per-endpoint anti-pattern rejected by `ADR-052`.
- **Use hosted microVMs (E2B, Modal, Fly Firecracker) or Python interpreters (Monty, Starlark):** Rejected. MicroVMs violate `PRODUCT.md` guardrail #1 (no new paid infra); Python-focused interpreters add unnecessary language/FFI friction compared to QuickJS WASM in a TypeScript monorepo.

## Rollout Status

Tracked in `#13712` (Owner sign-off: `#13709`, `ready-for-human`):

1. **Slice 1 — Opt-in `run_venue_query` on `POST /api/gen/mcp` (`services/agent`, `#13707` — merged via PR `#13717`):**
   - Wired `MCP_CODE_MODE_ENABLED` (default `false`) into [`services/agent/src/routes/mcp.ts`](../../services/agent/src/routes/mcp.ts) to register `run_venue_query` (both read-only and write-scoped tokens) reusing `QuickJsSandboxRunner`, `createVenueReadSdk`, and `formatCodeModeOutput`.
   - Covered strict schema, annotations, cross-venue RLS refusal, timeout/memory/subrequest caps, PII omission, and `mcpResult` prompt-injection escaping while keeping the existing `mcp-conformance.test.ts.snap` untouched.
2. **Slice 2 — Compound-query eval gate (`services/agent/evals/chat/` and `evals/mcp/`, `#13710` — merged via PR `#13738`):**
   - Added offline compound-query and adversarial Code Mode eval cases comparing `BOT_CODE_MODE_ENABLED=true` vs grouped tools on turns, tokens, latency, and accuracy. Live baseline sign-off and flag-default decision remain in `#13709` (`ready-for-human`).
3. **Slice 3 — Developer tooling trial (`.mcp.json` & `.claude/skills/`, `#13708` — merged via PR `#13740`; `#13711` deferred):**
   - Benchmarked bundled `playwright-core` `cli-client` vs `@playwright/mcp@0.0.87` in [2026-12-24-code-mode-and-mcp-alternatives.md](../evaluations/2026-12-24-code-mode-and-mcp-alternatives.md#playwright-cli-vs-mcp-benchmark) (**NO-GO** verdict for retiring `@playwright/mcp@0.0.87` until standalone `@playwright/cli` is pinned, Chromium revisions match offline, a live `/site-audit` sweep succeeds, and a CLI pin guard exists). `#13711` is closed as `deferred`.
4. **Follow-up — Key-based working memory handles (`services/agent`, `#13719` — closed):**
   - Tracked opaque handle refs complementing `recentEntities` alongside Code Mode.

## Links

- Evaluation: [2026-12-24-code-mode-and-mcp-alternatives.md](../evaluations/2026-12-24-code-mode-and-mcp-alternatives.md)
- Related ADRs: [ADR-020](ADR-020-hybrid-role-venue-authorization.md), [ADR-026](ADR-026-postgres-rls-venue-backstop.md), [ADR-051](ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md), [ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md), [ADR-053](ADR-053-oauth-21-for-mcp-is-deferred-until-a-public-client-exists.md)
- Architecture research: [agent-to-bot-architecture.md](../research/agent-to-bot-architecture.md)
- Runtime sources: [mcp.ts](../../services/agent/src/routes/mcp.ts), [gen-agent-code-mode.ts](../../services/agent/src/routes/gen-agent-code-mode.ts), [code-sandbox-runner.ts](../../services/agent/src/services/code-sandbox-runner.ts), [venue-read-sdk.ts](../../services/agent/src/services/venue-read-sdk.ts), [mcp-conformance.test.ts](../../services/agent/src/routes/mcp-conformance.test.ts)
- Tooling & gates: [.mcp.json](../../.mcp.json), [ai-tooling-audit.md](../ai-tooling-audit.md), [mcp-and-observability.md](../claude-reference/mcp-and-observability.md), [check-mcp-servers.mjs](../../scripts/check-mcp-servers.mjs), [check-mcp-json-wiring-documented.mjs](../../scripts/check-mcp-json-wiring-documented.mjs)
