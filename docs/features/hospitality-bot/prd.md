---
stage: prd
run: feature:hospitality-bot
date: 2026-12-20
ux: required
status: draft
charter: PRODUCT.md
research: docs/research/agent-to-bot-architecture.md
---

# PRD: Hospitality Bot — From Multi-Turn Staff Agent to Fast, Proactive Venue & Guest Bot

> **Charter Alignment (`PRODUCT.md`):** Hospitality exists so a venue can give its guests an exceptional experience. Every requirement below maps directly to `apps/hospitality` themes _(1) close the guest-facing loop_ and _(2) operator daily workflow ("how is tonight going?")_, plus `services & platform` theme _(3) keep the agent platform boring — proven patterns over novel machinery_.
>
> **Ubiquitous Language (`docs/domain/ubiquitous-language.md`):** This PRD uses **Guest**, **Reservation**, **Table**, **WaitlistEntry**, **Walk-in**, **Deposit**, **Booking Widget**, **No-Show**, **Party Size**, **Venue**, and **VenueGroup** strictly per the canonical glossary. The term **Hospitality Bot** (or **bot**) names this user-facing assistant so it never collides with **agent** (reserved for the AFK coding entity in `packages/agent-core`).

---

## 1. Problem Statement & Evidence

Today's AI experience in `apps/hospitality` and `services/agent` behaves like a **slow, reactive, multi-turn staff chatbot** rather than a **fast, dependable hospitality bot**. A full audit of `origin/main` exposes six user-felt failures:

1. **Too slow for live service rush:**
   - Single-turn cheap-model latency measured **~7.9s/turn** (`docs/features/chat-first-hospitality/kill-test.md`).
   - Confirming any write (`actionConfirm` in `services/agent/src/routes/gen-agent.ts`) routes the entire conversation back through the LLM just to re-emit a tool call whose arguments `gateWriteTools` discards — adding **2 extra LLM calls (+2–4s)** to execute an already-validated button press.
   - Compound questions (_"How is tonight going?"_) burn 3–6 sequential LLM steps (`load_tools` + 5–7 reads), while volatile context at the top of `buildAgentSystemPrompt` (`gen-agent-prompt.ts:163-169`) busts Anthropic's ephemeral prompt cache on every page click or memory edit.
2. **Front-of-house hosts on `/host` are completely cut off:**
   - `"host"` is absent from `CHAT_PAGES` (`apps/hospitality/src/constants/chatPageContext.ts:13-26`), `HostStandPage.tsx` never calls `usePublishChatFocus`, and `ChatPanel`'s `ContextChip` is never wired anywhere in `apps/hospitality`.
   - `ChatPanel.onUndo` is never passed in `DashboardLayout.tsx` or `ChatPage.tsx`, leaving staff without 1-tap Undo even though `/api/gen/agent/undo` and Rialto's `UndoToast` already exist.
   - `FormChatPanel` has no voice input and **permanently disables `FormChatToggle` on a single stream error** (`useFormChat.ts:52`) with no Retry button.
3. **Proactive help is fragmented and read-only:**
   - Intelligence is split across 4 disconnected surfaces: `AutopilotPanel` (Timeline), `PreServiceNudges` (read-only text strip on Briefing with only a Dismiss button), `TableSuggestionList` (Host Stand), and the `ChatPanel` drawer.
   - Shift handoffs (`useChatHandoff.ts:48-51`) display raw Auth0 IDs (`auth0|...`) instead of staff names, use generic static summaries, and mount `OpenHandoffsBanner` only on `/chat` — invisible during service on `/host`, `/timeline`, or `/briefing`.
4. **Zero Guest-facing bot experience:**
   - Public surfaces (`PublicBookingPage.tsx`, `BookingWidget.tsx`, `PublicMenuPage.tsx`, `ManageReservationPage.tsx`) have zero conversational or bot assistance. Guests asking _"patio table for 4 Friday around 7, gluten-free options?"_ or _"can we bring a stroller?"_ must hunt across static pages and a rigid 4–5 step form.
