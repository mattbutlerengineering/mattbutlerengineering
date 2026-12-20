---
title: Agent-to-Bot Architecture Research — MCP Alternatives, Dynamic Code Execution & Retrieval
date: 2026-12-20
status: draft
related_adrs:
  - ADR-020
  - ADR-026
  - ADR-040
  - ADR-041
  - ADR-051
  - ADR-052
  - ADR-053
related_feature: docs/features/hospitality-bot/prd.md
---

# Research Report: Evolving the Hospitality Agent into a Fast, Predictable Bot

> **Scope & Infrastructure Constraint (`PRODUCT.md`):** Every recommendation in this report runs strictly on already-deployed infrastructure — **Cloudflare Workers** (`infrastructure/worker/`), **DigitalOcean App Platform** (`apps-s-1vcpu-0.5gb`, 1 vCPU / 512 MB RAM per Fastify service in `infrastructure/pulumi/index.ts`), and **Neon Postgres** (Free tier, shared `DATABASE_URL`). Zero new paid services, zero Auth0 model changes, and zero destructive schema migrations.
>
> **Domain Language Note (`docs/domain/ubiquitous-language.md`):** In this repository, _agent_ denotes the autonomous AFK coding entity (`packages/agent-core`). The venue- and guest-facing assistant in `apps/hospitality` and `services/agent` is referred to here as the **Hospitality Bot** (or **bot**).

---

## 1. Executive Summary

An audit of `services/agent`, `apps/hospitality`, `ADR-051`, `ADR-052`, and `docs/features/chat-*` reveals that our current staff chat is built as an **open-ended multi-turn ReAct agent** (`POST /api/gen/agent`, 67 tools, `maxSteps: 6`) trying to perform **structured, latency-sensitive vertical-SaaS hospitality workflows**. That architectural mismatch produces five measurable production failure modes:

1. **Multi-turn round-trip tax:** Cross-domain queries burn Step 1 on `load_tools`, Steps 2–4 on sequential reads (e.g., answering _"How is tonight going?"_ calls 5–7 tools across 3–5 LLM turns), and Step 5 on prose. Even single-step form fills measured **~7.9s/turn** (`docs/features/chat-first-hospitality/kill-test.md`, 79s across 10 turns on `GEN_PROVIDER=google`).
2. **Double-LLM confirmation tax:** Pressing **Confirm** on an already-validated `ProposalCard` resends the entire chat transcript with a synthetic `"I confirm the pending <tool> action..."` prompt through the LLM (`services/agent/src/routes/gen-agent.ts`), solely to make the model re-invoke the tool whose arguments `gateWriteTools` then **discards** in favor of `confirmedAction.toolInput` (`gen-agent-tools.ts`). This adds 2 unnecessary LLM calls (+2–4s latency and full prompt re-billing) to execute a 100% deterministic action.
3. **Broken prompt-cache prefix & large per-step payloads:** Even after ADR-051's lazy tool grouping, Step 1 sends **31 KB–48 KB** (`gen-request-size.test.ts` ceilings: `none: 31,050`, `dashboard: 44,050`, `availability: 48,150` chars, ~8k–12k tokens) on every step. Worse, `buildAgentSystemPrompt` (`gen-agent-prompt.ts:163-169`) places volatile context (`Today is ...`, `page`, `focus`, `focusDate`, up to 50 `AgentMemoryNote` entries = 25 KB, `autonomy`) **at the top** of the single system string, invalidating Anthropic's ephemeral prompt cache on every page switch, focus change, or memory edit.
4. **Stateless tool-result amnesia:** `GenAgentBodySchema.messages` passes only `{ role, content: string }` across turns, stripping prior tool calls and results. The prompt literally instructs the model: _"When you need an earlier detail, such as an ID, look it up again."_
5. **Unstructured retrieval gap:** Neon Postgres currently has **zero** `tsvector`, `pg_trgm`, or `pgvector` indexes across all three services (`services/*/prisma/schema.prisma`). Operational knowledge (venue policies, dietary/allergen FAQs, private-dining terms, shift playbooks, guest staff notes) cannot be queried semantically or lexically—only dumped verbatim into the prompt (up to 50 per-user `AgentMemoryNote` rows).

### Recommended Target Architecture

Adopt a **3-Tier Hybrid Bot Execution Model** paired with a **Tiered Retrieval Strategy** on existing infrastructure:

