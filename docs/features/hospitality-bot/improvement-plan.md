---
title: Hospitality Product Quality & UX Improvement Plan
date: 2026-12-20
status: draft
charter: PRODUCT.md
prd: docs/features/hospitality-bot/prd.md
research: docs/research/agent-to-bot-architecture.md
---

# Product Quality & UX Improvement Plan

This plan translates our codebase audit, `docs/research/agent-to-bot-architecture.md`, and `docs/features/hospitality-bot/prd.md` into a **phased, prioritized execution roadmap** of **9 agent-sized work items** ready to be filed as `ready` GitHub issues for `implement-queue` once approved.

Every item is ranked strictly by **`PRODUCT.md`'s decision filter**:

1. **Felt by a venue operator or guest?** Guest- and host-visible speed, reliability, and UX wins come first.
2. **Finish before starting.** Unblocks and finishes existing capabilities (`ChatPanel.onUndo`, `OpenHandoffsBanner`, `ContextChip`, `PreServiceNudges`, `FormChatPanel`, `evals/chat`) before adding new machinery.
3. **Infra & tooling name the guest/venue work they unlock.** Every backend/eval change cites the exact user-facing pain it eliminates.
4. **Zero new paid infrastructure, zero Auth0 changes, zero destructive migrations.**

---

## Phased Roadmap Overview

```mermaid
flowchart LR
    P1["Phase 1: Speed & Broken UX Fixes\n(Items 1-3 · Immediate Shift Impact)"] --> P2["Phase 2: Proactive Host Bot & Unified Surfaces\n(Items 4-5 · Live Service Craft)"]
    P2 --> P3["Phase 3: Venue Knowledge & Hybrid Retrieval\n(Items 6-7 · Grounded Context + Eval Gate)"]
    P3 --> P4["Phase 4: Code Mode & Guest Concierge Bot\n(Items 8-9 · 1-Turn Power + Guest Loop)"]
```

| Phase                                 | Items      | Primary Outcome Felt by Users                                                                                                                                                                                                | Target Impact                                                                |
| ------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **Phase 1 — Speed & Broken UX Fixes** | #1, #2, #3 | Confirm clicks become instant (<250ms), 1-tap Undo works in chat, handoffs show real names everywhere, `FormChatPanel` stops permanently breaking on 1 error, and prompt caching stops thrashing                             | **-2–4s per confirm**, **≥80% cache hit rate**, 5 broken UX papercuts fixed  |
| **Phase 2 — Proactive Host Bot**      | #4, #5     | `/host` gets full bot awareness + visible `ContextChip`; `PreServiceNudges` become 1-tap actionable; `get_tonight_overview` & `recentEntities` collapse multi-turn waits into 1 fast turn                                    | **-60% turns on "how is tonight going?"**, 1-tap rush workflows              |
| **Phase 3 — Knowledge & Eval Rigor**  | #6, #7     | Venues get a shared Policy/FAQ/Menu Knowledge Base powered by Neon Postgres `tsvector` + RLS (capping memory at 1.5 KB), per-venue spend caps replace the global kill switch, and `evals/chat` + `evals/mcp` gain real gates | **-94% memory prompt bloat**, zero cross-venue 503s, 40-case regression gate |
| **Phase 4 — Code Mode & Guest Bot**   | #8, #9     | Compound manager questions run in 1 turn via QuickJS WASM Code Mode; guests on `/book/:slug` & `/menu/:slug` get a read-only Guest Concierge Bot that prefills `BookingWidget`                                               | **1-turn compound analytics**, closes the guest-facing AI loop               |

---

## Prioritized Work Items (Ready for `implement-queue` Decomposition)

### Item 1 — Eliminate Confirmation Double-LLM Round-Trip & Wire 1-Tap Undo

- **Phase:** 1 (Highest Priority) · **Size:** M · **Zone:** `agent` + `hospitality`
- **Who feels it & how:** Hosts and Managers pressing **Confirm** on any chat `ProposalCard` wait 2–4 seconds today while the LLM re-invokes an already-validated tool and discards its own arguments, and have no 1-tap Undo toast after chat writes.
- **Exact files & symbols:**
  - `services/agent/src/routes/gen-agent.ts` (add `POST /api/gen/agent/confirm`)
  - `services/agent/src/routes/gen-agent-tools.ts` (`gateWriteTools`, `prismaConfirmedRunStore`)
  - `services/agent/src/routes/gen-agent-undo.ts` & `gen-undo-window.ts` (extend reversible undo tokens to `update_table_status` & `modify_reservation` in addition to the 11 availability tools)
  - `apps/hospitality/src/hooks/useRefreshingChatStream.ts` (route `actionConfirm` to direct `/api/gen/agent/confirm`)
  - `apps/hospitality/src/layouts/DashboardLayout.tsx` & `apps/hospitality/src/pages/ChatPage.tsx` (wire `ChatPanel.onUndo` to `POST /api/gen/agent/undo`)
