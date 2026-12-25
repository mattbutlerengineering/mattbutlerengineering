# Code Mode and Alternatives to MCP — December 2026

Evaluation of **Code Mode** (programmatic tool calling inside a sandbox) and broader alternatives to the Model Context Protocol (MCP) across both MCP surfaces in this monorepo:

1. **Product runtime:** `services/agent` (`POST /api/gen/mcp` and `POST /api/gen/agent`) serving hospitality venues and guests.
2. **Developer tooling:** `.mcp.json` and `.claude/skills/` used by coding agents working on this repo.

**Verdict:** Do not replace MCP wholesale on the product surface; pair narrow, `ADR-052`-compliant MCP tools and two-step confirmed writes with **opt-in read-only Code Mode** (`run_venue_query`, merged on both staff chat and `POST /api/gen/mcp` via `#13707` / PR `#13717`, gated `false` pending `#13709` live eval sign-off). On the developer-tooling surface, default to **CLI + Agent Skills** over MCP — however, the empirical `#13708` benchmark below returned **NO-GO** for retiring `@playwright/mcp@0.0.87` right now, so `#13711` is closed as `deferred` until standalone `@playwright/cli` is pinned, Chromium revisions match offline, a live `/site-audit` sweep succeeds, and a CLI pin guard exists. Keep `@sentry/mcp-server@4.8.0` interactive-only, and retire the redundant global `github` MCP plugin. See [ADR-081](../adr/ADR-081-read-only-code-mode-alongside-narrow-mcp-and-cli-first-dev-tooling.md).

## Current State

| Surface               | Implementation                                                                                                                                                                                     | Status / Measured Bounds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Gaps                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Product MCP**       | [`services/agent/src/routes/mcp.ts`](../../services/agent/src/routes/mcp.ts) (`POST /api/gen/mcp`, [ADR-052](../adr/ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md)) | `@modelcontextprotocol/server@2.5.0` (spec 2026-07-28 + stateless 2025-11-25 fallback), PAT-scoped. 6 read tools (`list_venues`, `check_availability`, `explain_availability`, `lookup_reservation`, `search_guests`, `list_today_reservations`; ceiling **5,617 chars**) + 3 two-step HMAC-confirmed write tools (`modify_reservation`, `pause_tables`, `resume_tables`; ceiling **9,644 chars**). Enforced by [`mcp-conformance.test.ts`](../../services/agent/src/routes/mcp-conformance.test.ts) (T8 snapshot), `mcpResult` boundary escaping (R1), `mcp-project.ts` PII projection (R4), and `PAT_WRITE_ROUTES` (Z5). Opt-in `run_venue_query` added via `#13707` / PR `#13717` (`MCP_CODE_MODE_ENABLED=false`). | Live A/B eval baseline and production flag-default decision remain open in `#13709`.                                                                                                                                                                                                                                                              |
| **In-App Staff Chat** | [`services/agent/src/routes/gen-agent.ts`](../../services/agent/src/routes/gen-agent.ts) + [`gen-agent-code-mode.ts`](../../services/agent/src/routes/gen-agent-code-mode.ts)                      | Tier 2 read-only QuickJS WASM Code Mode (`run_venue_query`, `#12948`) behind `BOT_CODE_MODE_ENABLED` (default `false`). Uses [`QuickJsSandboxRunner`](../../services/agent/src/services/code-sandbox-runner.ts) (**16 MB** hard-capped `WebAssembly.Memory`, **1,000 ms** wall timeout, concurrency semaphore **3**, zero net/fs/Node globals) and [`VenueReadSdk`](../../services/agent/src/services/venue-read-sdk.ts) (**9** read-only domains, **15** methods, max **6** subrequests, PII projection, **16 KB** output cap with `mcpResult` escaping). Offline compound-query eval cases added via `#13710` / PR `#13738`.                                                                                        | Live A/B baseline comparing Code Mode vs grouped tools remains open in `#13709`.                                                                                                                                                                                                                                                                  |
| **Developer Tooling** | [`.mcp.json`](../../.mcp.json) + [`.claude/skills/`](../../.claude/skills/sentry-triage/scripts/triage.mjs) + [`docs/ai-tooling-audit.md`](../ai-tooling-audit.md)                                 | Trimmed in `#11000` to 2 exact-pinned servers: `@sentry/mcp-server@4.8.0` and `@playwright/mcp@0.0.87`. `semgrep` runs via CLI; Langfuse runs via SDK/API. [`.claude/skills/sentry-triage/scripts/triage.mjs`](../../.claude/skills/sentry-triage/scripts/triage.mjs) calls the Sentry REST API directly.                                                                                                                                                                                                                                                                                                                                                                                                             | Global `github` MCP plugin remains installed (redundant with `gh` CLI + `packages/gh-client`). [`.claude/improvement-loop/log.md`](../../.claude/improvement-loop/log.md) records repeated `mcp__sentry__whoami` `"Authorization Expired"` skips in unattended runs. `@playwright/mcp` loads schemas and snapshots into context (`#13708` below). |