- **Execution (Part A):**
  - **Tier 0 — Deterministic Fast Path (0 LLM turns, <150ms):** Execute confirmed writes (`POST /api/gen/agent/confirm`) directly in code without LLM re-invocation; route structured slash/command-palette actions, 1-tap proactive nudge actions, and unambiguous host-stand intents deterministically.
  - **Tier 1 — Narrow Composite Read Tools + Stable Prompt-Cached Prefix (1 LLM turn, ~1–2s):** Reorder `buildAgentSystemPrompt` so static rules + schema prefix sit first (85–90% cache hit rate); collapse high-frequency multi-tool reads (e.g., `get_tonight_overview`, `get_guest_dossier`) into single composite API/tool calls; persist compact structured entity refs across turns to eliminate re-lookup amnesia.
  - **Tier 2 — Sandboxed Code Mode for Compound Read/Analysis Workflows (1 LLM turn + <50ms sandbox, replaces 3–6 sequential tool turns):** Expose a read-only typed TypeScript SDK (`venue.*`) executed inside a **Cloudflare Dynamic Worker V8 isolate** (`worker_loaders` / `@cloudflare/codemode` pattern) — or **QuickJS WASM** (`quickjs-emscripten`) as an in-process fallback inside `agent-api` — strictly scoped by the caller's token and read-only capability bindings. Write actions remain strictly outside the code sandbox behind deterministic two-step confirmation (`ADR-052` Z3/Z4).
- **Retrieval (Part B):**
  - **Live operational state** (tables, holds, availability, reservations) → **Deterministic API / SQL** (never cached or embedded; `ADR-040`, `ADR-052` R5).
  - **Small stable venue context** (venue profile, tonight's note, active floor plan summary, top-5 relevant operational rules) → **Prompt-cached structured block** (moved after the static system prefix).
  - **Guest CRM, staff notes, menu items, venue policies & FAQs** → **Postgres Native Hybrid Search (`tsvector` + `pg_trgm` first; `pgvector` HNSW + Reciprocal Rank Fusion gated on a labelled eval set)** inside existing Neon Postgres with `ADR-026` Row-Level Security (`SET LOCAL app.current_venue_id`). **No separate vector DB; no GraphRAG.**

---

## 2. Part A — Alternatives to MCP & Multi-Turn Tool Calling

### 2.1 Why the Current Architecture Stalls

| Bottleneck                                  | Current Codebase Evidence                                                                                      | Impact                                                                                                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **67-tool schema bloat & `load_tools` hop** | `services/agent/src/routes/gen-agent-tool-groups.ts`; `ADR-051`                                                | Step 1 sends 31–48 KB even after grouping; cross-domain asks waste Step 1 on `load_tools`; loaded groups reset next turn; `maxSteps: 6` truncates compound queries.                                              |
| **Confirmation double-LLM round-trip**      | `services/agent/src/routes/gen-agent.ts` (`actionConfirm`) + `gen-agent-tools.ts` (`gateWriteTools`)           | User clicks Confirm → full conversation re-sent to LLM → LLM emits tool call → args discarded → tool executes → LLM narrates result (+2–4s, 2× prompt cost).                                                     |
| **MCP per-call fan-out overhead**           | `services/agent/src/routes/mcp.ts` + `mcp-write-tools.ts`                                                      | Stateless POST builds `McpServer` + calls `createAgentTools` **twice** and executes 3 sequential upstream calls (`venues.list(1)`, `accessTokens.current()`, `venues.get(venueId)`) before the actual tool call. |
| **Static prompt cache busting**             | `services/agent/src/routes/gen-agent-prompt.ts:163-169`, `gen-stream.ts`                                       | Volatile `Today is...`, `page`, `focus`, `memoryNotes`, `autonomy` sit at byte 0 ahead of ~20 KB static rules + Rialto catalog. Every click busts cache.                                                         |
| **Intermediate payload bloat**              | `lookup_reservation` fans out up to 5× `reservations.list`; `pre-service-nudges.ts` fans out N `menus.getById` | Raw JSON results re-enter the LLM context on every subsequent step, raising token cost and degrading reasoning ("lost in the middle").                                                                           |

### 2.2 Candidate Architectures Evaluated

We evaluated **five** architectures against our codebase, `ADR-052` security invariants, and deployed infrastructure:

#### Option 1: Keep Narrow MCP / Grouped Tool Calling (Status Quo + Fixes)

- **How it works:** Retain AI SDK `streamText` multi-step tool calling (`maxSteps: 6`) and stateless MCP (`@modelcontextprotocol/server@2.5.0`), but fix prompt prefix ordering, remove LLM from `actionConfirm`, and add composite read tools.
- **Strengths:** Lowest complexity; preserves `ADR-052` conformance tests (`mcp-conformance.test.ts`), snapshot pinning (T8), and `mcpResult` boundary escaping (R1) unchanged.
- **Weaknesses:** Still requires N LLM round-trips for ad-hoc multi-entity queries (_"Which VIPs arriving after 7 tonight have nut allergies and haven't paid a deposit?"_), still ships ~20–35 KB of tool JSON schemas per turn, and scales poorly as new hospitality modules (events, golden hour, loyalty, deposits) add more tools.

#### Option 2: Cloudflare Code Mode / Dynamic Workers (`worker_loaders` V8 Isolates)

- **How it works:** Pioneered by Cloudflare (`@cloudflare/codemode`, `worker_loaders` / `workerd` V8 isolates) and aligned with Anthropic's _Code Execution with MCP_ / _Programmatic Tool Calling_ paradigm. Instead of exposing 67 JSON tool schemas and ping-ponging 5 LLM turns, the model receives a compact TypeScript `.d.ts` declaration (~3–5 KB) for a scoped read-only `venue` SDK (`venue.reservations.list(...)`, `venue.guests.search(...)`, `venue.availability.check(...)`, `venue.tables.status(...)`) and emits **one** short async TypeScript/JS function (`execute_query`). The host compiles/loads the script inside a fresh, network-isolated Cloudflare V8 isolate (`env.LOADER.load()`), exposing **only** a capability-scoped RPC binding to our Fastify `reservations-api` (carrying the caller's verified JWT/PAT and `venueId`). Filtering, joins, grouping, and aggregations run inside the isolate; only the compact final JSON summary returns to the LLM.
- **Measured industry evidence:**
  - Cloudflare Code Mode & Anthropic Programmatic Tool Calling benchmarks report **80–98% reduction in intermediate tokens** and collapse 3–10 sequential tool turns into **1 LLM turn** (Cloudflare Engineering blog on Code Mode & Dynamic Workers; Anthropic _Code Execution with MCP_).
  - V8 isolates boot in **<5ms** with **~2–5 MB memory** per isolate — ~100× faster startup and 10–100× lower memory than Docker/Firecracker containers.
  - LLMs write TypeScript against `.d.ts` interfaces with higher first-pass accuracy than nested JSON tool schemas because TypeScript is heavily represented in pretraining corpora.