- **Acceptance criteria (TDD first):**
  - [ ] `POST /api/gen/agent/confirm` executes `confirmedAction` with **0 LLM invocations**, enforces `requireAuth`, `AgentAutonomySetting`, Zod schema validation, and `GenConfirmedRun` idempotency.
  - [ ] Invalid/edited fields return structured `fieldErrors` so `ProposalCard` highlights errors inline without losing user input.
  - [ ] Confirm response includes deterministic localized summary (`en-US`, `es-MX`, `fr-CA`) + `undoToken` where reversible.
  - [ ] `ChatPanel` displays Rialto `UndoToast` after reversible chat writes on both `DashboardLayout` drawer and `/chat`; pressing Undo reverts the change and refreshes React Query caches.
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --filter @mbe/hospitality test`, Playwright E2E confirming a proposal and clicking Undo, `pnpm lint && pnpm typecheck`.
- **Dependencies:** None.

---

### Item 2 — Fix Prompt-Cache Prefix Invalidation & Trim Static Payload

- **Phase:** 1 · **Size:** S · **Zone:** `agent`
- **Who feels it & how:** Every venue operator using staff chat suffers slower first-token latency and repeated TPM pressure (`#11378`) because volatile date/page/focus/memory lines sit at byte 0 of the system prompt, invalidating Anthropic's ephemeral prompt cache on every navigation.
- **Exact files & symbols:**
  - `services/agent/src/routes/gen-agent-prompt.ts` (`buildAgentSystemPrompt` — split into `buildStaticAgentPrompt` + `buildDynamicAgentContext`)
  - `services/agent/src/routes/gen-stream.ts` (`genSystemInstructions` — attach `cacheControl: { type: "ephemeral" }` exclusively to the static prefix block; pass dynamic context in a trailing uncached system/context block)
  - `services/agent/src/routes/gen-request-size.test.ts` (add prefix-stability assertion + tighten ceilings)
  - `services/agent/src/routes/mcp.ts` (hoist read-only schema template to module init; eliminate double `createAgentTools` call per POST)