5. **No venue-wide knowledge retrieval & brittle spend limits:**
   - `AgentMemoryNote` dumps up to 50 per-user notes (~25 KB) verbatim into every prompt with zero shared venue knowledge (policies, FAQs, menu dietary info) and zero Postgres FTS/`pgvector` indexing.
   - `GEN_DAILY_CEILING_DEFAULT_USD` (`$0.50/day`) is a **global multi-tenant kill switch** across all venues: one heavy venue or a few aborted requests can 503 every venue on the platform.
6. **Unmeasured quality:**
   - `services/agent/evals/chat/baseline.json` is `null`, with 0 multi-turn, write-confirm, retrieval, latency, or token-budget eval cases, and `evals/mcp/` has no CI threshold gate.

---

## 2. Vision: What "Agent → Bot" Means in Hospitality

| Dimension                   | Today's "Agent"                                                                                | Target "Hospitality Bot"                                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Initiative**              | Reactive textbox — waits for staff to type paragraphs                                          | **Proactive & glanceable** — surfaces 1-tap pre-service briefings, shift handoffs, and autopilot fixes where staff already work                                                               |
| **Execution**               | Open-ended 6-step LLM tool loop (`load_tools` → read → read → write → confirm → LLM → narrate) | **3-Tier Hybrid**: Tier 0 deterministic (<150ms, 0 LLM), Tier 1 composite tools + cached prefix (1 turn), Tier 2 read-only Code Mode sandbox for compound queries (1 turn)                    |
| **Confirmations & Undo**    | 2 extra LLM calls to confirm; no 1-tap Undo toast                                              | **Instant deterministic confirm** (<250ms, 0 LLM) + **1-tap `UndoToast`** across reversible actions                                                                                           |
| **Context & Knowledge**     | 25 KB per-user notes dumped blindly; volatile prompt prefix                                    | **Stable cached prefix** + **Postgres hybrid retrieval** (`tsvector` + gated `pgvector`, RLS-scoped) + shared venue FAQ/policy/menu knowledge                                                 |
| **Surfaces**                | Staff-only drawer blind to `/host`                                                             | **Staff Command & Proactive Bot** (across `/host`, `/timeline`, `/briefing`, `/reservations`, forms) **+ Public Guest Concierge Bot** on `/book/:slug`, `/menu/:slug`, `/reservations/manage` |
| **Safety & Predictability** | ~30 negative prompt rules trying to constrain an LLM                                           | **Code-enforced state machines**, fail-closed Zod/RLS boundaries, per-venue spend budgets, and automated latency/accuracy eval gates                                                          |

---

## 3. Target Personas & Jobs-to-be-Done

### Persona A: Front-of-House Host (iPad / Tablet on `/host` & `/timeline`)

- **Context:** Standing at the door during dinner rush, one hand free, guest waiting in front of them, <2-second patience.
- **Jobs:**
  - Glance at a unified proactive action bar (arriving VIPs with dietary notes, open shift handoffs, overdue turns, autopilot reseat suggestions) and resolve items in **1 tap**.
  - Use quick commands or voice (`⌘K` / mic) to seat a party, quote a wait, mark a table clean, or move a reservation — with instant deterministic confirmation and a 10-second Undo toast.
  - Never lose context when switching between `/host`, `/timeline`, and `/reservations`.

### Persona B: Venue Owner-Operator / Manager (1–10 Venues on Desktop & Mobile)

- **Context:** Pre-service setup, mid-week availability tuning, reviewing performance across venues, maintaining house policies and menus.
- **Jobs:**
  - Ask _"How is tonight going?"_ or compound analytical questions (_"Which VIPs tonight have no-show risk or unpaid deposits?"_) and get an accurate, single-turn answer in <3 seconds.
  - Maintain a **shared Venue Knowledge Base** (house policies, parking, dress code, patio rules, dietary notes, shift playbooks) once — powering both staff answers and the public Guest Concierge Bot.
  - Configure per-task autonomy safely (including low-risk auto-execution with instant Undo for reversible reads/notes/tags, while keeping destructive/financial writes strictly behind Confirm).

### Persona C: Guest (Mobile Web on `/book/:venueSlug`, `/menu/:venueSlug`, `/reservations/manage`)