## Code Mode Deep Dive (5 Execution Variants)

Code Mode replaces N discrete tool-call round-trips and verbose JSON schemas with a compact typed interface (or `search()` + `execute()` pair) where the model writes short code executed in an isolated sandbox. Intermediate payloads stay inside the sandbox; only the filtered final result returns to the model context.

| Variant                                                                 | How It Works                                                                                                                                                                             | Startup / Footprint                                      | Fit With Our Stack & [`PRODUCT.md`](../../PRODUCT.md)                                                                                                                                                       | Verdict                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **1. QuickJS WASM (`quickjs-emscripten`)**                              | Runs model-generated async JS in a WebAssembly-compiled ES2023 interpreter inside `services/agent`.                                                                                      | ~10–25 ms cold WASM init; capped at 3 × 16 MB in-process | Already implemented in [`code-sandbox-runner.ts`](../../services/agent/src/services/code-sandbox-runner.ts). Zero new paid infra, zero cross-cloud RTT to DO `reservations-api`, 100% local Vitest testing. | **Adopt now** (primary runtime behind `CodeSandboxRunner` interface). |
| **2. Cloudflare Code Mode (`@cloudflare/codemode` + `worker_loaders`)** | Dynamic Worker V8 isolates exposing `search()` and `execute()` over OpenAPI or MCP connectors (compresses 2,500+ endpoints from 250k–1.17M tokens to ~1,000 tokens per Cloudflare docs). | <5 ms isolate boot; ~2–5 MB/isolate; **0 MB on DO RAM**  | Reuses already-deployed Cloudflare Workers (`infrastructure/worker/`). Adds cross-cloud hop from DO `agent-api` to CF edge unless running at edge directly.                                                 | **Keep as adapter seam** (`CodeSandboxRunner`, deferred in `#13720`). |
| **3. Anthropic Programmatic Tool Calling (PTC)**                        | Provider-managed Python sandbox orchestrated by the Claude API alongside `defer_loading` tool search.                                                                                    | Managed by Anthropic API                                 | Saves 37–98% input tokens on multi-tool workflows per Anthropic benchmarks, but **locks out our Gemini fallback** (`GEN_PROVIDER=google`).                                                                  | **Reject as primary** (preserve provider neutrality per ADR-051).     |
| **4. Restricted Language Interpreters (Pydantic Monty, Starlark, CEL)** | Deny-by-default Rust Python bytecode interpreter (Monty) or non-Turing-complete dialect (`starlark-rust`, CEL).                                                                          | <1 ms startup; tiny RAM                                  | Strong security ergonomics for Python-first stacks; weaker DX/ecosystem fit and extra build/FFI complexity in a TypeScript/Node monorepo compared to QuickJS WASM.                                          | **Reject** (QuickJS matches our JS/TS types and Node runtime).        |
| **5. Cloud MicroVMs / Containers (E2B, Modal, Firecracker)**            | Dedicated microVM per execution with full OS, filesystem, and arbitrary package install.                                                                                                 | 100 ms–1.5 s cold start; high ops/billing footprint      | Overkill for read-only API joins/filtering; introduces a new billed service and violates [`PRODUCT.md`](../../PRODUCT.md) guardrail #1.                                                                     | **Reject** (violates no-new-paid-infra guardrail).                    |

## Alternatives to MCP (7 Paradigms)

Beyond Code Mode, seven architectural alternatives compete with or complement MCP depending on whether the caller is a local coding agent, a browser agent, or an external multi-tenant client:

### 1. CLI + Agent Skills (`SKILL.md`)