- **Fit with our infrastructure:** We **already deploy Cloudflare Workers** (`infrastructure/worker/wrangler.toml`, `mattbutlerengineering-edge-router` with Service Bindings and native rate limiters). No new vendor or paid infra is needed.
- **Security & ADR-052 compatibility:**
  - Zero direct internet `fetch()`, zero filesystem, zero env vars inside the isolate.
  - The supervisor Worker binds **read-only** SDK methods only; every method forwards the caller's already-verified Auth0 JWT (or PAT) to `reservations-api` (preserving `ADR-052` Z1/Z5 and `ADR-026` Postgres RLS).
  - Hard CPU ceiling (e.g., 50ms CPU / 2s wall timeout), max subrequest cap (e.g., ≤8 API calls per script), and output size cap (≤16 KB) passed through `mcpResult` boundary escaping (R1) before returning to the LLM.
  - **Writes are NEVER executed inside the code sandbox.** If a script wants to propose mutations, it returns a declarative `proposedActions[]` payload that enters our deterministic two-step confirmation flow (`ADR-052` Z3/Z4).
- **Pitfalls:**
  - _Blind execution risk:_ If an upstream API returns a soft error inside a `200 OK` body, generated code can miss it unless the typed SDK throws structured errors on non-2xx / domain error envelopes (RFC 7807 Problem Details, `ADR-008`).
  - _Cross-service network hop:_ Calling from DO `agent-api` (NYC) → Cloudflare Worker sandbox → DO `reservations-api` (NYC) adds ~15–30ms network RTT per hop (negligible vs 1,500–4,000ms saved per eliminated LLM turn, especially when `agent-api` calls `reservations-api` over DO internal network via a callback or when the Worker runs at the edge in `EWR`/NYC).

#### Option 3: In-Process QuickJS WASM Sandbox (`quickjs-emscripten` / `@sebastianwessel/quickjs`) inside `agent-api`

- **How it works:** Same Code Mode typed-SDK paradigm as Option 2, but runs the model-generated JS script inside a WebAssembly-compiled **QuickJS** ES2023 interpreter directly inside the existing `services/agent` Fastify process on DigitalOcean (`apps-s-1vcpu-0.5gb`).
- **Strengths:**
  - Zero extra Worker deployment or cross-cloud hop: `agent-api` already has `@mbe/api-client` pointed at `reservations-api` inside DO NYC.
  - Strictest interpreter-level isolation: zero native host bindings unless explicitly bridged into the QuickJS context; deterministic memory cap (e.g., 16 MB per execution) and exact interrupt-handler instruction/time limits (defeats infinite loops / ReDoS).
  - Easy to unit-test offline in Vitest (`pnpm test`) with zero Cloudflare emulation dependencies.
