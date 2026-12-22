---
date: 2026-12-22
session: issue-13000-reinforcement-capture
action: Ran the blind `patch-only-security-reviewer` specialist on server-side diffs before merge (PR #13054) and executed the full 8-shard Hospitality E2E suite plus `scripts/check-hospitality-e2e-specs.mjs` before cutting over the V2 availability UI (PR #13037), even while unit tests were green
context: Both PRs (#13054 / #12842 and #13037 / #12840) passed initial unit tests and typechecks before these gates surfaced real defects that unit checks could not catch. Fixing them pre-merge prevented an unbounded rule array, a silent duration override bypass, a Playwright LIFO route hijack, and UTC date-drift regressions from landing on `main`.
pattern: Treat green unit tests as a precondition, not a substitute, for blind specialist review on server-side runtime changes and for running the full sharded E2E suite plus uncached spec fitness checks before merging UI cutovers.
---

## What these pre-merge gates caught while unit tests were green

**1. Unbounded `durationRules` and silent `durationOverride` bypass (PR #13054, #12842, `e610b1c74`).**
For changes touching `services/*/src/**`, `.claude/agents/patch-only-security-reviewer.md` runs first and blind (receiving only `PatchOnlySecurityReviewInput`, per `docs/agents/reviewer-contract.md` and `scripts/fast-path-decision.mjs`) so issue prose cannot anchor the review. On PR #13054, specialist review flagged two defects before merge that initial unit tests had missed, resolved in the follow-up commit (`fix(availability): cap durationRules, honor durationOverride, and add UI validation (#12842)`):

- **Unbounded rule array:** `durationRules` had no upper bound in the Zod schema. The fix introduced `MAX_DURATION_RULES = 20` in `packages/types/src/schemas/availability-config.ts`, enforced `.max(MAX_DURATION_RULES)` in both `availability-config.ts` and `availability-config-v2.ts`, and added 21-entry rejection tests in `availability-config.test.ts` and `availability-config-v2.test.ts`.
- **Silent override bypass:** When a staff member or experience supplied `durationOverride`, per-service `durationRules` remained attached on snapshot services and could override the venue-level rule written by `withDuration`. The fix added `stripDurationRules` in `services/reservations/src/services/availability.ts` and applied it across `weeklyScheduleServices`, `dateExceptions` (`kind === "different_hours"`), and v1 `scheduleServices` without mutating the snapshot.

**2. LIFO Playwright route hijack and UTC day drift during E2E cutover (PR #13037, #12840, `6315fb9eb`).**
Rebuilding the Manager availability pages replaced 20 legacy specs with `apps/hospitality/e2e/availability-v2.spec.ts` and updated `FULL_HOSPITALITY_SHARDS` weights in `scripts/e2e-select-specs.mjs` (8 shards). Running the full Hospitality E2E suite alongside the uncached `scripts/check-hospitality-e2e-specs.mjs` fitness check surfaced issues before cutover:

- **LIFO route collision on `POST .../closures/impact`:** Playwright matches `page.route()` handlers last-in, first-out. A generic reopen pattern (`.../closures/[^/?]+$`) registered after the impact handler matches `.../closures/impact` and intercepts it unless excluded. In `apps/hospitality/e2e/availability-v2.spec.ts`, `V2_REOPEN` uses the negative lookahead `/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures\/(?!impact$)[^/?]+$/` and falls back for non-`DELETE` methods; in `apps/hospitality/e2e/api-mocks.ts`, the shared reopen mock also returns `route.fallback()` for non-`DELETE` requests.
- **Timezone drift guard on E2E fixtures:** `scripts/check-hospitality-e2e-specs.mjs` runs uncached in `repo-audit` (because `apps/hospitality/turbo.json` excludes `e2e/**/*.spec.ts` from Vitest task hashing) and forbids bare UTC `toISOString().slice(0, 10)` calls that roll to tomorrow at 16:00/17:00 Pacific. Both `apps/hospitality/e2e/availability-v2.spec.ts` and the V2 mocks in `apps/hospitality/e2e/api-mocks.ts` use `localDay()` from `apps/hospitality/e2e/local-day.ts`.

## Why this is worth reinforcing

Unit tests verify the cases their author thought to encode. A blind specialist reviewer inspects the diff for missing invariants (input bounds, override precedence) without anchoring on the PR narrative. The full sharded E2E suite plus uncached fitness checks exercise real HTTP route ordering and calendar-day assumptions across the entire suite—properties unit tests do not model.

## How to apply

- Keep `patch-only-security-reviewer` first and issue-blind on every diff touching `services/*/src/**` or `infrastructure/worker/**`, and treat a `BLOCK` verdict as a hard pre-merge hold.
- When adding parameterized `page.route()` handlers in Playwright (such as `.../closures/[^/?]+$`), guard both path (e.g. `(?!impact$)`) and HTTP method (`route.fallback()`) against colliding with sibling endpoints under LIFO matching.
- Run `node scripts/check-hospitality-e2e-specs.mjs` and the full 8-shard Hospitality E2E suite on UI cutovers that replace specs or edit shared mocks in `apps/hospitality/e2e/api-mocks.ts`, and construct all test fixture dates with `localDay()`.