- **Mechanism:** Agents invoke composable local CLI binaries through a shell, guided by progressive-disclosure Markdown runbooks (`SKILL.md`). Large state and artifacts stay on disk rather than entering context.
- **Concrete repo comparisons:**
  - **`@playwright/cli` vs `@playwright/mcp@0.0.87`:** `@playwright/mcp` loads tool schemas and streams accessibility trees into prompt context on every turn. `@playwright/cli` executes shell commands, writes snapshots/artifacts to disk, and returns concise stdout—see the empirical `#13708` benchmark below.
  - **`gh` CLI vs global `github` MCP plugin:** `gh` CLI (plus `packages/gh-client`) avoids duplicate tool definitions and already powers repo workflows.
  - **Direct REST ([`triage.mjs`](../../.claude/skills/sentry-triage/scripts/triage.mjs)) vs `@sentry/mcp-server@4.8.0`:** Unattended `/sentry-triage` already uses REST + `SENTRY_ACCESS_TOKEN` so MCP OAuth expiry never blocks the loop. Keep `@sentry/mcp-server` only for interactive human debugging where token-shaped summaries beat raw REST JSON dumps.
- **Where it fails:** Requires shell execution on the host; unsuitable for external, multi-tenant SaaS clients connecting to `POST /api/gen/mcp`.

### 2. Tool Search / Deferred Tool Loading / MCP Gateways

- **Mechanism:** Load only a registry index initially and inject full tool schemas on demand (Anthropic `defer_loading`; our provider-neutral `ADR-051` `load_tools` with 12 groups).
- **Evidence & trade-offs:** Anthropic reports ~85% input-token savings on large tool catalogs. Independent testing by Arcade.dev across 4,027 SaaS tools measured **64% (BM25)** and **56% (Regex)** top-K retrieval accuracy. Crucially, deferred loading reduces **schema** bloat but does **not** eliminate sequential multi-turn round-trips or intermediate payload piling.

### 3. UTCP (Universal Tool Calling Protocol)

- **Mechanism:** Publishes a lightweight JSON manual describing native HTTP, gRPC, WebSocket, or CLI endpoints so agents call upstream services directly without a proxy MCP server ("no wrapper tax").
- **Why rejected for our product surface:** Major MCP clients (Claude, Cursor, VS Code, ChatGPT) do not natively speak UTCP, and bypassing the MCP server loses centralized `mcpResult` random-boundary escaping (R1), `mcp-project.ts` PII projection (R4), and two-step HMAC confirmation (Z3/Z4).

### 4. WebMCP (`navigator.modelContext` / `<form toolname="...">`)

- **Mechanism:** Browser-native W3C/Chromium draft allowing web pages to register client-side tools declaratively in HTML or imperatively in JS so browser agents interact with UI state directly instead of scraping the DOM.
- **Fit:** Not a backend MCP replacement. Worth tracking for `apps/hospitality` public booking (`/book/:slug`) once browser support stabilizes beyond experimental flags (deferred in `#13718`).

### 5. Declarative Query APIs (GraphQL, SQL-over-API, OpenAPI Direct / GPT Actions)

- **OpenAPI direct / GPT Actions:** Auto-generating one tool per REST endpoint reproduces the anti-pattern explicitly rejected in [ADR-052](../adr/ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md) (inflates tool count, pushes orchestration onto the model).
- **GraphQL:** Eliminates over-fetching without arbitrary code execution, but duplicates our Fastify + `defineEndpoint` + OpenAPI stack (evaluated in [trpc-vs-define-endpoint.md](./trpc-vs-define-endpoint.md)) and still cannot perform ad-hoc loops, joins, or client-side aggregation across domains.

### 6. Key-Based / Handle-Based Working Memory

- **Mechanism:** Runtime stores heavy tool responses out of band under opaque handles (e.g., `ref_data_1`) passed between subsequent calls so payloads stay out of context without running generated code.
- **Fit:** Safe, low-risk complement to `recentEntities` (already planned in [`agent-to-bot-architecture.md`](../research/agent-to-bot-architecture.md); `#13719`), less expressive than Code Mode for compound filtering and cross-domain joins.

### 7. A2A (Agent-to-Agent)

- **Mechanism:** Horizontal protocol for delegating tasks between opaque, autonomous agents across organizational boundaries.
- **Fit:** Complementary to tool/data protocols, not a replacement for MCP or Code Mode.

## Comparison Matrix