- **Weaknesses:**
  - Shares the `agent-api` container's **512 MB RAM / 1 vCPU** budget (`infrastructure/pulumi/index.ts`). Must bound concurrency (e.g., semaphore of max 3 concurrent QuickJS runtimes × 16 MB = ≤48 MB peak RAM) and enforce TypeScript-to-JS stripping (e.g., lightweight `esbuild` or JS-only emission) so memory never spikes.
  - Slightly slower cold WASM init (~10–25ms) than pre-warmed V8 isolates, though negligible vs LLM latency.

#### Option 4: Node.js `isolated-vm` inside `agent-api`

- **How it works:** Native C++ V8 isolate module inside Node.js.
- **Why rejected:** Requires native C++ compilation in `services/agent/Dockerfile` (fragile across Node 22 upgrades), shares host V8 allocator overhead on a 512 MB container, and has a weaker maintenance/security posture than QuickJS WASM or Cloudflare V8 isolates.

#### Option 5: Pure Deterministic Intent Router + State-Machine Workflows (No Open-Ended Agent Loop)

- **How it works:** Following Anthropic's _"Building Effective Agents"_ distinction between **Workflows** (predefined code paths with bounded LLM calls for extraction/classification) and **Agents** (LLM-directed loops).
  - **Fast-path deterministic parser / command palette:** Structured slash commands, 1-tap proactive buttons, and `actionConfirm` bypass the LLM completely (`0ms` inference, `$0`).
  - **Single-turn intent + slot extraction:** A cheap structured-output call classifies intent into one of ~15 hospitality workflows (e.g., `tonight_overview`, `find_reservation`, `seat_party`, `modify_booking`, `pause_tables`, `guest_lookup`, `policy_question`), extracts typed slots, and hands control to deterministic TypeScript workflow code.
- **Strengths:** Sub-second latency for 70–80% of FOH actions; 100% predictable behavior; eliminates ~30 brittle prompt rules in `gen-agent-prompt.ts`; deterministic unit testability.
- **Weaknesses:** Rigid on long-tail, compound, or analytical manager questions (_"Compare Friday no-shows vs last month and list repeat offenders who booked this weekend"_). Needs a flexible Tier 2 fallback.

### 2.3 Trade-Off Matrix: Execution Approaches

| Dimension                        | Status Quo (67 Grouped Tools) | Tier 0 Deterministic Router + Workflows       | Tier 1 Composite Tools + Fixed Cache | Tier 2A: QuickJS WASM Code Mode (in `agent-api`)                 | Tier 2B: Cloudflare Dynamic Worker Code Mode                                  |
| -------------------------------- | ----------------------------- | --------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Simple action latency (p50)**  | 3–6s (confirm = +2–4s)        | **<150ms** (0 LLM) / **~1s** (1-turn extract) | 1.2–2.0s                             | 1.5–2.2s                                                         | 1.5–2.3s                                                                      |
| **Compound query latency (p95)** | 12–25s (4–6 LLM turns)        | N/A (falls back)                              | 3–5s (if pre-built)                  | **2.0–3.5s (1 LLM turn)**                                        | **2.0–3.5s (1 LLM turn)**                                                     |
| **LLM round-trips (compound)**   | 3–6 turns                     | 0–1 turn                                      | 1–2 turns                            | **1 turn** (+ optional 1 narration)                              | **1 turn** (+ optional 1 narration)                                           |
| **Input tokens / request**       | 8k–12k × N steps (31–48 KB)   | **0 – 1.5k**                                  | 3k–5k (90% cached)                   | **2.5k–4k** (`.d.ts` cached; intermediate data filtered in code) | **2.5k–4k** (`.d.ts` cached)                                                  |
| **512 MB DO RAM impact**         | Low                           | Negligible                                    | Negligible                           | Low-Moderate (≤48 MB w/ concurrency cap)                         | **Zero on DO** (runs on CF Edge)                                              |
| **Security & ADR-052 fit**       | Enforced (`mcp-conformance`)  | **Highest** (code enforces every rule)        | High (same API auth)                 | **Very High** (WASM sandbox, read-only bindings, no net/fs)      | **Very High** (CF V8 isolate, capability bindings)                            |
| **Testability in CI (`vitest`)** | High                          | **Highest**                                   | High                                 | **High** (100% local in-process)                                 | Moderate (needs Miniflare/workerd)                                            |
| **New paid infra required?**     | None                          | **None**                                      | **None**                             | **None**                                                         | **None** (uses existing CF Workers; verify `worker_loaders` plan eligibility) |