- **Acceptance criteria (TDD first):**
  - [ ] Unit test proves `buildStaticAgentPrompt` output is byte-identical when `page`, `focus`, `focusDate`, `now` (same day), `memoryNotes`, and `autonomy` change.
  - [ ] Dynamic context (`Today is...`, `page`, `focus`, `memoryNotes`, `autonomy`) always appears after the cached static prefix.
  - [ ] `gen-request-size.test.ts` passes with reduced ceilings; `mcp-conformance.test.ts` remains 100% green while reducing `createAgentTools` instantiation from 2→1 per MCP POST.
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --dir services/agent eval:chat:check` (include `chat-eval:` line in PR body per `trigger-paths.json`).
- **Dependencies:** None.

---

### Item 3 — Fix Broken Shift Handoffs & `FormChatPanel` Reliability/Voice

- **Phase:** 1 · **Size:** M · **Zone:** `hospitality` + `agent`
- **Who feels it & how:** Staff handing off a shift currently see raw Auth0 IDs (`auth0|...`) instead of teammate names, generic hardcoded summaries, and miss open handoffs unless they visit `/chat`. Hosts using Fill-with-Chat lose the toggle permanently after a single transient network error and cannot dictate via voice.
- **Exact files & symbols:**
  - `apps/hospitality/src/hooks/useChatHandoff.ts:48-51` (resolve display name/email from `useVenueTeam` instead of raw `member.userSub`; derive `summary` & `suggestedNextStep` from the last 4 messages of the active conversation)
  - `apps/hospitality/src/layouts/DashboardLayout.tsx` (mount a compact open-handoff badge/banner globally across all dashboard pages, linking to claim/open)
  - `apps/hospitality/src/components/form-chat/useFormChat.ts` & `FormChatPanel.tsx` & `FormChatToggle.tsx` (replace permanent disable on `"error"` with a `Try again` recovery state matching `OnboardingChat.tsx`; only disable on hard `"ceiling"`)
  - `apps/hospitality/src/components/form-chat/FormChatPanel.tsx` & `OnboardingChat.tsx` (enable Rialto `voiceInput` prop)
  - `services/agent/src/routes/gen-agent-tools.ts` (pre-ground `offer_form` with `search_guests` / `list_open_slots` validation and extend `offer_form` to cover `editReservation` and `guest`)
- **Acceptance criteria (TDD first):**
  - [ ] `useChatHandoffPanel` never displays raw `auth0|...` IDs when a staff member has a name or email, and pre-populates handoff summary from recent thread turns.
  - [ ] Open handoffs surface as a glanceable indicator on `/host`, `/timeline`, and `/briefing`, not only `/chat`.
  - [ ] Simulated 503 stream failure in `FormChatPanel` shows a plain-language error + `Try again` button and keeps `FormChatToggle` enabled.
  - [ ] Voice dictation button renders on `FormChatPanel` and `OnboardingChat` in supported browsers.
  - [ ] `offer_form` supports `newReservation`, `walkIn`, `editReservation`, and `guest` and never emits an unbookable time slot without checking availability first.
- **Verification:** `pnpm --filter @mbe/hospitality test`, `pnpm --filter @mbe/agent test`, Playwright E2E test for handoff banner + form-chat retry, `locale-sweep.spec.ts` across `en-US`/`es-MX`/`fr-CA`.
- **Dependencies:** None.

---

### Item 4 — Host Stand Bot Awareness, Visible `ContextChip` & Actionable Proactive Strip

- **Phase:** 2 · **Size:** M · **Zone:** `hospitality` + `agent`
- **Who feels it & how:** Hosts working the door on `/host` have zero chat context today (`"host"` is missing from `CHAT_PAGES`), cannot see what record the bot thinks is open, see identical generic starter chips on almost every page, and can only dismiss `PreServiceNudges` without acting on them.
- **Exact files & symbols:**
  - `apps/hospitality/src/constants/chatPageContext.ts` & `services/agent/src/routes/gen-agent-pages.ts` (add `"host"` to `CHAT_PAGES`; add page-specific `PAGE_SUGGESTIONS` for `host`, `timeline`, `reservations`, `guests`, `menus`, `floor-plans`, `briefing`)
  - `apps/hospitality/src/pages/HostStandPage.tsx` (publish active table / waitlist entry / arrival focus via `usePublishChatFocus`, extending `CHAT_FOCUS_KINDS` with `"table"` and `"waitlistEntry"`)
  - `apps/hospitality/src/layouts/DashboardLayout.tsx` (pass `contextLabel` & `screenContext` to `ChatPanel` so Rialto's built-in `ContextChip` is visible and toggleable)
  - `apps/hospitality/src/components/PreServiceNudges.tsx` & `services/agent/src/routes/pre-service-nudges.ts` (attach structured `action` CTA per nudge — e.g., overbooking → prefill `pause_online_booking`, VIP arrival → jump to reservation/briefing, 86'd item → open menu item — and surface a compact indicator in `DashboardLayout`)
- **Acceptance criteria (TDD first):**
  - [ ] Opening chat on `/host` sends `page: "host"` plus focused `table` or `waitlistEntry` ID; `ContextChip` renders e.g. `Host Stand · Table T4` and can be cleared by the host.
  - [ ] Every core staff page renders 3–4 contextually relevant quick-action chips instead of identical generic starters.
  - [ ] Each `PreServiceNudge` renders a working 1-tap primary action alongside Dismiss, and urgent pre-service nudges show a compact non-intrusive badge on `/host` and `/timeline`.
- **Verification:** `pnpm --filter @mbe/hospitality test`, `pnpm --filter @mbe/agent test`, `eval:chat:check` (updated page schema), axe accessibility check at 375px + 1024px iPad widths.
- **Dependencies:** Item 1 (for 1-tap confirm/undo from nudge actions).

---

### Item 5 — Composite Read Tools (`get_tonight_overview`, `get_guest_dossier`), Deterministic `⌘K` Commands & Entity Ledger

- **Phase:** 2 · **Size:** M · **Zone:** `agent` + `hospitality`
- **Who feels it & how:** Asking _"How is tonight going?"_ currently triggers 3–6 sequential LLM turns across 5–7 tools (12–25s). Follow-up turns (_"move her to 8:15"_) force re-lookups because tool results vanish between messages.
- **Exact files & symbols:**
  - `services/agent/src/routes/gen-agent-briefing-tools.ts` & `gen-agent-tools.ts` (add `get_tonight_overview` aggregating briefing, active bookings, table counts, waitlist, and active tonight changes in parallel `Promise.all`; add `get_guest_dossier`)
  - `services/agent/src/routes/chat-conversations.ts` & `services/agent/prisma/schema.prisma` (additive nullable `recentEntities Json?` column on `ChatConversation` storing last 10 referenced `{ kind, id, label }` tuples; injected concisely in dynamic suffix)
  - `apps/hospitality/src/components/CommandPalette.tsx` (add deterministic Tier 0 quick commands: `tonight`, `pause online <mins>`, `clean <tableName>`, `86 <item>` that bypass the LLM completely or open a ready-to-confirm card)
- **Acceptance criteria (TDD first):**
  - [ ] `get_tonight_overview` returns complete dashboard/service summary in **1 tool call** (verified via mocked API fan-out test + `gen-request-size.test.ts`).
  - [ ] Follow-up turn referencing a guest/reservation from turn 1 resolves the ID from `recentEntities` without re-calling `search_guests` or `lookup_reservation`.
  - [ ] Deterministic `⌘K` commands execute in <300ms locally without calling `/api/gen/agent` for structured actions.
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --filter @mbe/hospitality test`, additive Prisma migration test, `eval:chat:check`.
- **Dependencies:** Item 2 (prefix split so `recentEntities` lives in the dynamic suffix).