| Approach                           | Schema / Context Cost                     | Multi-Step Round-Trips   | Write / Security Model                             | Infrastructure Delta | Best Surface Here                                          |
| ---------------------------------- | ----------------------------------------- | ------------------------ | -------------------------------------------------- | -------------------- | ---------------------------------------------------------- |
| **Narrow MCP (ADR-052)**           | Low–moderate (5.6–9.6 KB pinned)          | N sequential turns       | Enforced: R1, R4, Z1–Z5, T8 snapshot               | None                 | External clients + confirmed writes                        |
| **Code Mode — QuickJS WASM**       | Very low (compact `.d.ts` + filtered out) | **1 LLM turn**           | Read-only SDK + 16 MB/1s/6-call caps + R1 escaping | None                 | Compound queries in staff chat & opt-in MCP                |
| **Code Mode — CF Dynamic Workers** | Very low (~1k tokens for 2.5k endpoints)  | **1 LLM turn**           | Capability-bound V8 isolate, 0 MB DO RAM           | None (existing CF)   | Future offload behind `CodeSandboxRunner` (`#13720`)       |
| **CLI + Agent Skills**             | **Minimal** (pay-as-you-go + disk state)  | Flexible (pipes/scripts) | Relies on host shell isolation                     | None                 | **Local coding agents** (`@playwright/cli`, `gh`, scripts) |
| **Tool Search / `load_tools`**     | Low (~85% savings on big catalogs)        | N sequential turns       | Same as underlying tools                           | None                 | Staff chat 12-group catalog (ADR-051)                      |
| **UTCP**                           | Low–moderate                              | N direct calls           | Loses centralized R1/R4/Z3 middleware              | None                 | Rejected for product surface                               |
| **WebMCP**                         | Low (browser-scoped)                      | Client-side turn         | Runs in active user tab                            | None                 | Watchlist for `/book/:slug` (`#13718`)                     |
| **GraphQL / OpenAPI Direct**       | Moderate (GraphQL) / High (OpenAPI)       | 1 (GraphQL) / N (REST)   | Duplicates Fastify + `defineEndpoint` contract     | New schema layer     | Rejected                                                   |
| **Key-Based Working Memory**       | Low for intermediate payloads             | N sequential turns       | Zero code execution surface                        | Small runtime store  | Complement to `recentEntities` (`#13719`)                  |
| **A2A**                            | Task-envelope only                        | Delegated                | Cross-agent auth boundary                          | New agent protocol   | Out of scope (orthogonal)                                  |

## Verdict & Recommendations

1. **Product runtime (`services/agent`) — Hybrid Narrow MCP + Read-Only Code Mode:**
   - Keep `ADR-052` narrow typed tools and two-step HMAC-confirmed write tools as the authoritative external surface. **Never permit writes inside a code sandbox.**
   - Codify the `QuickJsSandboxRunner` + `VenueReadSdk` invariants in [ADR-081](../adr/ADR-081-read-only-code-mode-alongside-narrow-mcp-and-cli-first-dev-tooling.md). Opt-in `run_venue_query` on `POST /api/gen/mcp` landed via `#13707` / PR `#13717` (`MCP_CODE_MODE_ENABLED=false`), and offline compound-query eval cases landed via `#13710` / PR `#13738`.
   - Complete the live A/B eval baseline before flipping `BOT_CODE_MODE_ENABLED` or `MCP_CODE_MODE_ENABLED` on by default (`#13709`).
   - Retain `CodeSandboxRunner` as the seam for Cloudflare Dynamic Workers (`worker_loaders`) offload (`#13720`).
2. **Developer tooling (`.mcp.json` / `.claude/skills/`) — CLI + Agent Skills First (with empirical gate):**
   - Keep `@playwright/mcp@0.0.87` in `.mcp.json` for now per the **NO-GO** verdict from `#13708` below; `#13711` is closed as `deferred` until its 3 unblock conditions are met.
   - Keep `@sentry/mcp-server@4.8.0` for interactive human debugging only; keep unattended `/sentry-triage` on direct REST (`triage.mjs`).
   - Retire the redundant global `github` MCP plugin in favor of `gh` CLI and `packages/gh-client` (`#13709`).
3. **Watchlist:** Track **WebMCP** (`#13718`) for `/book/:slug` once past experimental browser flags.

## Playwright CLI vs MCP Benchmark