### 2.4 Recommended Execution Architecture & Decision Log

**Recommendation: Layered 3-Tier Bot Architecture (Option 5 + Option 1 fixes + Option 3/2A Code Mode)**

1. **Tier 0 — Deterministic Execution & Command Router (Ship First):**
   - **Direct confirmation endpoint (`POST /api/gen/agent/confirm`):** Execute confirmed writes directly via `gateWriteTools` + `prismaConfirmedRunStore` with **zero LLM calls** and return a deterministic localized confirmation string + `save_report` + 1-tap `undo` payload. Eliminates 2 LLM turns and 2–4s on every confirmed write.
   - **Deterministic Command/Intent Fast Path:** Route structured actions (1-tap nudge fixes, Host Stand table-state transitions, `⌘K` quick commands like `seat <name>`, `86 <item>`, `pause online 30m`, `tonight`) directly to typed Fastify handlers before invoking any LLM.
2. **Tier 1 — Cache-Stable Prefix + Composite Read Tools (Ship Second):**
   - **Split `buildAgentSystemPrompt`:** Put immutable static rules + compact tool/component contracts FIRST (with Anthropic `cacheControl: { type: "ephemeral" }`), and move volatile per-request state (`Today is...`, `page`, `focus`, `focusDate`, retrieved memory notes, `autonomy`) into a trailing dynamic block / first user-context message. Fixes the current 0% cross-page cache hit rate.
   - **Add 3 high-value composite read tools:** `get_tonight_overview` (replaces 5–7 separate dashboard/briefing/waitlist/table/lapsing calls in 1 round-trip), `get_guest_dossier` (guest + upcoming/past reservations + risk/deposit status), and `search_venue_knowledge` (hybrid retrieval from Part B).
   - **Compact structured entity ledger in conversation state:** Carry a tiny server-side `recentEntities` map (`{ reservationIds, guestIds, tableIds, floorPlanId }`, ≤500 tokens) across turns in `ChatConversation` so follow-ups (_"move her to 8:15"_) never trigger redundant lookup turns.
   - **Keep external MCP (`/api/gen/mcp`) narrow and ADR-052 compliant**, while fixing its per-request overhead (cache tool schema template once at module init instead of rebuilding `createAgentTools` twice per POST; combine PAT validation + scope + venue lookup into 1 internal reservations endpoint).
3. **Tier 2 — Read-Only Code Mode Sandbox for Compound Queries (Ship Third, Behind Feature Flag + Eval Gate):**
   - **Start with QuickJS WASM (`quickjs-emscripten`) in `services/agent`** for immediate zero-infra-risk shipping, 100% local Vitest testing, and zero cross-cloud RTT to `reservations-api` — wrapped behind an abstract `CodeSandboxRunner` interface so execution can later offload to **Cloudflare Dynamic Workers (`worker_loaders`)** if DO 512 MB RAM headroom tightens or public/external Code Mode MCP is exposed.
   - **Strict read-only capability contract:** The sandbox exposes a typed `venue` read SDK (`reservations`, `availability`, `tables`, `waitlist`, `guests`, `menus`, `closures`, `insights`) backed by the caller's verified JWT/PAT (`ADR-020`/`ADR-026` RLS). Hard limits: `16 MB` memory, `1,000ms` wall timeout, `max 6` API subrequests, `max 16 KB` return payload passed through `mcpResult` boundary escaping (`ADR-052` R1), concurrency semaphore = `3`.
   - **Writes stay outside the sandbox:** A script may return `{ answer, proposedActions: [...] }`, which is validated via Zod and rendered as standard `ProposalCard` / `offer_form` buttons executed via Tier 0 deterministic confirmation (`ADR-052` Z3/Z4).

**Rejected Alternatives (Decision Log):**

- _Replacing all tools with unconstrained Code Mode (including writes):_ **Rejected.** Violates `ADR-052` Z3/Z4 (two-step confirmation cannot be trusted to model-generated control flow) and increases blast radius on prompt injection from untrusted guest notes.
- _Node `isolated-vm`:_ **Rejected.** Native C++ build fragility in Docker and weaker isolation ergonomics than QuickJS WASM on 512 MB containers.
- _Full OpenAPI-to-MCP auto-generation:_ **Rejected** (reaffirms `ADR-052`). Inflates tool count and shifts orchestration onto the model.
- _External hosted sandbox (E2B, Modal, Fly Machines):_ **Rejected.** Violates `PRODUCT.md` guardrail #1 (no new paid infrastructure).