---

### Item 6 — Shared Venue Knowledge Base, Neon Postgres Hybrid Retrieval (`tsvector` + RLS) & Per-Venue Spend Budgets

- **Phase:** 3 · **Size:** L · **Zone:** `agent` + `hospitality` + `database`
- **Who feels it & how:** Today's bot cannot answer venue policy/FAQ/dietary questions reliably, dumps up to 25 KB of per-user notes verbatim into prompts, has no shared venue memory across staff shifts, and uses a single global `$0.50/day` kill switch that 503s every venue when one venue spikes.
- **Exact files & symbols:**
  - `services/agent/prisma/schema.prisma` + additive migration:
    - Add `VenueKnowledgeEntry` (`venueId`, `audience`: `guest_public` | `staff_only`, `category`, `title`, `content`, `pinned`, `fts tsvector GENERATED ALWAYS AS ... STORED`, GIN index, `ADR-026` RLS policy).
    - Add `scope` (`personal` | `venue_shared`, default `personal`) + `fts tsvector` GIN index on `AgentMemoryNote`.
    - Persist onboarding spend window in `GenSpendWindow` (replacing process-memory map in `gen-onboarding-ceiling.ts`).
  - `services/agent/src/services/venue-knowledge.ts` & `services/agent/src/routes/venue-knowledge.ts` (CRUD + RLS-scoped `tsvector` + `pg_trgm` retrieval returning top-K passages wrapped in `mcpResult` boundary fences; caps injected memory notes at **≤1,500 chars**).
  - `services/agent/src/services/gen-spend-ceiling.ts` (per-venue daily cap + higher global circuit breaker).
  - `apps/hospitality/src/components/settings/VenueKnowledgeCard.tsx` & `SettingsPage.tsx` (manage shared venue policies, FAQs, dietary notes, and shift playbooks with audience badge `Guest-visible` vs `Staff-only`).