Benchmark for `#13708` (2026-12-25): should Part 4/4 (`#13711`) retire `@playwright/mcp@0.0.87` from `.mcp.json` in favor of `@playwright/cli` (`playwright-cli`)?

**Verdict: NO-GO for retiring `@playwright/mcp@0.0.87` in `#13711` right now.** Keep `.mcp.json` unchanged and defer `#13711` until the standalone `@playwright/cli` package (currently `0.1.27` on npm) is pinned, installed with a matching Chromium revision, and verified on a live `/site-audit` run.

**Why the verdict is NO-GO despite real context savings:**

1. **Standalone `@playwright/cli` was not installed or executed directly.** `which playwright-cli` returned not found, and we did not install an unpinned package globally or modify `.mcp.json`. `npm view @playwright/cli` reported `0.1.27` (`github.com/microsoft/playwright-cli`, bin `playwright-cli`), depending on `playwright-core@1.67.0-alpha-2026-12-17`.
2. **All CLI runtime numbers below measure the bundled engine, not `@playwright/cli@0.1.27`.** Specifically, we ran `playwright-core@1.66.0-alpha-2026-12-10/lib/tools/cli-client/cli.js` (already cached inside `@playwright/mcp@0.0.87` under `~/.npm/_npx/e8e34d7a33c5edf0/`), which prints usage as `playwright-cli - run playwright mcp commands from terminal`.
3. **Browser revision mismatch offline.** `playwright-core@1.66.0-alpha-2026-12-10` expects Chromium revision `1259`, whereas the local cache (`/Users/mbutler/Library/Caches/ms-playwright/`) has `chromium-1255` and `chromium_headless_shell-1255`, requiring an explicit `executablePath` override to launch offline.
4. **No pin guard for CLI invocations.** `.mcp.json` is guarded by `scripts/check-mcp-servers.mjs` (exact `x.y.z` pin) and `scripts/check-mcp-json-wiring-documented.mjs`. Removing `playwright` without an equivalent CLI pin check would trade a guarded config for an unguarded command.
5. **Sandbox launch failure.** Inside the macOS sandbox, both `@playwright/mcp` and the bundled `playwright-cli` failed to launch Chromium (`Target page, context or browser has been closed` for MCP; `EPERM: operation not permitted, mkdir '/Users/mbutler/Library/Caches/ms-playwright/daemon/...'` for CLI). All successful runtime numbers below were measured outside the sandbox against an ephemeral `127.0.0.1` HTTP fixture.

### Current State