---

## 3. Part B — RAG vs. Alternative Context & Retrieval Methods

### 3.1 Why "RAG Everything" Fails in Hospitality

`ADR-052` ("Choosing between a tool, the prompt, search and RAG") rightly establishes a strict hierarchy: **do not embed live transactional state.** In hospitality, table availability, holds (`ADR-040`), waitlist queues, and reservation statuses change second-by-second and are governed by strict multi-tenant RLS (`ADR-026`) and role checks (`ADR-020`). Embedding reservations into a vector index creates stale answers, authorization drift, and wasted embedding spend.

Conversely, **structured tools alone fail** on the growing body of **unstructured and semi-structured hospitality knowledge** required by both staff and guests:

- **Venue policies, FAQs & house rules:** Cancellation/deposit policies, dress code, corkage fees, stroller/accessibility accommodations, parking, patio weather rules, private-dining minimums.
- **Menus, ingredients & dietary/allergen details:** _"Which mains are gluten-free and nut-free?"_ or _"What pairs with the lamb?"_ (lexical terms like `"celiac"` / `"tree nut"` need exact keyword + semantic matching).
- **Guest CRM staff notes & preferences:** Free-text `staffNotes` across hundreds/thousands of guests (_"Who prefers booth 4 and drinks Barolo?"_, _"Any VIPs tonight with anniversary notes?"_).
- **Shared venue operational memory & shift playbooks:** Today `AgentMemoryNote` is strictly per-`userId` and dumps up to 50 notes (25 KB) verbatim into every prompt. There is no venue-wide shared knowledge base, no relevance filtering, and no retrieval budget.

### 3.2 Retrieval Paradigms Evaluated

#### 1. Deterministic SQL / Scoped API Retrieval

- **Best for:** Live state, exact counts, availability pipeline queries, reservation lookups, table statuses, deposits.
- **Latency/Cost:** 10–60ms, $0 LLM/embedding cost, 100% fresh, 100% RLS-enforced.

#### 2. Long-Context Injection + Prompt Caching