- **Acceptance criteria (TDD first):**
  - [ ] Cross-venue isolation test: RLS + `venueId` filter guarantees Venue A queries never return Venue B knowledge entries, and `audience = 'guest_public'` queries never return `staff_only` entries.
  - [ ] Prompt memory injection never exceeds 1,500 characters even when a user has 50 saved notes (pinned + top lexical matches selected).
  - [ ] Venue A hitting its per-venue daily cap returns `urn:mbe:problem:gen-spend-ceiling-reached` for Venue A while Venue B continues operating normally.
  - [ ] `VenueKnowledgeCard` supports create/edit/delete/pin with `en-US`/`es-MX`/`fr-CA` copy.
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --filter @mbe/hospitality test`, Postgres migration dry-run + RLS test, `pnpm lint && pnpm typecheck`.
- **Dependencies:** Item 2.

---

### Item 7 — Expand `evals/chat/` & `evals/mcp/` Regression Gates + Retrieval Eval Benchmark (Gates `pgvector`)

- **Phase:** 3 · **Size:** M · **Zone:** `agent`
- **Who feels it & how:** `evals/chat/baseline.json` is currently `null`, covers only 18 single-turn stubbed cases with zero latency/token/security assertions, and `evals/mcp/` has no CI gate and still defaults to stale `claude-haiku-4-5`. Without this harness, shipping Code Mode or `pgvector` flies blind.
- **Exact files & symbols:**
  - `services/agent/evals/chat/cases.json`, `score.ts`, `gate.ts`, `run.ts` (expand to ≥40 synthetic cases covering multi-turn follow-ups, write-confirmation stops, autonomy levels, Host Stand focus, Guest Bot isolation, prompt-injection defense, and retrieval grounding; add step-count, token-budget, and latency scoring).
  - `services/agent/evals/retrieval/` (new ≥30-case synthetic venue FAQ/menu/allergen/guest-note retrieval benchmark scoring Recall@5 and MRR for `tsvector` + `pg_trgm`, establishing the exact `ADR-052` evidence bar for enabling Neon `pgvector` HNSW + RRF).
  - `services/agent/evals/mcp/run.ts` & `gate.ts` (update default model from `claude-haiku-4-5` to active `GEN_PROVIDER` config; add non-zero exit gate on regressions).
- **Acceptance criteria (TDD first):**
  - [ ] `pnpm --dir services/agent eval:chat:check` scores ≥40 synthetic cases offline and enforces pass rate, step count, and 100% pass on security/confirmation cases.
  - [ ] `pnpm --dir services/agent eval:retrieval` runs deterministically in CI against Postgres/fixtures and outputs Recall@5 + vocabulary-mismatch miss list (deciding whether `pgvector` is warranted).
  - [ ] `pnpm --dir services/agent eval:mcp` defaults to the active configured model and exits non-zero when selection/confirmation gate fails.
  - [ ] Single documented Owner command records both `evals/chat/baseline.json` and `evals/mcp` baseline in one short session (unblocking `#11914` and `#11892`).
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --dir services/agent eval:chat:check`, `pnpm --dir services/agent eval:retrieval`.
- **Dependencies:** Item 6 (for retrieval eval cases).

---

### Item 8 — Tier 2 Read-Only Code Mode Sandbox (`QuickJS WASM`) for Compound Queries

- **Phase:** 4 · **Size:** L · **Zone:** `agent`
- **Who feels it & how:** Multi-venue managers and hosts asking compound analytical or cross-domain questions (_"Which VIPs arriving after 7 have allergies or unpaid deposits, and which patio tables are free?"_) suffer 4–6 sequential LLM turns and hit `maxSteps: 6`. Code Mode collapses these into **1 LLM turn** with **80%+ fewer intermediate tokens**.
- **Exact files & symbols:**
  - `services/agent/src/services/code-sandbox-runner.ts` (`CodeSandboxRunner` interface + `QuickJsSandboxRunner` implementation using `quickjs-emscripten`, 16 MB memory limit, 1,000ms wall timeout, concurrency semaphore = 3, zero network/fs globals)
  - `services/agent/src/services/venue-read-sdk.ts` (read-only typed `venue.*` SDK bindings forwarding caller JWT + `x-acted-via: agent` to `reservations-api`, max 6 subrequests/run, RFC 7807 error throwing, output capped at 16 KB + `mcpResult` boundary escaping)
  - `services/agent/src/routes/gen-agent-code-mode.ts` (`run_venue_query` tool gated by `BOT_CODE_MODE_ENABLED` env flag, exposing compact `.d.ts` contract)
  - `services/agent/Dockerfile` & `package.json` (verify WASM asset bundling cleanly in Docker runner stage; zero native compilation)
- **Acceptance criteria (TDD first):**
  - [ ] Sandbox security suite proves: infinite loop aborts cleanly at 1s timeout; memory bomb aborts cleanly at 16 MB without crashing Node; `fetch`/`process`/`require`/`fs` are undefined; zero write methods exist on `venue`; injected text in guest notes is boundary-escaped before returning to LLM.
  - [ ] Compound benchmark query (joining bookings + tables + waitlist + guest notes) resolves in **1 LLM turn** and **≤3.5s** with mocked upstream latency.
  - [ ] Concurrency test confirms 10 simultaneous calls queue safely behind the 3-slot semaphore with peak RSS increase <60 MB.
  - [ ] Feature flag `BOT_CODE_MODE_ENABLED=false` leaves existing behavior 100% untouched for instant rollback.
- **Verification:** `pnpm --filter @mbe/agent test`, Docker build smoke check, `eval:chat:check` (comparing Code Mode vs grouped tools on compound cases).
- **Dependencies:** Item 2, Item 7.

---

### Item 9 — Public Guest Concierge Bot on Booking Widget & Public Menus

- **Phase:** 4 · **Size:** L · **Zone:** `agent` + `hospitality` + `reservations`
- **Who feels it & how:** Guests on `/book/:venueSlug` and `/menu/:venueSlug` currently have zero AI help and must navigate a rigid 4–5 step form without getting quick answers on patio seating, dietary/allergen dishes, parking, or policies. This directly delivers `PRODUCT.md`'s #1 hospitality theme (_"close the guest-facing loop"_).
- **Exact files & symbols:**
  - `services/agent/src/routes/public-guest-bot.ts` (`POST /public/venues/:slug/bot` — unauthenticated, venue-slug scoped, per-IP rate limit + per-venue guest daily cap `$0.15/day`, `maxSteps: 2`, `maxOutputTokens: 512`, read-only tools: public availability slots, published menus/allergens, `audience = 'guest_public'` `VenueKnowledgeEntry`)
  - `infrastructure/worker/routes-config.json` & `origin-proxy.js` (ensure `/public/venues/:slug/bot` routes through existing `RATE_LIMIT_PUBLIC` binding to `agent-api`)
  - `apps/hospitality/src/components/booking-widget/GuestConciergeSheet.tsx` & `PublicBookingPage.tsx` & `PublicMenuPage.tsx` (lightweight "Ask the venue" pill + bottom sheet/drawer; tappable slot chips invoke `BookingWidget` prefill callback for `date`, `partySize`, `timeSlot`, optional `tableId`/section)
  - `apps/hospitality/src/components/settings/GuestBotSettingsCard.tsx` (opt-in `VenueSettings.guestBotEnabled` toggle; default `false`, enabled on demo venue)
- **Acceptance criteria (TDD first):**
  - [ ] Unauthenticated guest can ask a combined availability + menu/policy question and receive live open slots + grounded menu/policy citations without logging in.
  - [ ] Tapping a returned slot chip prefills `BookingWidget` (`date`, `partySize`, `timeSlot`) and lets the guest complete booking + deposit via the existing verified checkout flow (`ADR-040`); bot performs **zero writes**.
  - [ ] Security tests confirm Guest Bot returns 404/403 when `guestBotEnabled` is false, never exposes `staff_only` knowledge entries, never exposes other guests' PII, and survives prompt-injection attempts.
  - [ ] Dietary/allergen responses always include the venue allergen disclaimer and only cite items present in the venue's published menu.
  - [ ] Mobile (375px) and desktop Playwright E2E + axe accessibility tests pass across `en-US`, `es-MX`, and `fr-CA`.
- **Verification:** `pnpm --filter @mbe/agent test`, `pnpm --filter @mbe/hospitality test`, Playwright E2E on `/book/:slug`, `pnpm lint && pnpm typecheck`.
- **Dependencies:** Item 6 (Venue Knowledge Base + per-venue spend cap), Item 7 (Guest Bot safety eval cases).

---

## Rollout & Risk-Control Sequence

1. **Immediate (Phase 1 — Items 1–3):** Zero feature flags required; every change is strictly additive or fixes a broken UX path. Can run as 3 parallel `implement-queue` workers (`agent` + `hospitality`) with serial merge-train rollout.
2. **Next (Phase 2 — Items 4–5):** Ships Host Stand context, actionable nudges, composite reads, and `recentEntities`. Verify `gen-request-size.test.ts` and `eval:chat:check` on every PR.
3. **Foundation for Scale (Phase 3 — Items 6–7):** Ships Neon Postgres `tsvector` Knowledge Base + per-venue spend budgets + expanded eval harness. Run the single Owner live-eval session (`eval:chat --live --record-baseline`, `eval:mcp`, `eval:retrieval`) to lock baselines and decide with hard data whether `pgvector` HNSW + RRF is needed immediately or later.
4. **Step-Change Capabilities (Phase 4 — Items 8–9):** Dark-launch Tier 2 QuickJS Code Mode behind `BOT_CODE_MODE_ENABLED` (A/B compare latency/tokens/accuracy against grouped tools in Langfuse) and roll out the Public Guest Concierge Bot opt-in per venue (enabled first on the live demo venue).