| Item                        | Value                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.mcp.json` Playwright pin  | `@playwright/mcp@0.0.87` (`npx -y @playwright/mcp@0.0.87`), guarded by `scripts/check-mcp-servers.mjs`                                            |
| Bundled engine in npx cache | `playwright-core@1.66.0-alpha-2026-12-10` (includes `lib/tools/cli-client/cli.js`; cached at `~/.npm/_npx/e8e34d7a33c5edf0/`)                     |
| Standalone npm package      | `@playwright/cli@0.1.27` (`dependencies.playwright-core`: `1.67.0-alpha-2026-12-17`) — **not installed**                                          |
| Local Playwright cache      | `chromium-1255`, `chromium_headless_shell-1255`, `firefox-1572`, `webkit-2388` (MCP's `browsers.json` expects `chromium-1259`)                    |
| `/site-audit` workflow      | [`.claude/skills/site-audit/SKILL.md`](../../.claude/skills/site-audit/SKILL.md) — curl preflight + Lighthouse + browser/mobile/console/net sweep |
| Visual capture package      | [`packages/ui-quality-capture`](../../packages/ui-quality-capture/CLAUDE.md) — uses `@playwright/test` + `@axe-core/playwright` directly, not MCP |

### Method & Environment

- **Date:** `2026-12-25` (`darwin-arm64`, Node `v22.22.3`).
- **Fixture:** Ephemeral `127.0.0.1` HTTP server serving a `3,252`-byte HTML page (`Demo Bistro` header/nav, hero CTA, 2 buttons, 5-row reservations table, footer links, responsive `@media (max-width: 600px)` rules, one `console.warn`, one `console.error`, and one `404` stylesheet `/missing-asset.css`).
- **Browser executable:** `/Users/mbutler/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing` (headless).
- **MCP invocation:** stdio JSON-RPC to `node <npx-cache>/node_modules/@playwright/mcp/cli.js --headless --executable-path <chrome> --output-dir <dir>` (`initialize`, `tools/list`, then `tools/call`).
- **CLI invocation:** `node <npx-cache>/node_modules/playwright-core/lib/tools/cli-client/cli.js -s=bench13708 <cmd>` with `--config <dir>/cli.config.json` setting `browser.launchOptions.{headless: true, executablePath: <chrome>}` and `outputDir`.
- **Token approximation:** `Math.round(bytes / 4)` (rough heuristic, not a specific tokenizer).

### Measured Upfront & Per-Action Context Overhead

| Metric / Task                                       | `@playwright/mcp@0.0.87` (raw RPC / text bytes)                                      | `playwright-core` `cli-client` (stdout bytes)                           | Disk artifact written                                          | Latency (MCP / CLI)                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------ |
| **Upfront schema (`tools/list`, 25 tools)**         | **21,882 B** RPC / **21,838 B** JSON (~5,460 tokens)                                 | **0 B** (on-demand `--help`: 7,688 B / ~1,922)                          | —                                                              | —                                    |
| `initialize` handshake                              | 183 B RPC                                                                            | —                                                                       | —                                                              | —                                    |
| Open session (`open about:blank`)                   | — (lazy launch on first tool call)                                                   | 213 B (~53 tokens)                                                      | `page-*.yml` (0 B)                                             | — / 630 ms                           |
| Resize desktop (`1280×720`)                         | 202 B RPC / 124 B text (~31 tokens)                                                  | 92 B (~23 tokens)                                                       | —                                                              | 498 ms / 55 ms                       |
| Navigate (`goto http://127.0.0.1:<port>/`)          | 438 B RPC / 354 B text (~89 tokens)                                                  | 355 B (~89 tokens)                                                      | `page-*.yml` (2,661 B), `console-*.log` (350 B)                | 52 ms / 92 ms                        |
| Console capture (`console`)                         | 443 B RPC / 365 B text (~91 tokens)                                                  | 366 B (~92 tokens)                                                      | —                                                              | 3 ms / 53 ms                         |
| Network requests (`requests`, flags 404)            | 228 B RPC / 150 B text (~38 tokens)                                                  | 151 B (~38 tokens)                                                      | —                                                              | 1 ms / 54 ms                         |
| Desktop snapshot (`snapshot`, inline)               | 3,062 B RPC / 2,823 B text (~706 tokens)                                             | 2,824 B (~706 tokens)                                                   | —                                                              | 5 ms / 57 ms                         |
| Desktop snapshot (`snapshot --filename snap.yml`)\* | not tested on MCP                                                                    | **86 B**                                                                | `snap.yml` (written to disk)                                   | —                                    |
| Desktop screenshot (**default, no filename**)       | **89,940 B** RPC (**89,520 B** base64 + 287 B text)\*\*                              | **288 B** (file path only, no base64)\*                                 | `page-*.png` (67,139 B on MCP)                                 | 35 ms / —                            |
| Desktop screenshot (`--filename desktop.png`)       | 304 B RPC / 221 B text (~55 tokens)                                                  | 222 B (~56 tokens)                                                      | `desktop.png` (67,139 B both)                                  | 28 ms / 75 ms                        |
| Resize mobile (`375×812`)                           | 167 B RPC / 90 B text (~23 tokens)                                                   | 91 B (~23 tokens)                                                       | —                                                              | 3 ms / 57 ms                         |
| Mobile snapshot (`snapshot`, inline)                | 3,063 B RPC / 2,823 B text (~706 tokens)                                             | 2,824 B (~706 tokens)                                                   | —                                                              | 5 ms / 54 ms                         |
| Mobile screenshot (`--filename mobile.png`)         | 302 B RPC / 218 B text (~55 tokens)                                                  | 219 B (~55 tokens)                                                      | `mobile.png` (55,226 B both)                                   | 34 ms / 72 ms                        |
| Close session (`close`)                             | —                                                                                    | 29 B (~7 tokens)                                                        | —                                                              | — / 101 ms                           |
| **Core 9-step total (with `--filename` shots)**     | **8,209 B** RPC / **7,168 B** text + **21,838 B** schema = **29,006 B** text+schema  | **7,144 B** stdout (7,386 B incl. `open`+`close`) + **0 B** upfront     | 125,376 B PNG+YML+log (CLI incl. `cli.config.json`: 125,770 B) | 629 ms / 569 ms (+731 ms open+close) |
| **Core 9-step total (default desktop shot)**        | **97,845 B** RPC (incl. 89,520 B base64) + **21,882 B** `tools/list` = **119,727 B** | **7,210 B** (replacing 222 B with 288 B default shot) + **0 B** upfront | Same PNGs on disk                                              | —                                    |