- **Context:** Planning dinner from a phone; wants quick answers before committing to a Reservation or Deposit.
- **Jobs:**
  - Ask natural-language questions grounded strictly in the venue's real-time availability, menus, and public policies (_"Table for 4 on the patio Friday around 7:30? One of us is celiac."_).
  - Jump directly from a bot slot suggestion into a pre-filled Booking Widget step (date, party size, time slot, table/section preference) — keeping the Booking Widget's own checkout/hold/deposit flow (`ADR-040`) as the single write authority.
  - Self-serve common Reservation lookups/policy questions on `/reservations/manage` without calling the venue during rush.

---

## 4. Core User Journeys

### Journey 1: Instant Confirm & 1-Tap Undo (Staff)

1. Host opens bot on `/timeline` or `/host` (or triggers via `⌘K` / voice): _"Move the Garcia party to 8:15 and add a high chair note."_
2. Bot resolves Garcia via `recentEntities` or 1-turn composite lookup and renders an inline `ProposalCard` with editable fields (`startTime: 20:15`, `notes: "High chair requested"`).
3. Host taps **Confirm**.
4. Frontend calls `POST /api/gen/agent/confirm` (Tier 0, **0 LLM calls**). Backend validates via Zod, executes idempotently via `GenConfirmedRun`, updates React Query cache, and returns in **<250ms**.
5. Rialto `UndoToast` appears for 10 seconds with a 1-tap **Undo** button (wired across availability, table-status, and reservation updates).

### Journey 2: Proactive Host Stand & Unified Action Inbox (Staff)