- **Best for:** Small, bounded, relatively static per-venue payloads (<4k tokens total) needed on almost every turn — e.g., venue profile, active service hours summary, tonight's shift note, and top pinned house rules.
- **Evidence:** Prompt caching cuts repeat input token costs by ~90% on Anthropic (`$0.01/MTok` read vs `$0.10/MTok` base on `claude-haiku-5-5`) and Google (`$0.025/MTok`), **provided the static prefix is ordered cleanly before dynamic context**.
- **Ceiling:** Per `ADR-051` (#11378), Anthropic counts cached tokens toward provider Input-Tokens-Per-Minute (TPM) rate limits, and model attention degrades past ~32k–100k tokens ("lost in the middle"). Therefore, long-context stuffing cannot scale to full guest histories, multi-menu catalogs, or large operational playbooks.

#### 3. Postgres Native Full-Text & Fuzzy Search (`tsvector` + GIN + `pg_trgm`)

- **Best for:** Exact/lexical lookups over menus, allergens, guest names/notes, venue FAQs, and operational memory notes — especially proper nouns, dish names, and dietary codes where pure dense vectors often hallucinate or miss exact terms.
- **Fit on Neon Postgres:** 100% built into PostgreSQL (zero external API calls, zero embedding latency, zero new paid infra), supports `GENERATED ALWAYS AS (to_tsvector('simple', ...)) STORED` (or language-aware configs for `en-US` / `es-MX` / `fr-CA` matching `apps/hospitality/src/i18n/catalogs/`), and runs inside the exact same `SET LOCAL` transaction enforcing `ADR-026` venue RLS.

#### 4. Hybrid Search (`pgvector` HNSW + `tsvector` BM25/FTS + Reciprocal Rank Fusion + Contextual Retrieval)

- **Best for:** Semantic/paraphrased unstructured queries over venue knowledge bases, menus, policies, and larger guest/shift note corpora where users phrase questions differently from document wording (_"can I bring my dog outside?"_ → _"Patio pet policy: leashed dogs welcome on outdoor terrace"_).
- **Evidence:** Anthropic's **Contextual Retrieval** research demonstrates that prepending a brief 50–100 token document/venue context header to each chunk before indexing (e.g., _"Venue: Bistro Verde | Section: Patio & Accessibility Policy | ..."_), combining dense embeddings (`pgvector` HNSW) with sparse lexical search (`tsvector`) via **Reciprocal Rank Fusion (RRF, $k=60$)**, and optionally reranking top-20 → top-5 cuts retrieval failure rates by **49% (hybrid alone)** to **67% (with reranking)**.
- **Fit on Neon Postgres:** Neon natively supports `CREATE EXTENSION IF NOT EXISTS vector;` on **all plans including Free Tier** (verified). Keeps transactional consistency and `ADR-026` Postgres RLS (`WHERE venue_id = current_setting('app.current_venue_id')`) in one query — zero risk of cross-venue leakage or stale external vector store sync.
- **Gate per `ADR-052`:** Add `pgvector` embeddings **only after** `tsvector` + `pg_trgm` is benchmarked on a labelled hospitality retrieval eval set (≥30 synthetic venue/menu/guest-note/policy queries) and proves measurable recall gain on vocabulary-mismatch cases.

#### 5. Relational Entity Memory (Structured Guest & Venue Memory in Postgres)

- **Best for:** Persistent, structured facts about guests (allergies, favorite table/section, drink preferences, VIP tier, visit history) and venues (shift preferences, standing rules, recurring closures).
- **Why it beats raw vector memory (Mem0/Zep-style unstructured blobs):** Allergies and seating preferences require ACID updates, deterministic revocation (when a guest changes preferences or requests deletion), exact visibility in the `GuestDrawer` UI, and strict venue RLS isolation. Store structured attributes on `Guest` / `VenueKnowledgeItem` tables; index free-text notes with `tsvector` (+ optional `pgvector`).

#### 6. GraphRAG (Entity-Relationship Knowledge Graphs & Community Summaries)

- **Why rejected for Hospitality:** GraphRAG targets multi-hop thematic synthesis across thousands of unstructured documents (legal discovery, financial filings). Restaurant operations have explicit relational foreign keys already modeled in Postgres (`Venue → FloorPlan → Section → Table → Reservation → Guest → Deposit`). Adding an LLM-extracted knowledge graph adds high indexing token cost, multi-second query latency, and zero value over relational SQL + hybrid Postgres search.

### 3.3 Hospitality Data-Type Retrieval Decision Matrix

| Hospitality Data Type                                           | Primary Method                                    | Secondary / Fallback                                              | Freshness SLA                          | Target Latency  | Token / Cost Impact                                                | Security & Multi-Tenant Enforcement                                            |
| --------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------- | --------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **Live tables, availability slots, holds, waitlist**            | **Deterministic API / SQL** (Tier 0/1)            | Code Mode read SDK (Tier 2)                                       | Real-time (0s; no cache per `ADR-040`) | 20–80ms         | Zero embedding; compact projected JSON                             | Caller JWT/PAT + `ADR-020` role + `ADR-026` RLS                                |
| **Today's reservations & service overview**                     | **Composite API (`get_tonight_overview`)**        | Code Mode read SDK                                                | Real-time (≤5s)                        | 40–120ms        | Replaces 5–7 tool turns (~80% fewer tokens)                        | Caller JWT + venue RLS; PII projected on MCP (`ADR-052` R4)                    |
| **Venue profile, operating hours, tonight's note**              | **Prompt-cached context block** (≤1.5k tokens)    | `get_venue_settings` tool                                         | Per-session / cache TTL (5m)           | 0ms (in prompt) | ~90% discount via Anthropic/Google prompt cache                    | Scoped to active `venueId` at request build time                               |
| **Menus, dishes, ingredients & allergens**                      | **Postgres `tsvector` + `pg_trgm`** (SQL)         | Add `pgvector` RRF for natural-language pairings/dietary synonyms | Immediate on menu save (transactional) | 15–40ms         | Top-8 matching items only (~400 tokens)                            | Public-safe per `venueId` for guest bot; venue RLS for staff                   |
| **Venue policies, FAQs, private-dining & house rules**          | **Contextual `tsvector` + `pgvector` RRF** (Neon) | Small venue (<10 items) injected in cached context                | Immediate on settings save             | 20–60ms         | Top-5 chunks (~600 tokens)                                         | `venue_id` RLS + `audience` column (`guest_public` vs `staff_only`)            |
| **Guest CRM preferences, allergies & `staffNotes`**             | **Relational Entity Memory + `tsvector`**         | `pgvector` only if notes corpus >500/venue & eval proves lift     | Real-time ACID                         | 15–50ms         | Retrieved only for named/arriving guests                           | **Staff-only** (`ADR-020`), RLS, wrapped in `mcpResult` boundary (R1)          |
| **Operational memory (`AgentMemoryNote` + shared venue notes)** | **Top-K retrieved (`tsvector` + recency/pin)**    | Always include ≤5 pinned rules; retrieve rest on demand           | Real-time ACID                         | 10–30ms         | Caps memory prompt injection at **≤1,500 chars** (vs 25,000 today) | `venue_id` + `scope` (`personal` vs `venue_shared`); never sent in `incognito` |

### 3.4 Security & Prompt-Injection Controls for Retrieved Content

All retrieved text — especially guest-authored notes, reservation special requests, and menu/policy snippets — is **untrusted data**:

1. **Pre-retrieval authorization only:** Never filter permissions after retrieval. Every SQL/FTS/vector query executes inside a Prisma `$transaction` with `SET LOCAL app.current_venue_id = ...` (`ADR-026`) and explicit `audience = 'guest_public'` filter for the Guest Concierge Bot.
2. **Untrusted-data boundary wrapping:** All retrieved passages and Code Mode outputs pass through `mcpResult`-equivalent random-boundary fencing (`ADR-052` R1) before entering the model context so injected text in a guest note cannot override system safety rules or trigger writes.
3. **No autonomous writes from retrieved content:** Even if future autonomy levels allow low-risk staff auto-actions, retrieved text can never escalate write permissions or bypass `PAT_WRITE_ROUTES` / Zod validation / confirmation tokens.

---

## 4. Expected Quantitative Impact

| Metric                               | Current Baseline (`origin/main`)                                       | Target (Hospitality Bot)                                                                    | Primary Driver                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Confirm-action latency**           | 2–4s + 2 LLM calls (`actionConfirm` re-runs LLM)                       | **<250ms, 0 LLM calls**                                                                     | Tier 0 direct confirm endpoint (`POST /api/gen/agent/confirm`)           |
| **Routine FOH action latency (p50)** | ~4–8s (`kill-test.md`: 7.9s/turn)                                      | **<1.2s** (Tier 0 <150ms; Tier 1 <1.5s)                                                     | Deterministic fast path + composite tools + cache hit                    |
| **Compound manager query turns**     | 3–6 LLM turns (12–25s)                                                 | **1 LLM turn (2–3.5s)**                                                                     | Tier 1 composite reads + Tier 2 QuickJS Code Mode                        |
| **Step-1 prompt size**               | 31–48 KB (+ up to 25 KB memory notes)                                  | **≤18 KB** (≤1.5 KB memory budget)                                                          | Prefix split + compact `.d.ts` / composite tools + top-K memory          |
| **Anthropic prompt-cache hit rate**  | ~0% across page/focus/memory changes                                   | **≥80%** across staff shifts                                                                | Static rules & catalog moved before dynamic request context              |
| **Eval coverage (`evals/chat/`)**    | 18 single-turn stubbed cases, `baseline: null`, 0 latency/token checks | **≥40 cases** incl. multi-turn, write-confirm, autonomy, retrieval, latency & token budgets | Live baseline recorded + CI regression gate                              |
| **Infrastructure cost delta**        | $0                                                                     | **$0**                                                                                      | Reuses Neon Postgres (`tsvector`/`pgvector`), DO `agent-api`, CF Workers |

---

## 5. References & Primary Sources

- **Repository ADRs & Audits:**
  - `docs/adr/ADR-020-hybrid-role-venue-authorization.md` — Venue membership & role enforcement
  - `docs/adr/ADR-026-postgres-rls-venue-backstop.md` — Postgres Row-Level Security venue isolation
  - `docs/adr/ADR-040-a-hold-is-rechecked-and-payment-comes-before-confirmation.md` — Live hold recheck invariants
  - `docs/adr/ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md` — Tool grouping & TPM ceiling (`#11378`)
  - `docs/adr/ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md` — MCP security, projections, HMAC confirmation, RAG gate
  - `docs/features/chat-first-hospitality/kill-test.md` — Measured ~7.9s/turn cheap-model latency & cost ceiling
  - `services/agent/src/routes/gen-agent.ts`, `gen-agent-prompt.ts`, `gen-agent-tools.ts`, `mcp.ts`
- **External Research:**
  - Cloudflare Engineering — _Code Mode: the better way to use MCP_ & _Dynamic Workers (`worker_loaders`)_ (`@cloudflare/codemode`, V8 isolate sandboxing)
  - Anthropic Engineering — _Building Effective Agents_ (Workflows vs. Agents), _Code Execution with MCP_ / _Programmatic Tool Calling_, and _Contextual Retrieval_ (Hybrid BM25 + Embeddings + Reranking)
  - Neon Documentation — Native `pgvector` extension support across all plans (including Free Tier) + PostgreSQL RLS with Prisma `$transaction` / `SET LOCAL`