\* Measured in a follow-up run against a minimal `<h1>Hi</h1><a href=/x>Go</a>` fixture on the same `playwright-core` `cli-client` binary.
\*\* `@playwright/mcp@0.0.87` `browser_take_screenshot` with `{}` returns `content: [{ type: "image", data: "<89,520 B base64>" }, { type: "text", text: "..." }]` **and** writes the `67,139` B PNG to disk.

### Key Findings

1. **Both tools share the same response formatter.** Per-action text output for `resize`, `goto`/`navigate`, `console`, `requests`, `snapshot`, and `screenshot --filename` is byte-for-byte nearly identical (`7,168 B` MCP text vs `7,144 B` CLI stdout across the 9 core steps).
2. **The real context savings are upfront schema + default screenshot encoding:**
   - **Upfront:** CLI saves **21,838 B** (~5,460 tokens) of `tools/list` schema on every agent session that never opens a browser.
   - **Default screenshot:** CLI saves **89,652 B** of raw RPC payload (`89,940 B` → `288 B`, **99.7% smaller**) by returning a disk path instead of base64 PNG data when `filename` is omitted.
   - **Snapshot-to-disk:** `playwright-cli snapshot --filename snap.yml` drops stdout from `2,824 B` to **`86 B`** (**97.0% smaller**) while keeping the YAML on disk for targeted grep/read.
3. **`packages/ui-quality-capture` is unaffected by either tool.** It uses `@playwright/test` (`Page`) and `@axe-core/playwright` (`AxeBuilder`) directly inside `apps/*/e2e/ui-quality.capture.ts` (including `revealLazyContent`, `fullPage: true`, fold shots, SHA-256 hashing, and `manifest.jsonl`), not `@playwright/mcp` or `@playwright/cli`.

### Parity & Gap Matrix

| Requirement (`/site-audit` / `ui-quality-capture`) | `@playwright/mcp@0.0.87` (25 tools)      | Bundled `playwright-cli` (`cli-client`)         | Gap / Note                                                                         |
| -------------------------------------------------- | ---------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| Navigate & title/console summary                   | `browser_navigate`                       | `open` / `goto`                                 | Full parity; both auto-save snapshot YAML + console log to disk                    |
| Console errors & warnings                          | `browser_console_messages`               | `console [min-level]`                           | Full parity (captured 2 errors + 1 warning including 404 resource error)           |
| Network 4xx/5xx request inspection                 | `browser_network_requests` / `_request`  | `requests` / `request <index>`                  | Full parity (flagged `GET /missing-asset.css => [404] Not Found`)                  |
| DOM / accessibility snapshot                       | `browser_snapshot`                       | `snapshot` (`--filename <file>`)                | Full parity; `--filename` keeps large trees out of prompt context                  |
| Screenshot capture                                 | `browser_take_screenshot`                | `screenshot` (`--filename <file>`)              | CLI avoids base64 bloat by default; MCP requires `filename` to avoid inline base64 |
| Mobile viewport (`375×812`)                        | `browser_resize`                         | `resize 375 812` / `open --device "iphone 15"`  | Full parity; CLI adds `--device` / `--mobile` presets                              |
| Reduced motion / color scheme emulation            | `browser_emulate_media`                  | `set-reduced-motion` / `set-color-scheme`       | Full parity                                                                        |
| `fullPage` + `axe-core` + `manifest.jsonl`         | Not built-in (`browser_run_code_unsafe`) | Not built-in (`run-code`)                       | Keep `packages/ui-quality-capture` on `@playwright/test` + `@axe-core/playwright`  |
| Exact-version pin check in CI                      | Guarded by `check-mcp-servers.mjs`       | **Missing**                                     | Blocker for retiring `.mcp.json` entry without replacing version guard             |
| Offline sandbox launch (macOS)                     | Fails (Mach port/sandbox restriction)    | Fails (`EPERM` creating `ms-playwright/daemon`) | Both require host execution or `/site-audit` curl preflight exit 0                 |