1. Host is on `/host` during pre-service. `"host"` is a first-class `ChatPage` publishing active table/waitlist/arrival focus via `usePublishChatFocus`.
2. A compact **Bot Action Strip** unifies three previously siloed feeds:
   - **Pre-service nudges** (overbooking, VIP arrivals with allergies, 86'd menu items) — each with a **1-tap action button** (e.g., _"Pause online bookings 30m"_, _"Add VIP note"_, _"View table"_) rather than dead-end text.
   - **Open shift handoffs** (displaying real staff names, auto-generated 2-line thread summary, and 1-tap Claim/Open from **any** page — not just `/chat`).
   - **Autopilot reseat / waitlist suggestions** with 1-tap Approve + Undo.
3. Opening the bot drawer displays a visible, toggleable `ContextChip` (e.g., `Host Stand · Table T12`) and page-specific quick-action chips.

### Journey 3: Single-Turn Compound Manager Briefing (Staff — Tier 1 + Tier 2 Code Mode)

1. Manager asks: _"How is tonight going, and are there any risky guests or VIPs with allergies after 7 PM?"_
2. Instead of 5 sequential LLM calls (`load_tools` → `get_briefing` → `list_today_reservations` → `get_table_status` → `list_waitlist` → `search_guests`), the bot invokes `get_tonight_overview` (Tier 1) or executes a single read-only **QuickJS Code Mode** query (Tier 2) against the scoped `venue` SDK that joins tonight's bookings, table statuses, waitlist, and guest notes in <50ms and returns only the filtered summary.
3. Bot streams a concise answer + structured `Stat` / `ReservationList` cards in **1 LLM turn (<3s)** with zero raw PII leakage.

### Journey 4: Public Guest Concierge Bot (Guest)

1. Guest lands on `/book/:venueSlug` (or `/menu/:venueSlug`) and taps **"Ask the venue"** (lightweight bottom-right pill / expandable sheet, never blocking the Booking Widget).
2. Guest asks: _"Do you have anything on the patio for 4 this Friday around 7? And do you have gluten-free pasta?"_
3. Backend runs a **Guest-Scoped Bot Route** (`POST /public/venues/:slug/bot`):
   - **Tier 1 live availability check** via existing public availability pipeline (`services/reservations`, live — never cached).
   - **Hybrid Postgres retrieval** (`tsvector` + optional `pgvector`, filtered strictly by `venue_id` AND `audience = 'guest_public'`) over published menus and venue FAQ/policy entries.
4. Bot responds in <2s with:
   - Grounded menu answer citing exact dishes/allergen tags (never hallucinating dishes not in the venue's menu).
   - Tappable **Time Slot / Booking Pills** (e.g., `Fri 6:45 PM · Patio`, `Fri 7:30 PM · Patio`) that **prefill and advance the existing `BookingWidget`** (`date`, `partySize`, `timeSlot`, optional `tableId`/section) — the Guest Bot **never creates bookings or touches payments directly** (`ADR-040`).

---

## 5. Functional Requirements

### FR-1: Deterministic Fast Path & Direct Confirm (Tier 0)

- Add `POST /api/gen/agent/confirm` to execute confirmed `ProposalCard` actions directly via `gateWriteTools` + `prismaConfirmedRunStore` with **0 LLM calls**, returning deterministic localized confirmation text, `save_report`, and optional `undoToken`.
- Add a deterministic command parser for `⌘K` and chat slash/quick actions (e.g., `/tonight`, `/pause <mins>`, `/86 <item>`, `/seat <party>`, `/clean <tableName>`) that resolves unambiguous commands directly to API calls or pre-populated `ProposalCard`s without waiting on an LLM tool loop.
- Wire `ChatPanel.onUndo` in both `DashboardLayout.tsx` and `ChatPage.tsx` and expand reversible undo tokens beyond availability-only (covering table status flips and reservation time/status edits within the 10-minute window).

### FR-2: Prompt-Cache Stability, Composite Reads & Entity Memory (Tier 1)

- Refactor `buildAgentSystemPrompt` (`services/agent/src/routes/gen-agent-prompt.ts`) into:
  1. **Immutable static prefix** (core rules + compact component contract, cached via Anthropic `ephemeral` cacheControl).
  2. **Dynamic request suffix** (`Today is...`, `venueId`, `page`, `focus`, `focusDate`, retrieved memory notes, `autonomy`).
- Add composite read tools: `get_tonight_overview` (aggregates briefing covers, active bookings, table status counts, waitlist count, and active tonight changes in 1 tool call) and `get_guest_dossier` (guest profile + visit/risk summary + upcoming bookings).
- Persist a compact `recentEntities` map (last 10 referenced IDs/names) on `ChatConversation` so multi-turn follow-ups resolve _"move her to 8:15"_ without re-running lookup tools.
- Enforce a strict **1,500-character budget** for injected memory notes (top pinned + query-retrieved notes), replacing the current unbounded 50-note (~25 KB) dump.

### FR-3: Read-Only Code Mode Sandbox (Tier 2 — Feature-Flagged)

- Implement `CodeSandboxRunner` in `services/agent` backed by **QuickJS WASM** (`quickjs-emscripten`) with a clean adapter seam for future **Cloudflare Dynamic Workers (`worker_loaders`)** offload.
- Expose a single `run_venue_query` tool to `/api/gen/agent` (behind `BOT_CODE_MODE_ENABLED` feature flag for phased rollout + live A/B eval against grouped tools) that executes a model-generated async JS snippet against a **read-only** typed `venue` SDK forwarding the caller's Auth0 JWT.
- Hard sandbox invariants:
  - **Zero write methods** in the sandbox SDK; mutations must be emitted as declarative `proposedActions` validated by Zod and confirmed via Tier 0.
  - **Resource caps:** 16 MB memory, 1,000ms wall timeout, max 6 upstream API subrequests, max 16 KB output, concurrency cap = 3 inside DO `apps-s-1vcpu-0.5gb`.
  - **Output sanitization:** Return payload passes through `mcpResult`-style random-boundary escaping (`ADR-052` R1).

### FR-4: Venue Knowledge Base & Hybrid Postgres Retrieval

- Add an additive Prisma migration (Neon Postgres, zero destructive DDL) introducing:
  - `VenueKnowledgeEntry` table (`id`, `venueId`, `audience`: `guest_public` | `staff_only`, `category`: `policy` | `faq` | `menu_note` | `playbook`, `title`, `content`, `pinned`, `updatedAt`, `fts tsvector GENERATED ALWAYS AS ... STORED`, GIN index, `ADR-026` RLS policy on `venueId`).
  - `fts tsvector` + `pg_trgm` indexes on `AgentMemoryNote` (adding optional `scope`: `personal` | `venue_shared`) and menu item descriptions/allergens.
- Expose a **Venue Knowledge** management card in `SettingsPage.tsx` (alongside `AgentMemoryCard`) with sensible starter templates (cancellation/deposit policy, parking, dietary/allergens, patio/weather, private dining).
- **Gated `pgvector` upgrade (per `ADR-052`):** Build a ≥30-case labelled retrieval eval set covering synonym/vocabulary-mismatch queries. Enable `CREATE EXTENSION IF NOT EXISTS vector` + `embedding vector(1536)` HNSW + Reciprocal Rank Fusion (`k=60`) only if/when the eval proves ≥15% recall lift over `tsvector` + `pg_trgm` alone.

### FR-5: Staff UX Polish — Host Stand, Handoffs, Proactive Bar & Form Chat

- **Host Stand context:** Add `"host"` to `CHAT_PAGES` (`chatPageContext.ts` and `gen-agent-pages.ts`), publish selected table/waitlist/arrival focus from `HostStandPage.tsx` via `usePublishChatFocus`, and wire `ChatPanel`'s `ContextChip` (`contextLabel`, `screenContext`) across `DashboardLayout.tsx`.
- **Page-specific starters:** Populate `PAGE_SUGGESTIONS` for `host`, `timeline`, `reservations`, `guests`, `menus`, `floor-plans`, and `briefing` (not only `availability`).
- **Actionable Proactive Strip:** Upgrade `PreServiceNudges` from read-only text to 1-tap action cards (jumping directly into pre-filled `ProposalCard` or deterministic command) and surface a compact indicator in `DashboardLayout` so staff see urgent nudges and open handoffs on every page.
- **Fix Teammate Handoff:** Resolve staff display names (never raw Auth0 `userSub`), auto-generate a concise 2-line thread summary + suggested next step on handoff creation, and mount a compact open-handoff badge/banner globally in `DashboardLayout.tsx` (not only `/chat`).
- **Fix `FormChatPanel`:** Add a `Try again` recovery button on transient stream errors (stop permanently disabling `FormChatToggle`), enable `voiceInput` on `FormChatPanel` and `OnboardingChat`, expand `offer_form` to cover `editReservation` and `guest` forms, and run slot/guest pre-grounding before emitting `offer_form`.

### FR-6: Public Guest Concierge Bot

- Add `POST /public/venues/:slug/bot` (unauthenticated, public venue-slug scoped, protected by existing Cloudflare Edge `RATE_LIMIT_PUBLIC` + per-IP token bucket + dedicated per-venue guest daily spend cap).
- Strictly read-only capabilities: live public availability slots (`services/reservations` public route), published menus & allergens, and `audience = 'guest_public'` `VenueKnowledgeEntry` records.
- Zero access to staff notes, other guests' PII, internal settings, or write endpoints.
- Responses may include structured `booking_prefill` chips (`{ date, partySize, timeSlot, sectionId? }`) that populate `BookingWidget` state directly; guests complete booking and any `Deposit` via the existing verified `BookingWidget` flow.

### FR-7: Multi-Tenant Spend Budgets & MCP Optimization

- Replace the single global `$0.50/day` kill switch (`gen-spend-ceiling.ts`) with a **two-level ceiling**: per-venue daily cap (configurable, default `$0.25/venue/day` staff + `$0.15/venue/day` guest) + higher global platform circuit breaker (`GEN_DAILY_CEILING_USD`) so one busy venue never 503s other venues. Persist onboarding spend in Postgres (eliminating in-memory replica drift).
- Optimize `/api/gen/mcp`: hoist read-only schema templates to module init (eliminate double `createAgentTools` per POST) and collapse the 3 pre-tool upstream calls (`venues.list`, `accessTokens.current`, `venues.get`) into 1 batched auth/context check while keeping every `ADR-052` conformance test green.

---

## 6. Non-Functional Requirements & Guardrails

| Category                           | Requirement                                                                                                                                                                                                    | Enforcement                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Latency**                        | Tier 0 confirm & commands: **p95 < 300ms**; Tier 1 staff reply first-token: **p50 < 1.2s, p95 < 2.5s**; Tier 2 compound query: **p95 < 4.0s**; Guest Bot: **p50 < 1.5s**                                       | Telemetry logged in Langfuse + `gen-cost` logs; p95 tracked in release gate                     |
| **Token & Cost Efficiency**        | Step-1 staff prompt **≤18 KB**; Anthropic prompt-cache hit rate **≥80%** on multi-turn/same-shift traffic; ≥40% reduction in tokens per resolved staff task                                                    | `gen-request-size.test.ts` ceilings tightened downward; Langfuse cost dashboard                 |
| **Security & Isolation**           | Zero cross-venue data leakage; zero guest-bot access to `staff_only` knowledge or guest PII; all retrieved text and sandbox outputs wrapped in `mcpResult` boundary fences; zero writes inside QuickJS sandbox | `ADR-020`, `ADR-026` RLS tests, `ADR-052` conformance + adversarial prompt-injection eval cases |
| **Accessibility & Responsiveness** | All new bot surfaces (Action Strip, Guest Concierge sheet, `ContextChip`, `UndoToast`, `FormChatPanel` retry/voice) pass axe WCAG AA and work at 375px phone + iPad landscape + desktop widths                 | Playwright E2E + axe checks (`apps/hospitality/e2e/`)                                           |
| **Localization**                   | All new bot UI copy and deterministic Tier 0 replies localized across `en-US`, `es-MX`, and `fr-CA`                                                                                                            | `apps/hospitality/src/i18n/catalogs/*.json` + `locale-sweep.spec.ts`                            |
| **Infrastructure**                 | Zero new paid services; `agent-api` peak RSS stays **<350 MB** on DO `apps-s-1vcpu-0.5gb` (512 MB limit)                                                                                                       | Load test with 3 concurrent QuickJS executions + DO memory telemetry                            |

---

## 7. Success Criteria & Eval Gates

1. **Deterministic Confirm:** Confirming any `ProposalCard` executes with **0 LLM calls**, **p95 < 300ms**, and 100% idempotency verified by unit + integration tests.
2. **Prompt-Cache & Size Ceiling:** `gen-request-size.test.ts` ceilings drop by ≥35% on all pages; static prefix remains byte-identical across page, focus, and memory changes (verified by a new unit test asserting prefix stability).
3. **Expanded Golden Eval Suite (`evals/chat/`):**
   - Grow `evals/chat/cases.json` from 18 single-turn stubbed cases to **≥40 cases** covering multi-turn follow-ups, write-confirmation stops, autonomy (`observe`/`propose`/`confirm`), Host Stand focus, Guest Concierge read-only isolation, retrieval grounding, and adversarial prompt injection.
   - Add latency, step-count (mean ≤1.5 steps), and token-budget assertions to `evals/chat/score.ts`.
   - Record and commit live `evals/chat/baseline.json` (closing `#11914`) and `evals/mcp/` holdout baseline (closing `#11892`, updating default model from stale `claude-haiku-4-5` to active `GEN_PROVIDER` model).
   - Gate: **≥92% pass rate**, **≤3pp regression** from baseline, **100% pass rate on security/injection/write-confirmation cases**.
4. **Staff UX Acceptance:**
   - Host on `/host` sees active table focus in `ContextChip`, resolves a pre-service nudge in 1 tap, executes a reservation edit + 1-tap Undo in <5 seconds end-to-end, and sees open shift handoffs with real staff names without navigating to `/chat`.
   - `FormChatPanel` recovers cleanly via Retry after a simulated 503 stream error and supports voice dictation.
5. **Guest Concierge Acceptance:**
   - Unauthenticated guest on `/book/:venueSlug` asks a combined availability + dietary question, receives accurate live slots + menu-grounded answer in <2.5s, taps a slot chip to prefill `BookingWidget`, and completes a reservation through the standard flow.
   - Adversarial prompt-injection test confirms guest bot cannot read `staff_only` notes, guest PII, or trigger any write.

---

## 8. Out of Scope (Explicit Non-Goals)

- **SMS / WhatsApp / Voice-phone AI receptionist:** Requires paid telephony/SMS routing infrastructure (violates `PRODUCT.md` guardrail #1).
- **Autonomous financial/destructive writes (`autonomous` tier for cancellations, deposits, closures):** Financial and irreversible writes stay behind human `confirm` (`NEVER_AUTONOMOUS_TOOLS`). Future low-risk `autonomous` mode (e.g., adding a guest tag or flipping a clean table) is gated on eval baselines first.
- **Separate vector database (Pinecone, Qdrant, Weaviate) or GraphRAG:** All search and gated vector storage stays in Neon Postgres (`ADR-052`).
- **Auth0 role/permission model changes:** All authorization remains enforced by existing Auth0 + `ADR-020` + `ADR-026` RLS.
- **POS integration or kitchen display (KDS) real-time pacing:** Explicit non-goal in `PRODUCT.md`.
- **Floor-plan photo vision import (`#10620` Milestone 4):** Remains gated on Owner's 10-image live spike and vendor retention sign-off.

---

## 9. Risks & Mitigations

| Risk                                                           | Likelihood | Impact              | Mitigation                                                                                                                                                                                                                           |
| -------------------------------------------------------------- | ---------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **QuickJS WASM memory spikes on 512 MB DO container**          | Medium     | High (OOM restart)  | Strict 16 MB/isolate cap, concurrency semaphore = 3 (≤48 MB peak), 1s timeout, explicit `.dispose()` in `finally`, plus `CodeSandboxRunner` interface ready to offload to Cloudflare Dynamic Workers.                                |
| **Guest Concierge abuse / LLM spend burn by bots**             | High       | Medium              | Existing Cloudflare Edge `RATE_LIMIT_PUBLIC` + per-IP sliding window + dedicated per-venue guest daily cap (`$0.15/day`) + strict `maxSteps: 2` + `maxOutputTokens: 512` + deterministic FAQ cache for top repeated venue questions. |
| **Hallucinated allergen/dietary advice to guests**             | Medium     | High (guest safety) | Strict grounding prompt + deterministic menu-tag citations + mandatory allergen disclaimer ("Please confirm severe allergies with your server") + 100% gate on dietary eval cases.                                                   |
| **Code Mode blind execution on upstream soft errors**          | Medium     | Medium              | Typed `venue` SDK throws structured exceptions on every non-2xx or RFC 7807 error; sandbox catches and returns `{ error, retryable }` to LLM for graceful plain-language fallback.                                                   |
| **Eval baseline still requires Owner `ANTHROPIC_API_KEY` run** | Certain    | Low                 | Ship deterministic offline suites + stubbed-tool integration tests in CI immediately; bundle live baseline recording into a single 2-minute Owner command (`pnpm --dir services/agent eval:bot --live --record-baseline`).           |

---

## 10. Open Decisions for Owner Sign-Off

1. **Tier 2 Sandbox Default:** Approve shipping **QuickJS WASM inside `services/agent`** first (zero infra changes, instant Vitest CI coverage, behind `BOT_CODE_MODE_ENABLED`) vs. deploying directly as a **Cloudflare Dynamic Worker** (`worker_loaders`, requires verifying CF Workers Paid/Beta `worker_loaders` entitlement on the current account)? _(Recommended: QuickJS WASM first behind `CodeSandboxRunner` interface.)_
2. **Guest Concierge Rollout Scope:** Ship the Guest Concierge Bot opt-in per venue (`VenueSettings.guestBotEnabled`, default `false` except demo venue) so operators control when it appears on `/book/:slug`, or default-on for venues with ≥1 published menu or knowledge entry? _(Recommended: opt-in toggle in `Settings → Booking Widget`, enabled by default on the demo venue.)_
3. **Low-Risk Autonomy (`autonomous` tier):** Keep `autonomous` disabled in v1 of Hospitality Bot until the live eval baseline reaches ≥92%, or unlock `autonomous` + mandatory 10-second `UndoToast` strictly for `table_status` and `guest_notes` in Phase 2? _(Recommended: keep disabled until live eval baseline is committed, then unlock for reversible `table_status` & `guest_notes` only.)_