### Reproducible Commands

```bash
# 1. Confirm standalone @playwright/cli availability (without mutating .mcp.json)
which playwright-cli || echo "playwright-cli not installed globally"
npm view @playwright/cli version description repository.url bin dependencies --json

# 2. Inspect @playwright/mcp@0.0.87 tools/list schema overhead (offline, from npx cache)
NPX_PW="$HOME/.npm/_npx/e8e34d7a33c5edf0/node_modules"
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"probe","version":"1.0"}}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' \
  | node "$NPX_PW/@playwright/mcp/cli.js" --headless

# 3. Inspect bundled playwright-cli help size (offline, same npx cache)
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" --help | wc -c

# 4. Run a local session with the bundled cli-client (requires writable ms-playwright/daemon + matching Chromium or cli.config.json executablePath)
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit open "http://127.0.0.1:4173/"
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit resize 375 812
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit console
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit requests
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit snapshot --filename snap.yml
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit screenshot --filename mobile.png
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit close
```

### Recommendation for Part 4/4 (`#13711`)

1. **Decision: NO-GO (defer `#13711`).** Do not remove `playwright` from `.mcp.json` yet.
2. **Unblock conditions to revisit and flip to GO:**
   - Pin an exact `@playwright/cli@x.y.z` version (e.g., `0.1.27` once reviewed) and confirm a matching Chromium revision is available in the local cache / CI setup without ad-hoc `executablePath` overrides.
   - Run one end-to-end `/site-audit` sweep against `https://mattbutlerengineering.com` (outside a sandboxed egress-blocked container) using the standalone `@playwright/cli` binary, verifying auth-gated login-landing capture and `snapshot --filename` ergonomics.
   - Add a pin/doc check covering the CLI package version (matching what `scripts/check-mcp-servers.mjs` enforces for `.mcp.json`).
3. **Interim zero-risk win while `.mcp.json` stays on `@playwright/mcp@0.0.87`:** Always pass `filename` to `browser_take_screenshot` in interactive agent sessions to avoid the `89,520`-byte inline base64 PNG payload.

## Not verified

- External performance numbers (Cloudflare's 250k–1.17M → ~1,000 token compression and <5 ms isolate boot, Anthropic's ~85% Tool Search and 37–98% PTC savings, Arcade.dev's 56–64% top-K retrieval accuracy across 4,027 tools, and Pydantic Monty's <1 ms startup) come from public documentation, engineering posts, and third-party benchmarks; none were re-benchmarked in this repo.
- Cloudflare Dynamic Workers (`worker_loaders`) availability and pricing tier eligibility on our existing Cloudflare account have not been verified.
- Runtime behavior, stdout size, and flags of standalone `@playwright/cli@0.1.27` (depends on `playwright-core@1.67.0-alpha-2026-12-17`); only the bundled `playwright-core@1.66.0-alpha-2026-12-10` `lib/tools/cli-client/cli.js` was executed.
- Live `/site-audit` execution against `https://mattbutlerengineering.com` (Cloudflare Bot Management, Auth0 login landing, real SPA DOM size where snapshots are larger than our 3,252-byte fixture).
- `browser_snapshot` with a `filename` argument on `@playwright/mcp@0.0.87`.
- Token counts under a real Anthropic or Gemini tokenizer (all token counts use the `bytes / 4` heuristic).
- `webmcp-list` / `webmcp-call` commands exposed by the bundled `cli-client`.

## Related Documents

- Decision: [ADR-081](../adr/ADR-081-read-only-code-mode-alongside-narrow-mcp-and-cli-first-dev-tooling.md)
- Existing MCP governance: [ADR-051](../adr/ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md), [ADR-052](../adr/ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md), [ADR-053](../adr/ADR-053-oauth-21-for-mcp-is-deferred-until-a-public-client-exists.md)
- Prior chat/MCP audit: [2026-12-13-chat-agent-mcp-practices.md](./2026-12-13-chat-agent-mcp-practices.md)
- Bot architecture research: [agent-to-bot-architecture.md](../research/agent-to-bot-architecture.md)
- API contract evaluation: [trpc-vs-define-endpoint.md](./trpc-vs-define-endpoint.md)
- Tooling audit & MCP wiring: [ai-tooling-audit.md](../ai-tooling-audit.md), [mcp-and-observability.md](../claude-reference/mcp-and-observability.md)
