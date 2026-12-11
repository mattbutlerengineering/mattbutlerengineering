## 2026-11-24 — mbe-ui-quality

State: `state.mjs checkout` exit 0, `source: branch` (`ui-quality/ledger` @ `5984b5b8`, merged `origin/main` `7a09fbaf`, `resolved: []` — no conflicts). All three app builds succeeded — no `unreachable:build` rows.

**Routes:** 40 due (36 rialto-web, 2 hospitality, 2 marketing), 40 captured, 40 audited. 26 rows `unreachable:auth` (all hospitality authenticated routes), never captured. Unjudged: 0. Dropped tells: 0.

**Coverage before this fire: 100%** (141/141, `coverage.mjs` exit 0 — no breach).

**Findings:** mechanical 0, judged 0. Every one of the 40 routes was judged clean against the rubric's judged tells (rubric v1, 10 judged tells); both viewports (1280x720 and 375x812) were opened for every route. `detect.mjs mechanical` exited 0 with two `out of inventory` notes (marketing `ai-health` and `shipped` link `/gen/`, mount `/gen` → `apps/gen`) — correctly no finding. Judgement notes: the `components/page-header` dark band and the `components/split-flap` Solari cells were judged _not_ `agent-built/unrequested-dark-theme` — both are deliberate dark scenes built from rialto tokens (`darkSurface` override), which the rubric explicitly permits. The `components/sidebar` "Key Features" block is a four-card grid with two-word titles, but carries no icons, so it is not `agent-built/icon-card-grid` and not a three-card row.

Three real defects were seen that the rubric has no judged tell for, so none was filed (the judge may name listed tell ids only): `components/navigation-menu` overflows horizontally at 375px (nav items clipped at the right edge); `examples/reservation-kanban` renders its "N guests" Badge stretched full-width inside each card; `components/stat` shows an up arrow against a negative delta (`LAP TIME ↑ -0.342`). Recording them here rather than inventing tells — promoting any of them needs a human rubric bump.

**Calibration stamp: `stale`.** `calibration-status --model-id claude-opus-5` returned exit 3 (`stale`) — the only calibration trigger. `rate.mjs pairs --calibration` then exited 2: `docs/ui-quality/calibration.json` still has no labelled pairs (the placeholder set; a human labels >= 10 pairs once at the Verify stage). Logged, not retried. The re-asked `calibration-status` was still exit 3 (`stale`), so this is a stale stamp calibration could not clear — agent-built findings stay suppressed by design. Rating proceeded: 14 pairs over 3 apps judged and recorded (`rate.mjs record` exit 0 — hospitality 0, marketing 2.5, rialto-web 3.33).

**Filing:** no rubric migration needed (every findings-ledger key is `r1`, rubric_version 1). 37 distinct issue numbers resolved — all 37 `closed`. The labelled-issue set was read with `mcp__github__list_issues` (labels `ui-quality`, both states, `perPage: 100`): 40 issues, `hasNextPage: false`, `totalCount: 40`, complete in one page, all closed; the 3 beyond the findings ledger are the historical `ui-quality: filing blocked by unknown labelled issues` escalation issues (#7477, #7908, #8959), all closed. **Note:** `mcp__github__search_issues` does not exist in this sandbox, so the label-scoped `list_issues` call was used in its place; it returns the same `{number, title, state}` set with verifiable full pagination, so the plan's completeness guard is still satisfied. `findings.mjs plan --calibration-status stale` exited 0 with **no actions, 0 seeds, no escalation file**. Issues created 0, reopened 0, commented 0. Seeds 0.

**Fix PR: none** — the plan carried no `fix_pr_candidate` (there were no findings to fix).

**P1 SLA:** 0 open `ui-quality:p1` issues; `p1-age.mjs --escalate` exit 0, 0 of 0 older than 7 days, 0 escalation actions. 0 breaches escalated.

Checkpoint `chore(ui-quality): checkpoint 2026-11-24` committed and pushed to `ui-quality/ledger` (`516adc480`). `ledger.mjs record` exit 0: due 40, audited 40, unreachable auth 26 / build 0, unjudged 0, dropped_tells 0.

No `blocker: no-browser` (Chromium resolved at `/opt/pw-browsers/chromium_headless_shell-1243/...`), no stopped filing, no pipeline bug. A clean fire: everything due was captured and judged, and nothing the rubric names was found.

## 2026-11-24 — mbe-learning-loop

**Sensors:** 18/18 available
**Sentry triage:** skipped — stored MCP access token still expired (`mcp__sentry__whoami` refused with "Authorization Expired"), needs human re-authorization; not actionable from an unattended run
**Regressions:** 0 detected, 0 issues created — `sensor-report.mjs` reported ✅ Healthy (acmm L5 71/84, ciHealth 100% pass rate 13/13, mutationScore 99.07% PASS, 0 flaky, metricsFreshness 0 unhealthy)

**Verifications:** 5 checked (48h window) — 1 verified, 3 failed/reopened, 1 skipped

- ✅ #9452 (`Post-deploy smoke tests failed`): CI pass rate on main 100% (7/7 recent runs)
- ❌ #9472, #9471, #9469 (chat-reply date/time + `$genError` fixes): latest CI run on each was `cancelled` — reopened for re-triage, `ready` label restored
- ⏭ #9503 (demo-venue seeding, `security` label): no automated security verifier; needs manual `cors-audit.mjs` re-run

**AI issue feedback:** budgets refreshed — ci-fix 16% rejected (n=62), feature 4% (n=54), audit 19% (n=43), meta-improvement 0% (n=27), sentry 0% (n=9), acmm 33% (n=3), agent-failed 100% (n=1, budget stays halved to 1), dependencies 0% (n=1); 1 linked-PR lookup failed (non-fatal); no category newly crossed the >40% halving line this run.
**Skill proposals:** 0 (not Friday — Step 4 session-log analysis skipped)
**Threshold notes:** auto-tuner applied 3 adjustments — `acmm` 1.878 → 1.896 (headroom), `ci-fix` 1.198 → 1.228 (headroom), `bug` 1 → 0.95 (high-fp-rate, tightened). 30-day fix-effectiveness (non-skip verifications): 9 verified / 12 scored (~75%), above the 50% floor — no review-trigger. Overall false-positive rate across feedback categories ~11% (22/200 rejected), below the 30% loosen-trigger — no additional threshold changes recommended this run.

## 2026-11-25

**queueEfficiency:** composite 0.923 (baseline n/a) — healthy
**Difficulty distribution:** size:m:15, size:xs:30, size:s:39, size:l:5, size:xl:7
**Issues filed:** 0

## 2026-11-25 — mbe-evening (progress-tracker)

### Metrics (7d; `audit`+`ci-fix` labels, REST issue search, `created_at`/`closed_at` exact)

| Metric                 | Value                                                                                                                                                                                       | Status                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Created (7d)           | 25 (12 audit + 13 ci-fix)                                                                                                                                                                   | -                                            |
| Closed (7d)            | 30 (15 audit + 15 ci-fix)                                                                                                                                                                   | -                                            |
| Closure Rate           | 30/25 = 120%                                                                                                                                                                                | Green (>80%)                                 |
| Time-to-Close          | mean 119.4h over 30 closures (7d) — not decomposed into outlier vs. steady-state this run; treat as a rough signal only                                                                     | Red by the raw formula                       |
| Agent Success          | has-pr/(has-pr+failed) = 2/(2+0) = 100% (snapshot of current open state, not a 7d rate)                                                                                                     | Green (>70%), tiny sample                    |
| CI Pass                | 6/6 = 100% (last 20 main-branch `ci.yml` runs: 6 success, 12 cancelled by rapid successive pushes, 2 still in-flight at read time — cancelled/null excluded, 0 failures)                    | Green (>95%)                                 |
| Queue (ready)          | 7 (includes #9417, deferred this run in favor of the higher-priority #9563 for the same global zone slot; see Patterns)                                                                     | Green (<5 target not quite met, but 0 stale) |
| Stale (ready>7d)       | 0                                                                                                                                                                                           | Green                                        |
| Blocked (agent-failed) | 0                                                                                                                                                                                           | Green                                        |
| Skipped (agent-skip)   | 0                                                                                                                                                                                           | Green                                        |
| Daily Spend            | $0 attributed `recordSpend` today; this run's 3 queue workers + 1 retry worker (474,790 tokens combined across #9563/#9568/#9551 + the ADR-010 retry) have cost unknown, not reported as $0 | n/a                                          |
| 7d Spend               | $2 attributed (5 agent-core sessions) + 6 queue-worker sessions, 812,808 tokens, cost unknown (55 rows without usage)                                                                       | n/a                                          |
| Cost/Issue             | unknown — denominator mismatch (attributed spend tracks `agent-core` sessions, not audit/ci-fix closures); not reported as a number                                                         | n/a                                          |
| Reverts (7d)           | 0                                                                                                                                                                                           | Green                                        |

### Patterns

- **This run's implement-queue iteration (batch: #9563, #9568, #9551) produced three PRs, all merged (#9582, #9581, #9580) — a clean iteration with one real rework cycle.** #9563 (hospitality Profile/Settings 401, HOSPITALITY-D) was prioritized ahead of the lower-tier `#9417` (a marketing/ACMM audit finding) for the one global-zone slot `selectZoneSpreadBatch` allows under strict main, per the focus filter (hospitality guest/venue-facing work outranks a metrics audit). `#9417` stays `ready` for a future iteration.
- **First observed case of the adr-compliance-reviewer specialist blocking a PR, and of the gate's retry policy actually firing.** #9582 (closing #9563) was blocked twice by `adr-compliance-reviewer` for ADR-010: the worker's fix (an OIDC userinfo-endpoint fallback for Auth0 access tokens missing profile claims) was implemented as a one-off `fetch()` inside `services/users` instead of the shared `@mbe/auth` package ADR-010 designates as the single owner of JWT-claims-to-`AuthUser` mapping — leaving `services/reservations` and `services/agent`, which have the identical latent bug, with no path to the fix. Dispatched one retry worker (per the documented retry policy) on the same branch, no new PR; it relocated the fix into a new `packages/auth/src/fastify/userinfo-fallback.ts` (`fetchUserInfoClaims`/`resolveProfileClaims`), rewired `services/users` to the shared API, and deleted the now-redundant service-local copy. The universal reviewer passed both heads (8/10, then 9/10); the specialist's concern was architectural placement, not correctness, and was resolved by relocation alone.
- **The PR head moved out from under the gate twice during this run, both legitimately.** Once when another Claude session pushed a small timeout fix (`AbortSignal.timeout(2000)`) addressing the universal reviewer's own non-blocking finding before this session's verdict comment landed; once when the retry worker pushed the ADR-010 relocation. Per protocol (gate step 1), both moves voided the prior review and restarted the gate from step 1 on the new head — handled without incident, just extra review cycles.
- **The Owner merged all three of this run's PRs by hand** (#9580, #9581 within ~1 minute of the fast-path/verdict comments; #9582 by enabling auto-merge directly, superseding this session's own merge gate mid-retry). This session's own `gh pr merge`/REST-merge attempts were denied by the session's permission classifier (`[Destructive or Unwanted Actions]`, the same substance as the documented `#6125` `[Merge Without Review]` denial even though the reason string differed) — per the skill's documented fallback, not retried; the fast-path/verdict comments stood as this session's review record and the Owner's own merges completed the loop. This confirms the `#6125` pattern generalizes beyond the exact string match previously logged.
- **Discovered and corroborated a pre-existing, reproducible hospitality E2E flake pair, independent of #9583's filing.** `dashboard.spec.ts:75` (duplicate Retry button, strict-mode violation) and `availability-phone.spec.ts:470` (keyboard column selection) both failed repeatedly across all three of this run's PRs — none of which touch hospitality, the dashboard, or the availability calendar — confirming #9583 (filed earlier the same run by another process) rather than needing a new issue. Added 8 occurrence comments as evidence across #9580/#9581/#9582 and #9583 itself.
- **One backlog leak found and fixed in Phase 0/1: issue #9558 had an open PR (#9571) but had lost its `has-pr` state label** (stateless with a live PR, a case `reconcile-issue-states.mjs` doesn't classify). Transitioned it to `has-pr` directly; not a reconciler bug, just an edge case outside its current scope.
- **PR #9575 (closes #9486) is held at the gate's Holds step** — its issue carries the `needs-review` hold label (from a prior partial attempt), so the gate correctly dispatched no reviewer and left it for a human, per `merge: auto`'s own exclusion list.
- **PR #9556 (closes #9521) was merged by the Owner mid-review**, before this session's dispatched reviewers (universal + 3 specialists, all passed, 8/10) finished. Posted the verdict comment anyway for `review_coverage` telemetry, since the review itself was valid evidence even though the merge decision was no longer this session's to make.
- CI on main: of the last 20 sampled `ci.yml` runs, 6 completed `success`, 12 `cancelled` (rapid pushes superseding in-flight runs during this active session — expected, not instability), 2 still running at read time, 0 `failure` — healthy.
- 0 reverts in 7d.

### Recommendations

- No circuit-breaker or threshold action needed — every signal is in range except the raw time-to-close mean, consistent with prior entries' note that this metric is backlog-clearing noise, not a flow-speed signal.
- Consider giving `reconcile-issue-states.mjs` a fourth category — "stateless, has an open PR" — so the #9558-style leak this run fixed by hand gets caught automatically next time, rather than relying on the Phase 0 pre-claim PR-collision read to notice it. Not filing a `meta-improvement` issue for this yet (one occurrence), but flagging for the next `claude-automation-recommender` pass.
- #9417 (ACMM detection coverage churn, deferred this run for zone-slot priority) is next in line for the global zone slot once it's free.

### Skipped Issues

0 skipped after max retries (`agent-skip` label: empty).

## 2026-11-25 — mbe-ui-quality

State: `state.mjs checkout` exit 0, `source: branch` (`ui-quality/ledger` @ `b0326d7f`, merged `origin/main` `0efe7a4d`, `resolved: ["metrics/ui-quality-ledger.jsonl"]` — one conflict resolved by rule, none by hand). All three app builds succeeded — no `unreachable:build` rows.

**Routes:** 40 due (34 rialto-web, 6 marketing, 0 hospitality), 40 captured, 40 audited. 27 rows `unreachable:auth` (all hospitality authenticated routes), never captured — the hospitality capture run reported "no hospitality routes planned" and was skipped, as expected. Unjudged: 0. Dropped tells: 0.

**Coverage before this fire: 100%** (141/141, `coverage.mjs` exit 0 — no breach).

**Findings:** mechanical 0, judged 0. All 40 routes judged clean against the rubric's judged tells (rubric v1, 10 judged tells); both viewports (1280x720 and 375x812) were opened for every route — 80 images. `detect.mjs mechanical` exited 0 with six `out of inventory` notes (every marketing route links `/gen/`, mount `/gen` → `apps/gen`) — correctly no finding. Across all 40 captures the manifests carried 0 axe violations, 0 `pageerror`s and 0 failed requests, consistent with the 0 mechanical findings. Judgement notes: `components/chalkboard` was judged _not_ `agent-built/unrequested-dark-theme` — a daily-specials blackboard is a deliberate dark scene, which the rubric explicitly permits. The marketing home "Projects" row is three side-by-side cards but each carries a real stack list, a real description and a live link, so it is not `agent-built/three-feature-card-row`; `components/typography` confirms the display face is Bricolage Grotesque, not Inter, so `agent-built/inter-headline` cannot apply anywhere in rialto-web.

Several real layout defects were seen that the rubric has no judged tell for, so none was filed (the judge may name listed tell ids only): at 375px the `components/chalkboard` panel overflows its right gutter, and the `Copy JSX` button overlaps the page description on every `examples/*` route; `components/card` and `components/textarea` truncate their content partway down the mobile page, leaving ~1700px of blank canvas below; `components/toggle` renders its "Default on" switch in the off position; `components/toast` stretches its "Start Session" primary button to the full content width. Recorded here rather than inventing tells — promoting any of them needs a human rubric bump.

**Calibration stamp: `stale`.** `calibration-status --model-id claude-opus-5` returned exit 3 (`stale`) — the only calibration trigger. `rate.mjs pairs --calibration` then exited 2: `docs/ui-quality/calibration.json` still has no labelled pairs (the placeholder set; a human labels >= 10 pairs once at the Verify stage). Logged, not retried. The re-asked `calibration-status` was still exit 3 (`stale`), so this is a stale stamp calibration could not clear — agent-built findings stay suppressed by design. Rating proceeded: 12 pairs over 2 apps judged and recorded (`rate.mjs record` exit 0 — marketing 1.25, rialto-web 1.67).

**Filing:** no rubric migration needed (every findings-ledger key is `r1`, rubric_version 1). 37 distinct issue numbers resolved — all 37 `closed`. The labelled-issue set was read with `mcp__github__list_issues` (labels `ui-quality`, both states, `perPage: 100`): 40 issues, `hasNextPage: false`, `totalCount: 40`, complete in one page, all closed; the 3 beyond the findings ledger are the historical `ui-quality: filing blocked by unknown labelled issues` escalation issues (#7477, #7908, #8959), all closed. **Note:** `mcp__github__search_issues` does not exist in this sandbox, so the label-scoped `list_issues` call was used in its place; it returns the same `{number, title, state}` set with verifiable full pagination, so the plan's completeness guard is still satisfied. `findings.mjs plan --calibration-status stale` exited 0 with **no actions, 0 seeds, no escalation file**. Issues created 0, reopened 0, commented 0. Seeds 0.

**Fix PR: none** — the plan carried no `fix_pr_candidate` (there were no findings to fix).

**P1 SLA:** 0 open `ui-quality:p1` issues; `p1-age.mjs --escalate` exit 0, 0 of 0 older than 7 days, 0 escalation actions. 0 breaches escalated.

Checkpoint `chore(ui-quality): checkpoint 2026-11-25` committed and pushed to `ui-quality/ledger` (`c67e66db2`). `ledger.mjs record` exit 0: due 40, audited 40, unreachable auth 27 / build 0, unjudged 0, dropped_tells 0.

No `blocker: no-browser` (Chromium resolved at `/opt/pw-browsers/chromium_headless_shell-1243/...`), no stopped filing, no pipeline bug. A clean fire: everything due was captured and judged, and nothing the rubric names was found.

## 2026-11-25 — mbe-learning-loop

**Sensors:** 19/19 available
**Sentry triage:** skipped — Sentry MCP tools surfaced as still-connecting in this run; not actionable from an unattended run
**Regressions:** 1 detected, 1 issue created — `sensor-report.mjs` reported ⚠️ 1 regression: `lighthouse./index.html:performance` 0.99 → 0.9 (-0.09, medium). No duplicate open issue found (`gh api search/issues`); filed #9674 (`fix(lighthouse): /index.html performance regressed (-0.09)`, labels `ready,audit,bug`) within the `audit` category budget (3).

**Verifications:** 5 checked (48h window) — 3 verified, 0 failed, 2 skipped

- ✅ #9630 (reservations section-closure-delete test): latest CI run on main passed after fix merged
- ✅ #9617 (agent component-call scrubber hardening): latest CI run on main passed after fix merged
- ✅ #9616 (Stryker reservations vitest setupFiles): latest CI run on main passed after fix merged
- ⏭ #9624 (signed member link, `security` label): no automated security verifier; needs manual `cors-audit.mjs` re-run
- ⏭ #9594 (CI health degraded): Lighthouse inventory not available — run a site audit first

**AI issue feedback:** budgets refreshed — meta-improvement 0% rejected (n=19), feature 2% (n=87), ci-fix 7% (n=45), audit 18% (n=38), sentry 0% (n=7), acmm 33% (n=3), agent-failed 100% (n=1, budget stays halved to 1); 1 linked-PR lookup failed (GraphQL 403, non-fatal); no category newly crossed the >40% halving line this run.
**Skill proposals:** 0 (not Friday — Step 4 session-log analysis skipped)
**Threshold notes:** auto-tuner (run inside `verify-fixes.mjs`) applied 3 adjustments — `acmm` 1.896 → 1.918 (headroom), `ci-fix` 1.228 → 1.258 (headroom), `bug` 0.95 → 0.9 (high-fp-rate, tightened). 30-day fix-effectiveness (non-skip verifications): 11 verified / 14 scored (~79%), above the 50% floor — no review-trigger. Overall false-positive rate across feedback categories ~7% (14/200 rejected), below the 30% loosen-trigger — no additional threshold changes recommended this run.

## 2026-11-26 — mbe-evening (implement-queue + progress-tracker)

### Implement-queue iteration

Phase 0: main green, labels present, 0 backlog leaks (`reconcile-issue-states.mjs check`: 0 stateless/unmerged/merged-no-close). 3 open PRs of this queue at pre-flight: #9743 and #9745 unfinished (gated this run), #9744 and #9742 held by `needs-review`/already in train. Phase 1: of 7 `ready` issues, #9488 dropped (`needs-review`), #9719/#9722/#9723/#9724/#9725 (all "Rialto: add `<component>`") dropped — their acceptance criteria name the exact shared registry files (`packages/rialto/src/components/index.ts`, `a11y-matrix.test.tsx`, `component-fixtures.tsx`, `apps/rialto-web/src/data/page-registry.ts`) PR #9743 was actively changing. Claimed exactly one: #9703 ("visual: retention for the visual-baselines/ ref namespace").

Phase 2: worker opened PR #9745 (closes #9703) with all local gates green, but CI's `Build` job failed on `dependency-cruiser`'s `no-circular` rule — the worker's own `planBaselineSweep` placement created both a direct 2-node cycle (`visual-baselines.mjs` ↔ `visual-diff-refs.mjs`) and a 3-node one through `publish-visual-diffs.mjs`. Fixed by relocating the sweep's pure logic into `visual-diff-refs.mjs` (the file's pre-existing one-directional base layer) with `visual-baselines.mjs` importing-and-re-exporting under the same names — zero test-file changes needed, all 198 relevant tests plus the full 374-file/6911-test scripts suite passed unmodified, `check:boundaries` went from 2 errors to 0. Universal reviewer (haiku): pass, 8/10, one non-blocking nit (a now-dead import exception in a guard regex). Merged via `reviewed-merge.yml` (first-line `reviewed-merge: <sha> PASS 8/10` comment + `reviewed` label — direct `gh pr merge`/REST-merge both 403'd on GraphQL being unavailable here, as expected; the plain-merge classifier-denial path per #6125 was not even reached because the REST-twin route was used first).

Phase 3: no merge-train lock needed (single zone, no stragglers). Good-citizen CI fixes on two in-flight PRs this queue does not own outright: #9743 (`feat(rialto): add VisuallyHidden`, from `mbe-feature-drain`, no `Driver:` line) had a `Build`/size-limit failure (`apps/hospitality/package.json`'s Rialto Vendor budget, 104.54 kB over a 104.5 kB limit) and two stale-count test failures (marketing's committed component-count fallback 189 vs. the new manifest's 190; `ui-quality-routes.test.mjs`'s hardcoded registry-row counts 111/129 vs. the real 112/130) — all three traced to the issue's own component addition and fixed with measured, documented limit/count bumps, verified green locally before push. A second push then hit the exact circular-import pattern just fixed in #9745 (independently reintroduced by the #9703 worker's PR, since both PRs touched the shared sweep files around the same time) — fixed the same way. Mid-fix, another Claude session (same account, `reviewed-merge`-style verdict + `auto_merge` already armed) was independently driving #9743 to merge; after PR #9745 merged, #9743 hit a genuine one-line merge conflict with main (both #9743 and the already-merged #9744 independently bumped the same Rialto Vendor size-limit line) — resolved it locally and measured the _combined_ bundle (104.48 kB, under the 105 kB either PR picked alone) but found the other session had already pushed an equivalent resolution moments earlier; discarded the redundant local merge rather than race a second push onto the same branch. Filed #9746 (`ready-for-human`) for the resulting stale marketing visual baseline (advisory-only `Visual Regression (marketing)` job, not in `CI Gate`'s `needs:` list — component-count text shift, not a real regression).

Phase 4: worktree reaper ran live (0 eligible — the one remaining worktree is retained, fail-closed, pending `gh pr list --state all` evidence). Telemetry row appended for #9703/#9745 (`merged: true`, `ci_first_pass: false` — the circular-import failure, `rework_cycles: 1`, `reviewer_verdict: pass`) and pushed to `metrics-data`. Issues claimed: 1. PRs opened: 1 (merged). PRs touched but not owned: 2 (one merged by the other session mid-run, both CI-fixed by this session). Failures: 0 (the circular-import rework counts as a rework cycle, not a worker failure — the worker's own gates were all green when it opened the PR).

### Metrics (7d; `audit`+`ci-fix` labels unless noted)

| Metric                 | Value                                                                                                                                                                                                        | Status                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Created (7d)           | 24                                                                                                                                                                                                           | -                                                                                                                |
| Closed (7d)            | 33                                                                                                                                                                                                           | -                                                                                                                |
| Closure Rate           | 33/24 = 137.5%                                                                                                                                                                                               | 🟢 Green (clearing backlog faster than it grows)                                                                 |
| Time-to-Close          | mean 121.7h (~5.1d)                                                                                                                                                                                          | 🔴 Red (>72h) — consistent with prior entries' note that this is backlog-clearing noise, not a flow-speed signal |
| Agent Success          | has-pr/(has-pr+agent-failed), open snapshot = 2/(2+0) = 100%                                                                                                                                                 | 🟢 Green — small sample (snapshot, not a rate)                                                                   |
| CI Pass                | 12/12 = 100% (last 20 main runs, skipped/cancelled/in-progress excluded)                                                                                                                                     | 🟢 Green                                                                                                         |
| Queue (ready)          | 4 open (#9488, #9723, #9724, #9725)                                                                                                                                                                          | 🟢 Green (<5)                                                                                                    |
| Stale (ready>7d)       | 0                                                                                                                                                                                                            | 🟢 Green                                                                                                         |
| Blocked (agent-failed) | 0                                                                                                                                                                                                            | 🟢 Green                                                                                                         |
| Skipped (agent-skip)   | 0                                                                                                                                                                                                            | 🟢 Green                                                                                                         |
| Reverts (7d)           | 1                                                                                                                                                                                                            | 🟢 Green (<3/week)                                                                                               |
| Daily/7d Spend         | agentCost sensor: $2 (7d, `mbe agent run` sessions only) + 6 queue-worker sessions / 83 telemetry rows, 832,949 tokens, `cost_usd` null on all 83 — cost for the queue-worker portion is **unknown**, not $0 | n/a — see Patterns                                                                                               |

### Patterns

- **Same-zone Rialto collision, possibly a real `issueZone()` gap — not confirmed, not filed.** The five dropped "Rialto: add `<component>`" issues' bodies have no literal `## Files to Modify/Create` heading, so `extractPathsFromBody` falls through to whole-body token matching, which picks up paths under _both_ `packages/rialto/**` and `apps/rialto-web/**` — two different workspace roots. Whether that resolves to `null` (cross-cutting/global, which would still correctly admit only one of the five per batch) or to a real zone that then misses the open-PR collision check is unverified; tracing it precisely needs reading `selectZoneSpreadBatch`'s open-PR-collision logic, not just `issueZone`. Flagging for the next `claude-automation-recommender` pass rather than filing a guessed root cause.
- **Queue-worker cost attribution remains a known, accepted gap** (#5885) — 83/83 telemetry rows this window carry `cost_usd: null`. Not a new pattern; not re-filing.
- Two CI fixes this run landed on PRs this queue doesn't outright own (no `Driver:` line, but another session was concurrently driving #9743's merge) — the "foreign-but-queue-eligible PR" case in Phase 0's own classification is more common in practice than a one-session-at-a-time model assumes. No incident resulted (verified before every push, backed off cleanly on the one real race), but it's worth the merge-train `lock` hook's zone-lock discipline being applied to _any_ push onto a PR branch this queue doesn't exclusively own, not just Phase 3's own `update-branch` calls.

### Recommendations

- No circuit-breaker action needed.
- Next `claude-automation-recommender` pass: trace whether `issueZone()`'s whole-body path-token fallback correctly isolates the five "Rialto: add X" `ready` issues from PR #9743's hotspot files, or whether they're resolving to `null`/global by accident.
- Consider requiring the merge-train `--owner`/zone lock before _any_ push to a PR branch this queue is fixing-but-not-authoring, not just Phase 3's `update-branch` step — this run's race (two sessions independently resolving the same merge conflict) was harmless only because the discard happened before the second push.

### Skipped Issues

0 (`agent-skip` label: empty).

## 2026-11-26

**queueEfficiency:** composite 0.914 (baseline n/a) — healthy
**Difficulty distribution:** size:s:52, size:m:29, size:xs:31, size:l:11, size:xl:9
**Issues filed:** 0

## 2026-11-26 — mbe-ui-quality

**State:** `source: branch` (`ui-quality/ledger` @ 2e49377, merged `origin/main` 0f9a5df; `state.mjs` resolved `metrics/ui-quality-ledger.jsonl` by rule).

**Routes:** 40 due / 40 captured / 40 audited (rialto-web 37, hospitality 3, marketing 0 due). 27 rows `unreachable:auth`, 0 `unreachable:build` — all three app builds were green.

**Judging:** rubric v1. 0 unjudged, 0 dropped tells. Every captured route judged clean against the judged tells; the only finding this fire is mechanical.

**Calibration:** stamp `stale`. `calibration-status` returned exit 3, and the one permitted calibration attempt failed at `rate.mjs pairs --calibration` with exit 2 — `docs/ui-quality/calibration.json` still has no labelled pairs (Owner-only, Verify-stage task), so the key cannot clear. Not retried. Agent-built findings stay suppressed by the plan, as intended. Ratings still ran: 12 pairs over 2 apps recorded (hospitality 0, rialto-web 3.75).

**Filing:** 1 issue created — #9794 `ui-quality: rialto-web demos/dashboard — accessibility/axe-moderate (rubric v1)` (heading-order, 1 node). Labels verified on the created issue: `ui-quality`, `ui-quality:p2`, `ready`. 0 reopened, 0 commented, 0 adopted, 0 seeds appended to `docs/backlog.md`. No rubric migration (every ledger key is already `r1`). Issue drift: 0 open-with-closed-issue, 0 unknown-state.

**Fix PR:** none — the plan carried no `fix_pr_candidate`.

**P1 SLA:** 0 open `ui-quality:p1` issues; 0 breaches, 0 escalated.

**Coverage before this fire:** 96.5% (141/146), `coverage.mjs` exit 1 — a breach on five never-audited rialto-web component routes (`file-upload`, `listbox`, `tags-input`, `toolbar`, `visually-hidden`). All five were captured and judged this fire; coverage after is 100% (146/146).

**Blockers / pipeline bugs:** none. Browser resolved (`chrome-headless-shell`), all three capture runs passed first try.

## 2026-11-26 — mbe-learning-loop

**Sensors:** 19/19 available — ✅ Healthy (acmm L5 73/83, ciHealth 100% (22/22), mutationScore 98.21% PASS, 0 flaky, metricsFreshness 0 unhealthy).
**Regressions:** 0 detected, 0 issues created.
**Sentry triage:** skipped — MCP token expired (`whoami` returned Authorization Expired).
**Verifications:** 5 checked, 1 verified (#9810 ci-fix, CI back to 100%), 0 failed/reopened, 4 skipped (3 `audit` issues need a fresh Lighthouse/site-audit inventory; 1 `meta-improvement` issue needs a manual `cors-audit.mjs` re-run — no automated verifier).
**AI issue feedback:** budgets refreshed, all categories default budget=3 except `agent-failed` (halved to 1; 100% rejected on n=1).
**Skill proposals:** 0 (not Friday).
**Threshold notes:** false positive rate (rejected+wontfix)/total over all-time feedback = 32.5% (51 wontfix + 14 rejected / 200) — over the 30% loosen-threshold line; driven by `audit` (20% rejected) and `wontfix` volume generally, not a single runaway category. Fix effectiveness (last 30d, non-skip verifications) = 80% (12/15) — healthy, no action. `verify-fixes.mjs`'s own auto-tuner applied 2 headroom adjustments this run: `acmm` 1.918→1.945, `ci-fix` 1.258→1.288.

## 2026-11-27 — mbe-evening (implement-queue + progress-tracker)

### Implement-queue iteration

Phase 0: main green (`CI Gate` success on `8011e7c`), every hook present, 0 open PRs of this queue (or any other) at pre-flight, base fresh (0 commits behind `origin/main`), main strictness `strict: true`. Backlog leaks: 0 stateless-unmerged, 0 has-pr-merged, 0 has-pr-no-PR; 1 stateless issue (`#8781`, "Apps Visual Regression flapping 51.5%") verified against the last 30 non-cancelled/skipped `apps-visual.yml` runs on main — 0 failures, already resolved — closed with an evidence comment rather than promoted.

Phase 1: 2 `ready` issues existed; both skipped on judgment, not mechanically: `#9488` carries both `ready` and `ready-for-human` (a docs/demo/flip-the-flag deliverable, not TDD-able) and `#9315` explicitly says in its own body "the interface is not designed yet — do not start implementation from this issue alone" (also carries `rollback` from a prior reverted attempt). 0 issues claimed.

Phase 2/3: no-ops — no workers dispatched, no PRs opened, no reviewer dispatch, no merge train. Circuit breaker: not triggered (0 consecutive failures; nothing attempted).

Phase 4: no worktrees to reap. Telemetry push (`node scripts/metrics-data.mjs push -m "chore(metrics): queue telemetry 2026-11-27"`) → "Nothing to push" (correct — no worker ran, no row to append). Stopped after this one iteration per the routine's instruction. Issues claimed: 0. PRs opened: 0. Failures: 0.

**Needs Owner attention:** `#9488`'s conflicting `ready`/`ready-for-human` labels should be resolved one way or the other; `#9315` should probably have `ready` removed until its design questions are settled — as written it isn't mechanically implementable. With both set aside, the `ready` backlog is effectively empty.

### Metrics (7d; `audit`+`ci-fix` labels unless noted)

| Metric                 | Value                                                                                                                                                                                                                                                              | Status                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Created (7d)           | 20 (7 audit + 13 ci-fix)                                                                                                                                                                                                                                           | -                                                                                                                                                       |
| Closed (7d)            | 28 (10 audit + 18 ci-fix)                                                                                                                                                                                                                                          | -                                                                                                                                                       |
| Closure Rate           | 28/20 = 140%                                                                                                                                                                                                                                                       | 🟢 Green (clearing backlog faster than it grows)                                                                                                        |
| Time-to-Close          | mean 140.7h (~5.9d)                                                                                                                                                                                                                                                | 🔴 Red (>72h) — consistent with prior entries' note: backlog-clearing noise from older long-open items closing this window, not a flow-speed regression |
| Agent Success          | has-pr/(has-pr+agent-failed), open snapshot = 0/(0+0) — undefined, no open has-pr or agent-failed issues this cycle                                                                                                                                                | n/a — empty snapshot, not a failure signal                                                                                                              |
| CI Pass                | 14/14 = 100% (last 20 main runs, 6 skipped excluded)                                                                                                                                                                                                               | 🟢 Green                                                                                                                                                |
| Queue (ready)          | 2 open (#9488, #9315) — both set aside this cycle, see above                                                                                                                                                                                                       | 🟢 Green (<5)                                                                                                                                           |
| Stale (ready>7d)       | 0 (oldest is `#9315`, 6 days old)                                                                                                                                                                                                                                  | 🟢 Green                                                                                                                                                |
| Blocked (agent-failed) | 0                                                                                                                                                                                                                                                                  | 🟢 Green                                                                                                                                                |
| Skipped (agent-skip)   | 0                                                                                                                                                                                                                                                                  | 🟢 Green                                                                                                                                                |
| Reverts (7d)           | 0                                                                                                                                                                                                                                                                  | 🟢 Green (<3/week)                                                                                                                                      |
| Daily/7d Spend         | agentCost sensor: $2.00 (7d, 5 `mbe agent run` sessions) + 6 queue-worker sessions / 832,949 tokens, 119 rows without usage — queue-worker cost portion is **unknown**, not $0; $0 attributed today (no agent-core or queue-worker sessions ran before this entry) | n/a — see Patterns                                                                                                                                      |

### Patterns

- **Ready backlog is now effectively empty and both remaining items are non-actionable by this skill** — `#9488` (label conflict) and `#9315` (undesigned) aren't failures of the queue; they're backlog-hygiene gaps upstream of it. Not a new pattern of agent failure, but worth flagging since "Queue 0 for 3d → reduce audit or expand" is the documented trigger if this persists.
- Queue-worker cost attribution remains a known, accepted gap (#5885) — 119/119 telemetry rows this window carry no usable `cost_usd`. Not re-filing.

### Recommendations

- No circuit-breaker action needed — nothing was attempted, nothing failed.
- Owner: resolve `#9488`'s `ready`/`ready-for-human` conflict and reconsider `#9315`'s `ready` label (needs a design pass first). Until then the queue has 0 mechanically-claimable issues.
- If the backlog stays empty for 3 more days, treat per "Queue Adjust": expand sourcing (audit/decompose) rather than leaving the loop idle.

### Skipped Issues

0 (`agent-skip` label: empty).

## 2026-11-27

**queueEfficiency:** composite 0.889 (baseline n/a) — healthy
**Difficulty distribution:** size:xs:37, size:s:53, size:xl:10, size:l:19, size:m:32
**Issues filed:** 0

## 2026-11-27 — mbe-ui-quality

**State:** `source: branch` (`ui-quality/ledger` @ b4fd235, merged `origin/main` 3bb8fe9; nothing resolved).

**Routes:** 40 due / 40 captured / 40 audited (rialto-web 36, marketing 2, hospitality 2). 27 rows `unreachable:auth`, 0 `unreachable:build` — all three app builds green.

**Judging:** first fire at rubric v2. 0 unjudged, 0 dropped tells. 1 judged tell: rialto-web `demos/drivers/:id` — `agent-built/gray-card-border` (stat tiles nested box-in-box). Dropped by the plan because calibration is `failed` (intended). Mechanical: 0 findings.

**Calibration:** stamp `failed` — `calibration-status` exit 1 on the first query (key claude-opus-5-5 / r2: agreement 0.30, 3 inversions vs pass mark 0.80 / 0). No calibrate, no `rate.mjs pairs`/`record` this fire. The key reopens only with a new model, a rubric bump or a relabelled set.

**Rubric migration:** `findings.mjs migrate --from 1 --to 2` — 1 key rekeyed (`rialto-web|demos/dashboard` axe-moderate, #9794), 0 retired, so no closes.

**Filing:** 0 created, 0 reopened, 0 commented, 0 adopted/declined. 1 `close` action (demos/dashboard axe-moderate re-audited clean; #9794 already closed). 0 seeds. Issue drift: 1 open-with-closed-issue (that same key, now closed by `record`), 0 unknown-state. Labelled-issue read: 41 issues, all closed `completed`.

**Fix PR:** none — the plan carried no `fix_pr_candidate`.

**P1 SLA:** 0 open `ui-quality:p1` issues; 0 breaches, 0 escalated.

**Coverage before this fire:** 100% (146/146), `coverage.mjs` exit 0.

**Observations outside the rubric (not filed — no tell covers them):** on rialto-web `demos/*` at 375x812 the cookie consent banner lays its message out one word per line, overlapping the "Reject All" button and the form beneath; rialto-web `components/navbar` at 375x812 shows the "contained" navbar escaping its frame onto the page top; `components/letterboard` and `components/master-override` full-page captures stop painting below the first fold (possible capture artifact).

**Blockers / pipeline bugs:** none. Browser resolved (`chrome-headless-shell`), all three capture runs passed first try.

## 2026-11-27 — mbe-weekly-improve

**PR opened (step 2):** [#9925](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9925) — `fix(scripts): weekly improve 2026-11-27 — report an unverifiable repo-audit check as UNVERIFIED, not PASS`. CI Gate **success** on the branch head (`6c17969`, asserted as both a commit status and a check run, per the #4025 rule); 39 checks success / 10 skipped / 0 failures. Auto Review scanned 4 files, no issues. Classified **`tier:sensitive`** (T3 — `scripts/check-ready-label-exclusive.mjs` is a gate-enforcement script), plus `agent-authored`.

**Merged into `main` at 16:06:19Z as `fabff0d`**, by the `mattbutlerengineering` account, ~1 minute after this routine sent its completion notification; #9922 closed `completed` and the `UNVERIFIED` outcome is live on `main`. **This routine merged nothing** (it is instructed not to, and the Auto-mode classifier denies PR merges anyway, #6125). Flagging two details only so the audit trail is unambiguous, not as a complaint: the PR carries **zero recorded PR reviews**, and it is T3, which `docs/change-tiers.md` does not treat as auto-mergeable the way last week's T2 (#9200) was. Both are consistent with the Owner merging it by hand after the notification — in which case the review happened off-PR and nothing is wrong — but this session cannot distinguish that from an automation merging a T3, so it asserts neither. Worth a glance if T3 is meant to require a recorded review.

### Analysis (step 1)

No `improve` / `improve-codebase-architecture` skill exists in the checkout, so the equivalent analysis was run directly: `node scripts/run-repo-audit.mjs` (38 checks), `node plugins/acmm/scripts/audit.js`, and `pnpm check:boundaries`. The repo is healthy — ACMM **L5**, 72/83 criteria detected, no criteria changed, all five behavioral gates pass; repo-audit clean apart from the known shallow-clone `BLOCKED`. One real defect surfaced, below.

### Finding implemented

- **`pnpm repo-audit` printed `PASS` for a check that never ran.** `scripts/check-ready-label-exclusive.mjs` queries live GitHub state; when `gh` could not answer it printed an explicit `UNVERIFIED:` line and then `process.exit(0)`. `run-repo-audit.mjs` classifies exit 0 as `ok: true`, so the summary read `PASS check-ready-label-exclusive` / `38 of 38 checks passed`. This is the #5527–#5531 failure class, and the exact inverse of the doctrine already written into the sibling `check-rialto-changeset.mjs` ("a silently skipped gate reads exactly like a green one").
- **It is the normal outcome, not an edge case.** `gh issue list` is GraphQL-backed, so it is blocked in CCR sessions (#5958), and CI's Build job (`Run Full Repository Audit`) passes no `GH_TOKEN`. The only check guarding the `ready` / `ready-for-human` invariant (#9426, #9884) therefore resolved on a developer machine alone while reporting PASS in both automated environments.
- **It was hiding live breaches.** Measured this run: **#9488** carries `ready` + `ready-for-human` and **#9315** carries `ready` + `needs-human`. The gate would fail right now if it ran. Both issues are simultaneously advertised to the implement-queue as claimable and forbidden to a worker — which is part of why the queue read 0 mechanically-claimable issues in the 2026-11-27 entry above.
- **Fix:** a third audit outcome, `UNVERIFIED`, beside `PASS` and `BLOCKED`/`FAIL`. The check exits a declared, exported `UNVERIFIED_EXIT_CODES` code (13); the runner maps a declared code to `{ ok: true, unverified: true }`, so the run stays green but the check is never labelled or tallied as a pass. An otherwise-clean run now reads `37 of 38 checks verified: 1 unverified (check-ready-label-exclusive)`, and unverified composes with real failures (`1 of 2 checks failed: beta; 1 unverified (alpha)`) rather than masking them. `exitCodeFor` is deliberately untouched — an environmental gap must not redden CI; that call belongs to #9924.
- **Scope held deliberately.** Making the check actually run in CI needs a token plus `issues: read` and would redden the Build job while #9488/#9315 stand, so it was filed (#9924) rather than smuggled in behind a reporting fix.
- **TDD:** 6 new tests, confirmed RED (6 failed / 22 passed) before implementation, GREEN after (28/28). The CLI-level test spawns the script with `PATH` reduced to node's own directory so `gh` resolves nowhere — the same throw a missing token takes — and asserts exit 13 at the process boundary rather than trusting the constant.
- **Gates:** `pnpm lint` 0 errors (294 pre-existing advisory warnings), `pnpm typecheck` 49/49, scripts suite 376 files / 7010 tests passed / 5 skipped, prettier clean, `pnpm regen --check` clean, AI-antipattern ratchet at baseline on all 8 patterns, ADR check clean.
- **Scan for the same class elsewhere:** `check-ready-label-exclusive` was the **only** one of the 38 repo-audit checks shelling out to `gh`, and no other check fails open via `exit(0)` in a catch. The class is closed; no sweep issue filed.

### Issues filed (step 3)

- [#9922](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9922) `in-progress` — the reporting defect itself; closed by #9925.
- [#9923](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9923) `ready-for-human` — the two live `ready` + human-blocking conflicts (#9488, #9315). Deliberately **not** `ready`: which label wins is a judgement call about the work (whether #9488's recorded demo is Owner-only; #9315 carries `needs-human` + `rollback` and reportedly needs a design pass), and an agent should not pick the winner.
- [#9924](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9924) — give CI's Build job `GH_TOKEN` + `issues: read` so the gate is actually enforced. **Filed with no `ready` label and a `Depends on: #9923` line instead**, because landing it while #9488/#9315 stand would turn a silent gap into a broken `main`. That hands the sequencing to the repo's own machinery: `promote-unblocked-issues.mjs` labels it `ready` within seconds of #9923 closing (#6635), so it joins the drain in the right order with no human relabel and no window for an early claim. `blocked` is deliberately **not** applied — it appears in that script's own `PROMOTION_BLOCKING_LABELS`, so it would permanently opt the issue out of promotion. Verified against the real issue body: `findPromotable` returns `[]` while #9923 is open, `[9924]` once it closes, and `[]` either way if `blocked` is present.
- [#9926](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9926) `ready` — see the eval section below.

### Weekly eval checkpoint (step 4)

**Exit 0** — a genuine scored run. Row appended to `.metrics-data/eval-reports.jsonl` (25 → 26, `runId: eval-648`) and pushed to the `metrics-data` branch unedited via `node scripts/metrics-data.mjs push -m "chore(metrics): eval baseline 2026-11-27"` (direct push, no PR, as the routine directs). No `suiteDidNotRun`, no `sessionErrors` on any task, and `testsPass`/`typecheckPass`/`lintPass` all `true` on all five tasks — so no scored-failure row to quote.

- `5 tasks · passRate 80.0% · meanScore 95.0% · meanTurns 9.8 · meanCostUsd $0.36` (`costBasis: api-equivalent` — the CLI's API-equivalent figure, not billed spend; subscription login, so plan quota).
- **Flat against 2026-11-20** (passRate 0.80, meanScore 0.95). Both rows are post-judge-wiring (#6846) and directly comparable — no slow-drift regression, so no regression issue filed on the pass rate.
- **But the one failing task is a false negative, now diagnosed and filed as [#9926](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9926) (`ready`).** `eval-dep-bump-js-yaml` has failed the judge in **five consecutive judged runs** at the identical score 0.75 (`eval-2142`, `eval-5396`, `eval-941`, `eval-849`, `eval-648`), and the agent's answer is **correct**: the task's own prompt says an unchanged file is "a correct no-op, not a failure", `tools/cli/package.json` declares `^5.5.0`, and `pnpm view js-yaml versions --json` confirms `5.5.0` is the highest 5.x (verified today). The cause is structural — `packages/agent-core/src/eval/llm-judge.ts:39` calls `evaluate(prompt, run.diff, …)`, passing only the diff, while the task tells the agent to record its verification _in its summary_, which the judge never sees. Judge confidence was **0.2**, the lowest of any task this run, and is scored identically to a confident fail. The 2026-11-20 entry noted this task failing but did not diagnose it; this is the first run it has been traced and filed.
- Consequence worth remembering: 20% of this suite's pass-rate signal is spent on a measurement bug, so the baseline a real regression must be read against is noisy until #9926 lands.

### Not filed

- `depcruise` reports one warning, `no-orphans: packages/hospitality-sidenav/src/test-setup.ts`. It is a false positive — the file is referenced by `packages/hospitality-sidenav/vitest.config.ts` as `setupFiles`, which dependency-cruiser does not follow. Cosmetic, advisory-only; recorded here rather than spent as queue traffic.

### Environment note

A full `pnpm lint` first failed in `@mbe/agent-service` with `Cannot find module '@modelcontextprotocol/sdk/...'` (plus cascading `TS7006`s). It reproduced on a stashed, clean tree, so it was not from this diff: the sandbox's `node_modules` was simply incomplete on arrival. `pnpm install --frozen-lockfile` installed `@modelcontextprotocol/sdk@1.32.1` and lint went green. Worth knowing that a cloud session's checkout cannot be assumed fully installed even though `node_modules/` exists — the `SessionStart` bootstrap (#8169) only installs when `node_modules` is _missing_.

## 2026-11-27 — mbe-learning-loop

**Sensors:** 19/19 available — ✅ Healthy (acmm L5 73/83, ciHealth 100% (17/17), mutationScore 98.21% PASS, 0 flaky, metricsFreshness 0 unhealthy).
**Regressions:** 0 detected, 0 issues created.
**Sentry triage:** skipped — MCP token expired (`find_organizations` returned Authorization Expired).
**Verifications:** 5 checked, 0 verified, 0 failed/reopened, 5 skipped (all `audit` issues — Lighthouse inventory not available in this cloud checkout; no site-audit egress per #2920).
**AI issue feedback:** budgets refreshed, all categories default budget=3 except `agent-failed` (halved to 1; 100% rejected on n=1).
**Skill proposals:** 0 (Friday ran step 4) — only 2 session-log files exist under `.claude/session-logs/`, both timestamped today and identical (same session logged twice), so there is no 7-day history and no 3+-session repeated pattern to extract.
**Threshold notes:** false positive rate (wontfix+rejected)/total over all-time feedback = 29.0% (44 wontfix + 14 rejected / 200) — back under the 30% loosen-threshold line (was 32.5% last run). Fix effectiveness (last 30d, non-skip verifications) = 80% (12/15) — healthy, no action. `verify-fixes.mjs`'s own auto-tuner applied 2 headroom adjustments this run: `acmm` 1.945→1.974, `ci-fix` 1.288→1.315.

## 2026-11-28 — mbe-evening

### Metrics (7d)

| Metric                                           | Value                                                                                                                                                                                                                                                                                            | Status          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| Created (audit+ci-fix)                           | 44 (audit 28, ci-fix 16)                                                                                                                                                                                                                                                                         | -               |
| Closed (audit+ci-fix)                            | 39 (audit 24, ci-fix 15)                                                                                                                                                                                                                                                                         | -               |
| Closure Rate                                     | 88.6%                                                                                                                                                                                                                                                                                            | 🟢 >80%         |
| Time-to-Close                                    | mean 76.1h (n=39)                                                                                                                                                                                                                                                                                | 🔴 >72h         |
| Agent Success (has-pr/(has-pr+failed), snapshot) | 100% (4 has-pr / 0 agent-failed)                                                                                                                                                                                                                                                                 | 🟢 but see note |
| CI Pass (main, last 20 pushes)                   | not computed — all 20 recent main-branch runs read `""`/`cancelled`/`skipped`, zero `success`/`failure`; consistent with #3538 (automation/`GITHUB_TOKEN`-authored merges never fire `ci.yml`, so push-to-main events carry no real CI signal). Use `scripts/ci-gate-status.mjs` per PR instead. | —               |
| Queue (ready)                                    | 2 (#10071, #9943 — both filed within 24h)                                                                                                                                                                                                                                                        | 🟢 <5           |
| Stale (ready>7d)                                 | 0                                                                                                                                                                                                                                                                                                | 🟢              |
| Blocked (agent-failed)                           | 0                                                                                                                                                                                                                                                                                                | 🟢              |
| Skipped (agent-skip)                             | 0                                                                                                                                                                                                                                                                                                | 🟢              |
| Daily Spend                                      | $0 attributed (recordSpend); this routine's own queue-worker usage today (2 dispatches via the Agent tool, ~400k tokens) has no `cost_usd` — true cost unknown, not $0                                                                                                                           | —               |
| 7d Spend                                         | $1.82 attributed (recordSpend, 5 sessions) + 999,141 queue-worker tokens across 6 sessions with unknown cost (150 telemetry rows lack usage) — true total exceeds $1.82, unknown exactly                                                                                                         | —               |
| Cost/Issue                                       | ~$0.047 ($1.82 attributed / 39 closed) — understates true cost since queue-worker cost is unattributed                                                                                                                                                                                           | —               |
| Reverts (7d)                                     | 0                                                                                                                                                                                                                                                                                                | 🟢 <3/wk        |

### Patterns

- Time-to-close (76.1h mean) just crossed into red (>72h) after two straight healthy runs (22.0h on 11-16). Closure rate stayed healthy (88.6%) over the same window, so this reads as a throughput lag on a subset of slower items, not a rising failure trend — worth a look if it repeats next run.
- `in-progress` currently holds 27 open issues against only 2 `ready` and 4 `has-pr` — a much larger ratio than prior runs recorded. Some of these are almost certainly not this queue's (other drivers — `mbe-feature-drain`, `conduct`, `autorun` — also claim issues into `in-progress`), but the gap is wide enough to flag for `/optimize-implement-queue`'s reconcile step to check for stale/abandoned claims.
- This iteration's own implement-queue run found 5 PRs already open and pending from an earlier dispatch (none from this session), all `worktree-agent-*` branches with no `Driver:` line — read as this queue's per the foreign-vs-ours heuristic (matches the 11-16 entry's note on the same ambiguity, now a second occurrence; still not filing an issue, but two occurrences in two weeks is worth watching for a third).
- One real regression caught by review this run, not by CI: PR #10067's universal reviewer found that `isKnownRialtoPath()`/`isKnownMarketingPath()` compared pathnames against a lowercase route list with no case-folding, so a mixed-case request to a real page (e.g. `/rialto/Privacy`) would have been wrongly rewrapped as 404 — fixed on the same branch (no new PR), re-reviewed, passed 9/10. Caught pre-merge; no user-facing impact.
- Cloud-routine merges went through the `reviewed-merge.yml` label+schedule path (gotchas.md, #6125) rather than `gh pr merge --auto` — all 6 PRs gated this run (#10072, #10070, #10069, #10068, #10067, #10078) were posted `reviewed-merge: <sha> PASS <score>/10` plus the `reviewed` label and left for the scheduled job to merge once CI Gate reads green; none merged directly by this session.

### Recommendations

- No threshold-triggered action this run (no pause-on-failure, no auto-retry — `agent-failed` is 0).
- Have `/optimize-implement-queue`'s reconcile step (`reconcile-queue-telemetry.mjs` / `reconcile-issue-states.mjs`) look at the 27-issue `in-progress` count specifically for stale claims predating this week, since the ready/has-pr counts alone don't explain it.
- If time-to-close reads >72h again next run, treat it as a pattern (3rd occurrence) and open a `meta-improvement` issue rather than just noting it.

### Skipped Issues

0 skipped after max retries.

## 2026-11-28

**queueEfficiency:** composite 0.882 (baseline n/a) — healthy
**Difficulty distribution:** size:xs:42, size:m:47, size:l:25, size:s:74, size:xl:15
**Issues filed:** 0

## 2026-11-28 — mbe-ui-quality

**State:** `source: branch` (`ui-quality/ledger` @ c150210, merged `origin/main` 68bc7b5; resolved `metrics/ui-quality-ledger.jsonl` by rule).

**Routes:** 40 due / 39 captured / 39 audited (rialto-web 33, marketing 6, hospitality 0). 29 rows `unreachable:auth`, 1 `unreachable:build` — `rialto-web *` (catch-all) planned `unreachable:build` by `ledger.mjs due` with reason `no-fixture`; all three app builds were green, so this is a missing capture fixture, not a build failure.

**Judging:** rubric v2. 0 unjudged, 0 dropped tells. 0 judged tells — all 39 routes viewed (desktop + mobile) and judged clean. Mechanical: 0 findings (6 marketing `/gen/` links reported out-of-inventory, sibling app, no finding).

**Calibration:** stamp `failed` — `calibration-status` exit 1 on the first query (key claude-opus-5-5 / r2: agreement 0.30, 3 inversions vs pass mark 0.80 / 0). No calibrate, no `rate.mjs pairs`/`record`.

**Rubric migration:** `findings.mjs migrate --from 1 --to 2` — 0 rekeyed, 0 retired (all r1 keys already closed).

**Filing:** 0 created, 0 reopened, 0 commented, 0 adopted/declined, 0 closes. 0 seeds. Issue drift: 0/0. Labelled-issue read: 41 `ui-quality` issues, all closed, one page (states from `list_issues`; `state_reason` fetched only for escalation #8959, null for ledger-known issues).

**Fix PR:** none — the plan carried no `fix_pr_candidate`.

**P1 SLA:** 0 open `ui-quality:p1` issues; 0 breaches, 0 escalated.

**Coverage before this fire:** 99.3% (146/147, uncovered `rialto-web *`), `coverage.mjs` exit 1 (breach). After `ledger.mjs record`: 100% (146/146).

**Blockers / pipeline bugs:** none. Browser resolved (`chrome-headless-shell`), all three capture runs passed (hospitality had no planned routes — all auth-gated).

## 2026-11-28 — mbe-learning-loop

**Sensors:** 19/19 available — ✅ Healthy (acmm L5 73/83, ciHealth 100% (1/1), mutationScore 98.21% PASS, 1 flaky (585213 runs), metricsFreshness 0 unhealthy, queueEfficiency composite 0.887).
**Regressions:** 0 detected by sensor-report.mjs (`metrics/sensor-report.json` regressions array empty).
**Sentry triage:** skipped — MCP token still expired (`find_organizations` → Authorization Expired), same as 2026-11-27.
**Verifications:** 5 checked (48h window). 0 verified, 3 reopened, 2 skipped (#10088 no success/failure CI runs to verify against; #10098 Lighthouse inventory unavailable). All 3 reopens (#10093, #10071, #10058) were **false positives** traced to a real bug, not real regressions — see Fix PR below. Reclosed all three with an evidence comment after root-causing, each confirmed closed by an already-merged fix PR (#10095, #10100, #10068 respectively).

### Fix PR (fix-protocol, not ticketed)

`verifyBug()` in `scripts/verify-fixes.mjs` (the fallback verifier for plain `bug`-labeled issues) picked the first `completed` CI-workflow run regardless of `conclusion`, so a `cancelled` run — superseded by a later automation push under the `CI` workflow's own concurrency group (#3538) — read as a definite failure. Confirmed live: the last 10 push-triggered `CI` runs on `main` were all `cancelled` at the time (rapid successive automation merges), so this would have false-positived on every `bug`-labeled issue checked this fire, not just the three it hit. `verifyCiFix` already excludes `cancelled`/`skipped` for this exact reason (#6659); `verifyBug` never got the sibling fix.

- **PR:** [#10146](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10146) `fix(scripts): verifyBug must not treat a cancelled CI run as a failure (mbe-learning-loop)`
- TDD: 2 new tests added (abstain-on-cancelled-only, skip-past-leading-cancelled), both RED before the fix, GREEN after. Full suite 41/41 passing; lint clean; repo-wide lint+typecheck exit 0 (pre-existing warnings only).
- Reviewed: `reviewer-verdict: pass (score 9, threshold 7)`, posted `reviewed-merge: 55401b6… PASS 9/10`, labeled `reviewed`. Diff touches only `scripts/verify-fixes.mjs` + its test — no guardrail-path files, so `reviewed` (not `needs-review`) per `docs/routines/fix-protocol.md`.
- **Could not dispatch CI on the branch** — `gh api .../actions/workflows/ci.yml/dispatches` returned `403 Resource not accessible by integration` (no `actions: write` from this session, per `gotchas.md`'s CCR table). PR is currently `gate-missing`; left for `automation-pr-rescue.yml` / the next CI-health sweep to dispatch, per existing repo machinery — did not retry or work around it. Scheduled a 50-minute self-check-in to confirm it clears.
- Did not merge or enable auto-merge (cloud auto-mode denies routine merges, #6125) — left to `reviewed-merge.yml` once `CI Gate` reads green, per protocol.
- Fix PRs this fire: 1/2 (per-fire cap).

**AI issue feedback:** budgets refreshed (90d window, 200 total across categories). `agent-failed` halved to budget 1 (50% rejection, n=2); all other categories default budget=3.
**Skill proposals:** 0 — not the configured skill-extraction day (Friday; today is Saturday).
**Threshold notes:** false positive rate (wontfix+rejected)/total over all-time feedback = 27.5% (43 wontfix + 12 rejected / 200) — healthy, under the 30% loosen-threshold line (down from 29.0% last run). Fix effectiveness (last 30d, non-skip verifications) = 66.7% (12/18) — below last run's 80% (12/15), but 3 of this window's non-skip entries are today's confirmed false positives from the `verifyBug` bug just fixed; excluding them gives 80% (12/15), flat with last run and above the 50% review-trigger line either way. No threshold-tuning action needed. `verify-fixes.mjs`'s own auto-tuner applied 2 headroom adjustments: `acmm` 1.974→1.999, `ci-fix` 1.315→1.321.

## 2026-11-28 — mbe-learning-loop (11am PT fire)

**Sensors:** 19/19 available — ✅ Healthy (acmm L5 73/83 criteria, ciHealth 100% (3/3), mutationScore 98.21% PASS (110/393 killed), 2 flaky (1,057,154 runs, 56 SHAs), metricsFreshness 0 unhealthy, queueEfficiency composite 0.897).
**Regressions:** 0 detected by `sensor-report.mjs` (`metrics/sensor-report.json` regressions array empty) — no fix-protocol work triggered this fire.
**Sentry triage:** skipped — `whoami` returned Authorization Expired, same as every prior fire this week.
**Verifications:** 5 checked (48h window). 1 verified (#10371, `ci-fix: E2E Screenshots is flapping at 54.2% failures` — CI pass rate on main back to 100%, 3/3), 0 failed/reopened, 4 skipped (#10390, #10381 no matching verifier for their labels; #10379, #10377 no completed CI runs to verify against yet).
**AI issue feedback:** budgets refreshed (90d window, 200-row sample). `sentry` halved to budget 1 (100% rejected, n=1 — a single data point, not a trend). All other categories (`audit`, `ci-fix`, `meta-improvement`, `feature`, `agent-failed`, `acmm`, `dependencies`) default budget=3.
**Skill proposals:** 0 — not the configured skill-extraction day (Friday; today is Saturday).
**Threshold notes:** false positive rate (wontfix+rejected)/total over all-time feedback = 41.5% (77 wontfix + 6 rejected / 200) — over the 30% loosen-threshold line, and a sharper jump than the 27.5%→29.0%→32.5% range the last three fires logged. Overwhelmingly concentrated in one category: `ci-fix` alone is 57/68 wontfix (83.8%), while its own `rejected`-only rate stays healthy at 4.4% — the budget-halving mechanism in `collect-ai-issue-feedback.mjs` keys on `rejected`, not `wontfix`, so `ci-fix`'s budget correctly stayed at 3 and nothing needs halving by that rule. This reads as the same "fix-forward" signal-uninformative pattern `prCategoryMetrics` already flags for `ci-fix`-adjacent categories (repeatedly-regenerated flap/health issues that get superseded and closed `wontfix` rather than genuinely rejected), not a new quality drop — and the 200-row sample is a fixed-size recent window, not a true 90-day population, so a single day's heavy `ci-fix` churn (issues: 200 created/200 closed in the last 7d per this fire's sensor report) can swing the ratio on its own. Not escalated to a threshold change this fire; flagging to watch whether it holds above 30% on the next fire once today's churn ages out of the window. Fix effectiveness (last 30d, non-skip verifications) = 68.4% (13/19) — healthy, above the 50% floor, no action. `verify-fixes.mjs`'s own auto-tuner applied 2 headroom adjustments: `acmm` 1.999→2, `ci-fix` 1.321→1.322.

**Note:** this is the second `mbe-learning-loop` fire today — the first ran ~04:47Z (off-schedule; see that entry above and its "two concurrent instances" section) and already merged PR #10146 fixing `verifyBug`'s cancelled-CI-run bug. This fire is the regular ~19:11Z (11am PT) scheduled run; reported to the Owner as a possible duplicate-dispatch signal rather than acted on here, since the cause is in the RemoteTrigger configuration, not the repo.

**Process finding, filed not fixed:** this fire's own metrics PR ([#10414](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10414)) was classified `tier:sensitive` by `tier-classifier.yml` — `scripts/tier-escalation.mjs`'s `isAgentInstructionPath()` sweeps every `.claude/**` path into T3 except the single carve-out `.claude/acmm/state.json`, so `.claude/improvement-loop/log.md` always lands T3, and `scripts/merge-queue-eligibility.mjs`'s `BLOCKED_TIER_LABELS` then blocks auto-merge regardless of the `has-pr` label. That contradicts this skill's own Step 6 ("metrics-only diffs auto-merge via the low-risk fast path") and `CLAUDE.md`'s routine instruction, which only makes sense if some path actually auto-merges this PR. Every daily `mbe-learning-loop`/`mbe-weekly-improve` metrics PR going forward needs the Owner's personal review until this is fixed. Not fixed in this fire — the fix is a tier-classification guardrail edit (`scripts/tier-escalation.mjs`, `docs/change-tiers.md`), which `docs/routines/fix-protocol.md` §3's hold list reserves for the Owner, and the exemption decision itself is a policy call (precedent: #5878 did the same for `.claude/acmm/state.json`). Filed [#10416](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10416) `ready-for-human`.

## 2026-11-28 — mbe-weekly-improve

**PR opened (step 2):** [#10169](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10169) — `fix(scripts): weekly improve 2026-11-28 — resolve a workflow's last-change date in a shallow clone`. Reviewed twice (pass 8 → defects fixed → pass 9, no issues). **Merged into `main` at 05:32:41Z as `4ecfc72`** by the `mattbutlerengineering` account; #10130 closed `completed` at 05:32:42Z. The squash carried both commits, and `scripts/scheduled-workflow-health.mjs` and its test on `main` are byte-identical to the reviewed head `6669e44` — so the full reviewed change landed and nothing was orphaned. **This session merged nothing** (it is instructed not to, and the auto-mode classifier denies it anyway, #6125).

Two details recorded so the audit trail is unambiguous, asserting no cause:

- **It merged before this fire's hand-off, which therefore did nothing.** The merge was 05:32:41Z; the `reviewer-verdict:` and `reviewed-merge:` comments and the `reviewed` label all landed at ~05:45Z, 13 minutes later, on an already-merged PR. The `reviewed` label shows a `labeled` timeline event at 05:45:22Z, after `merged` at 05:32:41Z and `head_ref_deleted` at 05:32:43Z.
- **`CI Gate` never reported on the merged SHA.** On `6669e44` there were 18 check-runs — 10 `skipped`, 8 still in progress — and no `CI Gate` run or commit status at all (`/status` returns `pending` with an empty `statuses` array). The local gates were green and the content was reviewed at 9/10, so this is about the merge preceding its gate, not about unreviewed code landing. Consistent with the Owner merging by hand after the notification, exactly as the 2026-11-27 entry recorded; this session cannot distinguish that from an automation merging, so it asserts neither.

An earlier reading of this sequence — that the hardening was pushed after the merge and silently lost, the failure mode #10184 describes — was **wrong and is corrected here**: `6669e44` was committed 05:31:16Z, before the 05:32:40Z squash, and the byte-identical comparison above confirms it landed.

**Cadence note.** The cron is `CRON_TZ=America/Los_Angeles 0 7 * * 5` (Fri 7:00am PT), and the previous fire was logged 2026-11-27. This one fired Sat 2026-11-28 ~04:47Z, roughly 14 h after it, so it is off-cycle — a day's drift, not a week's. Recorded because the usual week of accumulated findings was not available, which shaped what there was to find.

### Analysis (step 1)

No `improve` / `improve-codebase-architecture` skill exists in the checkout (they are `idea-to-prod` plugin skills and do not load in cloud routines, #6332), so the equivalent analysis was run directly:

| Check                                        | Result                                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/run-repo-audit.mjs`            | 36 of 37 verified, 1 `UNVERIFIED` (`check-ready-label-exclusive`, the known `gh`-unreachable gap tracked by #9924 — the `UNVERIFIED` outcome last week's fire shipped is live and working as designed)                                                                                                |
| `node plugins/acmm/scripts/audit.js`         | **L5**; L4 7/7, L5 6/7 (margin 1), L6 3/7. All five behavioral gates pass (flake 1.6%, agent-PR acceptance 99.1%, revert 0.3%, human-touch 1.6%)                                                                                                                                                      |
| `pnpm check:boundaries` / `depcruise`        | Pass; 1 advisory `no-orphans` warning, already being fixed by #10129 — skipped, not duplicated                                                                                                                                                                                                        |
| `node scripts/metrics-freshness.mjs`         | exit 1 on `queue-telemetry cost coverage: uninstrumented`. **Investigated and dismissed as a defect:** `uninstrumented` is a deliberate blocked-state finding (#5627, #9098, #9238) routed to its own dedupe key, with `BLOCKED_STATES` and the exit code documented as intended. Working as designed |
| `node scripts/scheduled-workflow-health.mjs` | 1 failing-streak (`Generate Changelog`), 1 flapping (`E2E Screenshots`) — both became this fire's findings                                                                                                                                                                                            |

### Finding implemented

- **The `awaiting-rerun` guard is structurally dead in every cloud routine session.** `resolveWorkflowModifiedAt()` returns `undefined` whenever the checkout is shallow — correct on its own terms (#4502: `git log -1 -- <path>` in a depth-1 clone reports the single commit it has regardless of whether it touched the path). But `undefined` makes `allFailuresPrecede()` fail open, so the guard built for #4287/#4290 cannot fire where the checkout is shallow by construction and no workflow setting can change it.
- **It was filing false positives right now.** [#10130](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10130) (`ci-fix`, `ready`) was filed today at 04:50Z for `Generate Changelog`, whose **only** failing scheduled run (2026-11-01T15:57Z) predates the fix for that exact failure — `b0f7f0e`, 2026-11-02T04:17:01Z (#8080). The run's log confirms the pre-fix code: old error text, none of the narrowing loop's output. It was not filed by `scheduled-workflow-health.yml` (full history, guard working, last run 2026-11-27T17:56Z) but by a cloud session running the detector directly. A `ready` label means the drain would have spent a worker on an already-fixed bug.
- **Fix:** a shallow clone falls back to the file's newest commit per the GitHub API, which needs no local history. git is still never trusted when shallow, every fallback failure mode still returns `undefined` and still _keeps_ the detection, and CI with full history keeps the git path with zero API calls.
- **Measured before/after in this same shallow checkout:** `resolveWorkflowModifiedAt('.github/workflows/changelog.yml')` `undefined` → `2026-11-02T04:17:01Z`; `Generate Changelog` `failing-streak` → `awaiting-rerun` with the suppression log line. A full before/after diff of every workflow verdict showed **exactly one** status change from the diff (two others moved `insufficient-history → healthy` between samples — a path decided before the guard, i.e. live run data, not this change).
- **TDD:** 6 new tests, confirmed RED (2 failed / 6 passed — new behaviour failing while every preserved invariant passed), GREEN after. Review then found the #4502 invariant was named but not _pinned_, since the tests modelled an illegal git call as a throw that the new catch swallows and the fallback masks; a negative assertion was added and **verified against the reviewer's exact mutant** (hoisting `git log` above the shallow check gives 1 failed / 155 passed).
- **Same-class sweep:** this was the only shallow-clone guard in `scripts/` that fails open silently. `check-rialto-changeset.mjs` (`classifyBaseFailure` returns a distinct `isShallow` outcome) and `ui-quality/state.mjs`/`ledger.mjs` (report `"shallow"` explicitly) already classify the state rather than discarding it. Class closed; no sweep issue filed.
- **Gates:** every exit code read **unpiped** — `pnpm lint` 0 (49/49), `pnpm typecheck` 0 (49/49), scripts suite 0 (386 files, 7185/7185), `pnpm regen --check` 0, prettier clean, ADR clean, ratchet at baseline on all 8 patterns.

### Issues filed (step 3)

- [#10170](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10170) `ready` — **`locale-sweep.spec.ts` fails `fr-CA help/availability` on correctly translated French text.** `matcherFor()` turns every `{{placeholder}}` into `.+?`, so en-US `"Date {{n}}: {{name}}"` compiles to `^Date .+?: .+?$` and matches any French sentence starting with "Date" that contains a colon ("Date" is the same word in French; the only other literal is the colon). Proved deterministically against the real `matcherFor` logic without Playwright: the fr-CA prose matches, the true positive `Date 1: Lunch` also matches, and a `\d+` matcher for the numeric placeholder keeps the true positive while dropping the false one. Confirmed it is **not** a catalog defect — no French text has leaked into en-US (whole catalog contains 2 accented characters).
  **Filed rather than fixed** per fix-protocol §4: the fix changes the sensitivity of the localization safety net across three locales and cannot be verified here — `locale-sweep.spec.ts` is an authenticated Playwright spec needing `E2E_AUTH*` secrets (0 present in this sandbox) and a live backend. A loosening that silently stops catching real untranslated text is strictly worse than the current false positive.
- Commented the root cause on [#10132](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10132) (`E2E Screenshots` flapping 43.8%, 42/96 runs) rather than filing a duplicate, and stated that #10170 will **not** close it: the same run carries a second, distinct failure (`expect(page.getByTestId("close-primary")).toContainText(" – ")`) that is not root-caused and needs its own pass.

### Weekly eval checkpoint (step 4)

**Exit 0** — a genuine scored run (read from the `EVAL_EXIT=` line, not the shell's trailing `echo`). Row appended to `.metrics-data/eval-reports.jsonl` (`runId: eval-1406`, 2026-11-28T05:32:56Z) and pushed unedited to the `metrics-data` branch via `node scripts/metrics-data.mjs push -m "chore(metrics): eval baseline 2026-11-28"` (direct push, no PR; rejected on attempt 1, rebased, pushed on attempt 2).

- `5 tasks · passRate 80.0% · meanScore 95.0% · meanTurns 12.0 · meanCostUsd $0.39` (`costBasis: api-equivalent` — CLI-reported, not billed spend; subscription login, so plan quota).
- **Flat against 2026-11-27 and 2026-11-20** (both 80.0% / 95.0%). All three rows are post-judge-wiring (#6846) and directly comparable — no slow-drift regression, so no regression issue filed.
- `nonRunCount` 0, no `sessionErrors` on any task, and `deterministic` all true on all five (`withinBudget`, `testsPass`, `typecheckPass`, `lintPass`). No scored-failure row to quote.
- **The one failure is a pre-fix measurement, not a persisting defect — and no issue was filed.** `eval-dep-bump-js-yaml` scored 0.75 for the sixth consecutive judged run, and the judge's own words name the cause: _"An empty diff indicates none of these steps were performed... that would still require explicit confirmation (a note or verification output) which is not present."_ That is #9926's structural diagnosis exactly. #9926 was closed 2026-11-27 by #9928 (which does push an `## Agent Summary` into the judge prompt, and is in this checkout), the symptom persisted, and **#10173 merged at 05:27:31Z today** — while this checkout's `origin/main` is `68bc7b5` from **04:41:55Z** and the eval ran 04:47Z–05:32Z. So the fix was not in the tree this run measured. Next week's row is the first that can clear it. Worth noting the symmetry with this fire's own PR: failing evidence predating its fix.
- Judge confidence on that task moved **0.2 → 0.95** versus last week. The 2026-11-27 entry leaned on the low confidence as evidence of a measurement bug; the structural diagnosis still holds, but that particular signal no longer supports it — the judge now fails it confidently, and correctly, on the incomplete input it is handed.

### Not filed

- A **second eval row dated 2026-11-28 from another session** was already on `origin/metrics-data` when this fire's push rebased (28 rows total; `eval-1406` appears exactly once and unedited). Another session ran the eval today as well. Recorded as an observation — if it recurs, the "only scheduled eval" assumption in this routine's prompt is worth re-checking, but one occurrence is not evidence of a duplicate schedule.
- The **flapping/rate axis has no `workflowModifiedAt` input at all**, so it carries the pre-fix blindness the streak axis just had fixed. Deliberately **not** filed: #10132 is a genuine 42/96 rate over a long window, not a pre-fix artifact, so there is no observed false positive to fix and an issue would be speculative.
- The first full scripts-suite run reported 2 files / 3 tests failing; an immediately following run on the identical tree passed 7183/7183, and the final run on the hardened head passed 7185/7185. **The names are unrecoverable** — that first run was piped through `tail -20`, which truncated them. It ran concurrently with `pnpm lint`, `pnpm typecheck` and the eval suite, matching the documented cold-cache/parallel-load shape (#3588; `68bc7b5` on main queues worktree gate runs for this reason). Disclosed in the PR body rather than reported as a clean green.

### Two concurrent instances of this routine ran today

Found while pushing this entry: the branch name `chore/mbe-weekly-improve-log-2026-11-28` already existed on the remote, carrying [#10189](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10189) `chore(metrics): mbe-weekly-improve 2026-11-28 (mbe-weekly-improve)`, created 05:47:38Z by a **different** session. This entry is therefore the second `mbe-weekly-improve` entry for 2026-11-28; both are genuine, and this branch was renamed rather than force-pushed over the other.

The duplication was not free:

- **The eval suite ran twice**, ~52 min each, both on the subscription: `eval-1147` (the other instance, pushed as `def1ce8`) and `eval-1406` (this fire, `6e5024d`). That is the "second eval row from another session" noted above — now explained, and it is plan quota spent twice for the same measurement, which scored identically (0.8 / 0.95).
- **Redundant issue filing.** The other instance root-caused `eval-dep-bump-js-yaml` and filed [#10187](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10187) `ready` at 05:43:38Z — but [#10173](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10173), which fixes exactly that, merged at 05:27:31Z, 16 minutes earlier. Both fires measured it pre-merge and neither could see the fix. Commented the full timeline on #10187 so the drain verifies against a post-`6494433` run instead of rewriting the judge a third time; deliberately **not** closed, since no post-fix run exists to prove it either way.
- Both fires independently reached the same dead ends (`metrics-freshness` `uninstrumented` is by design; the depcruise orphan is a false positive), i.e. the same analysis paid for twice.

Combined with the off-cycle firing noted at the top (cron is Fri 7am PT; this fired Sat ~04:47Z, ~14 h after the 11-27 fire), there are now **two independent signals** that this routine's schedule or dispatch is firing more than once per week. Not filed as an issue from this fire, because the cause is in the RemoteTrigger configuration at <https://claude.ai/code/routines> rather than in the repo, and `docs/scheduled-tasks.md` reserves live-trigger edits for the Owner — it is raised in this fire's completion notification instead. The earlier "one occurrence is not evidence" note above is superseded by this section.

### Process note

The pipefail trap in `gotchas.md` ("`check | tee log` reports `tee`'s status") bit this fire **three times** on the agent's own measurements — `metrics-freshness.mjs`, `pnpm lint` and `pnpm typecheck` each read "exit 0" through a pipe, and the scripts suite reported "exit code 0" while printing `3 failed`. Every gate claim in #10169 was re-measured unpiped. The gotcha is written about `run:` blocks in workflows; it applies just as much to a routine's own verification, and that is not currently stated anywhere.

## 2026-11-29 — mbe-evening (implement-queue + progress-tracker)

### Implement-queue iteration

Phase 0: main green (`CI Gate` success on `81ba7f3`), `main-strictness` `strict: true`, base fresh (0 commits behind `origin/main`). Reconcile: 0 `has-pr`-closed-unmerged, 0 `has-pr`-merged, 0 `has-pr`-no-linked-PR, 12 stateless (not promoted — none inspected this cycle). 1 open PR of this queue at pre-flight (`#10515`, `needs-review`, held — not touched). 11 `in-progress` issues belonging to another in-flight effort (the availability-pipeline epic, `#10439`/`#10472`-`#10476`/`#10486`, plus `#10512`/`#10513`/`#10012`/`#9657`) — reported, never touched.

Phase 1: 6 `ready` issues at claim time; 5 skipped on judgment — `#10407` (Owner-only prerequisite steps, e.g. minting a production MCP token, not yet done), `#10159` (its own body says recording needs a local dev server, not a cloud session), `#9944` (would touch the same `apps/hospitality` availability surface as the in-flight pipeline epic above — zone conflict), `#9718` (its own body says it is blocked on an unresolved human kill-test go/no-go and names no components yet), `#9473` (needs live production chat access this worktree doesn't have). Claimed `#9470` (zone `services/agent`, tier `sonnet` via `mbe check-model`) — the only issue of the six that was both independent and mechanically actionable.

Phase 2: 1 worker dispatched (`isolation: worktree`, `sonnet`). It read `#9470`'s own comment history, found the original ask (fix the component-call leak) already merged upstream in `#9499`/`#9617`, and implemented the Owner's 2026-11-28 re-triage instead (unblock the dormant `chat-probe.yml` live-verification workflow: fallback venue resolution + an `f36` `workflow_dispatch` prompt set). Opened `#10518` with `Refs #9470` (correctly not `Closes`, since 2 of 4 criteria — dispatching the workflow and closing the issue — are an Owner step, blocked here by the auto-mode classifier as production-affecting). Gates green locally (412 files/7630 tests, lint/typecheck-equivalent/regen/knip all clean). Issue transitioned to `has-pr`.

Gate on `#10518`: CI Gate green on `1e94d937`; no hold label; `fast-path-decision.mjs` → not low-risk, no specialist matched (full review required); universal reviewer verified independently (read the actual scrubber code and issue history rather than trusting the PR body, ran the new tests itself in the worker's worktree, checked the probe can't send a write prompt) and scored **9/10, pass**. Verdict comment posted. `merge-guard.mjs` allowed (CI green, `tier:critical` label present — tier does not hold under this profile's `merge: auto` policy). `gh api -X PUT .../pulls/10518/merge` **denied by the Claude Code auto-mode permission classifier** (`[Destructive or Unwanted Actions]`, the same class as the documented `#6125` `[Merge Without Review]` trap) — not retried, per policy. Comment edited to add the `<!-- merge-denied: 1e94d937... -->` marker; PR left **reviewed, green, parked awaiting a human merge**.

Phase 3/4: no merge train (nothing enqueued). Worktree reap: 1 examined, 0 eligible (no merged-PR evidence yet, correctly retained). Telemetry row appended for `#9470`/`#10518` (sonnet, 217,587 tokens, 96 tool uses, reviewer_verdict `pass`, `merged: null`, cost unknown) and pushed (`node scripts/metrics-data.mjs push -m "chore(metrics): queue telemetry 2026-11-29"`). Circuit breaker: not triggered. Issues claimed: 1. PRs opened: 1. PRs merged: 0 (1 parked on merge denial). Failures: 0.

**Needs Owner attention:** merge `#10518` by hand (`gh pr merge 10518 --squash --delete-branch` or equivalent), then dispatch `gh workflow run chat-probe.yml --ref main -f set=f36`, post the per-prompt table on `#9470`, and close it if 0/20 replies leak. Also: `#10407`'s Owner-only prerequisite (production MCP token) is still outstanding.

### Metrics (7d; `audit`+`ci-fix` labels unless noted)

| Metric                 | Value                                                                                                                                                                                                                                                                       | Status                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Created (7d)           | 110                                                                                                                                                                                                                                                                         | -                                                           |
| Closed (7d)            | 113                                                                                                                                                                                                                                                                         | -                                                           |
| Closure Rate           | 113/110 = 102.7%                                                                                                                                                                                                                                                            | 🟢 Green (>80%)                                             |
| Time-to-Close          | mean 28.9h (n=113)                                                                                                                                                                                                                                                          | 🟡 Yellow (24-72h)                                          |
| Agent Success          | has-pr/(has-pr+agent-failed), open snapshot = 2/(2+0) = 100%                                                                                                                                                                                                                | 🟢 Green (>70%) — small sample (n=2), not a trend claim     |
| CI Pass                | 18/18 settled of last 20 main pushes = 100% (2 still in-progress at measurement time)                                                                                                                                                                                       | 🟢 Green (>95%)                                             |
| Queue (ready)          | 7 (5 just-decomposed rialto restyle-batch children `#10523`-`#10527`, plus carried-over `#9944`, `#9473`)                                                                                                                                                                   | 🟡 Yellow (5-10) — fresh decompose batch, not a stuck queue |
| Stale (ready>7d)       | 0                                                                                                                                                                                                                                                                           | 🟢 Green                                                    |
| Blocked (agent-failed) | 0                                                                                                                                                                                                                                                                           | 🟢 Green                                                    |
| Skipped (agent-skip)   | 0                                                                                                                                                                                                                                                                           | 🟢 Green                                                    |
| Reverts (7d)           | 0                                                                                                                                                                                                                                                                           | 🟢 Green (<3/week)                                          |
| Daily/7d Spend         | agentCost sensor: $1.82 (7d, 5 `mbe agent run` sessions) + 6 queue-worker sessions / 1,046,356 tokens, 145 rows without usage — queue-worker cost portion is **unknown**, not $0; $0 attributed today outside this fire's own worker (which has no `cost_usd`, only tokens) | n/a — see Patterns                                          |
| Cost/Issue             | not computable — 7d spend is partly unknown (queue-worker `cost_usd` gap, #5885)                                                                                                                                                                                            | n/a                                                         |

### Patterns

- **The documented `#6125` merge-denial trap reproduced exactly as described**, on a plain, pre-approved `gh api -X PUT .../pulls/<N>/merge` call with no compound shell around it — this is the second observed instance of the auto-mode classifier blocking implement-queue's own merge step in a cloud session despite `merge: auto` standing consent and a clean review gate. Not a new finding (already in `gotchas.md`), but worth flagging that it is still live and still the binding constraint on this routine ever actually merging anything itself from the cloud.
- `ready` queue composition this cycle was dominated by issues that were _not_ independently actionable for reasons the queue profile's compose/claim logic doesn't yet encode structurally (Owner-only prerequisites, local-session-only recording, blocked-pending-human-gate, zone conflict with a large in-flight epic) — judged by hand each time rather than mechanically filtered. Four of six `ready` issues this cycle fell into one of these buckets; worth a `meta-improvement` candidate if the pattern repeats (see Recommendations) but not filed yet (first clean measurement of it, not 3+ days).
- Queue-worker cost attribution remains a known, accepted gap (#5885) — unchanged from prior entries.

### Recommendations

- If "ready issue not actually claimable for a structural reason" recurs for 3+ days running, file a `meta-improvement` issue proposing the `compose` hook (or a new `ready-for-human`-style label) catch at least the "Owner-only prerequisite named in the issue body" and "explicitly blocked on an unanswered human gate" cases before Phase 1 judgment has to do it by hand each time.
- Owner: merge `#10518` and complete the two Owner-only steps named above.
- No circuit-breaker action needed this cycle.

### Skipped Issues

0 (`agent-skip` label: empty). (5 `ready` issues were judgment-skipped this cycle, not `agent-skip` — see Implement-queue iteration, Phase 1, above.)

## 2026-11-29

**queueEfficiency:** composite 0.905 (baseline n/a) — 1 regression(s) detected
**Difficulty distribution:** size:xl:15, size:l:30, size:xs:66, size:m:64, size:s:92
**Issues filed:** 1
**Regressions:**

- review_coverage_trend: 0.348 (was 0.583, Δ-0.235) [high]

## 2026-11-29 — mbe-ui-quality

**State:** `source: branch` (`ui-quality/ledger` @ 812cb35, merged `origin/main` fe1aad1; resolved `metrics/ui-quality-ledger.jsonl` by rule).

**Routes:** 40 due / 39 captured / 39 audited (rialto-web 36, hospitality 3, marketing 0 — no marketing routes planned). 33 rows `unreachable:auth`, 1 `unreachable:build` — `rialto-web *` (catch-all, `no-fixture`; all three app builds green).

**Judging:** rubric v2. 0 unjudged, 0 dropped tells. 0 judged tells — all 39 routes viewed (desktop + mobile) and judged clean. Mechanical: 0 findings. Non-rubric observations (no tell id, not filed): `components/chalkboard` mobile — chalkboard inner panel overflows its frame on the right; `components/textarea` mobile — full-page capture paints only the first viewport, rest blank (likely capture artifact); ambient canvas demos (champagne, contour, ember, constellation) capture as empty frames.

**Calibration:** stamp `failed` — `calibration-status` exit 1 on the first query (key claude-opus-5-5 / r2: agreement 0.30, 3 inversions vs pass mark 0.80 / 0). No calibrate, no `rate.mjs pairs`/`record`.

**Rubric migration:** `findings.mjs migrate --from 1 --to 2` — 0 rekeyed, 0 retired.

**Filing: STOPPED.** `findings.mjs plan` exit 2 — 5 `ui-quality`-labelled issues unknown to the findings ledger, titles match no current finding: #10523, #10524, #10525, #10526, #10527 (all `feat(rialto): restyle …`, closed `completed` today). It wrote `findings.escalation.json`; opened escalation **#10577** (`ui-quality`, `needs-review`). Recovery is the Owner's: remove the `ui-quality` label from those five (or retitle), then close #10577. 0 created, 0 reopened, 0 commented. 0 seeds. Labelled-issue read: 46 issues, one page.

**Fix PR:** none — filing stopped before planning.

**P1 SLA:** skipped (filing stopped at plan exit 2 → step 7).

**Coverage before this fire:** 100% (146/146), `coverage.mjs` exit 0. After `ledger.mjs record`: 100% (146/146).

**Blockers / pipeline bugs:** none. Browser resolved (`chrome-headless-shell`), all three capture runs passed.

## 2026-11-29 — mbe-learning-loop

**Sensors:** 19/19 available
**Regressions:** 1 detected, 0 new issues created, 0 fix PRs opened
**Verifications:** 5 checked, 5 verified, 0 failed (reopened)
**Skill proposals:** 0 (not Friday)
**Threshold notes:** threshold-tuner reports no adjustments needed; AI issue feedback budget for `sentry` halved to 1 (>40% rejected, 1/1 historical)

**Regression triage (per `docs/routines/fix-protocol.md`):**

- `queueEfficiency.review_coverage_trend`: 0.583 → 0.294 (-0.289) [high]. Root-caused: `scripts/collect-queue-telemetry-from-github.mjs` crashed with `spawnSync gh ENOBUFS` on the once-daily `metrics-collectors.yml` run (`continue-on-error: true` hid it), so the telemetry backfill appended zero rows while merge volume kept climbing (332 agent PRs in the trailing 7 days by this fire, 185 with no telemetry row at all). Confirmed already fixed and merged: PR #10564 (raised `execFileSync` maxBuffer 1 MiB → 64 MiB), tracked by open issue #10536 (labelled `blocked`, correctly awaiting verification from the next successful `metrics-collectors.yml` run). No duplicate fix PR or issue filed — the backstop hadn't run yet today (last run 2026-11-28T19:00Z; today's 11:29 UTC cron is ~8h overdue, within the known GH Actions scheduling-lag tolerance). Attempted to dispatch the workflow manually to speed up verification; denied by the auto-mode classifier as a destructive/unwanted action, so left to the scheduled cron and the next routine fire to verify.

## 2026-11-30 — mbe-evening (implement-queue + progress-tracker)

### Implement-queue iteration

Phase 0: main green (`CI Gate` success on `c3118b76`), `main-strictness` `strict: true`, base fresh (0 commits behind `origin/main`, ~0h old). Reconcile (`scripts/reconcile-issue-states.mjs check`): 0 stateless, 0 `has-pr`-closed-unmerged, 0 `has-pr`-merged, 0 `has-pr`-no-linked-PR. 1 open PR in the repo (`#10658`, docs-only floor-plan-chat decompose artifacts) — foreign to this queue (its own body: "Refs #10620 (does not close it)"), reported and left untouched. 2 `in-progress` issues belonging to other in-flight work (`#10645` feat(hospitality) drill-in sidebar, `#10626` metrics-collection-stale investigation), both updated within the last hour — active, not leaked.

Phase 1: 17 `ready` issues at claim time. Dropped mechanically: 3 `tracking` (meta, not implementable units: `#10486`, `#10180`, `#10009`). Dropped on judgment: 8 carry `deferred` (the area:reservations availability-schedule-redesign chain `#10478`-`#10485`; `#10478`'s own body: "Not started; needs the Owner's go before it is labelled `ready`" — label looks leaked, not re-labelled here), 5 carry `blocked` on a named, unmet precondition (`#10536` queueEfficiency regression awaiting manual tuning per its own body; `#10408` CI-latency ADR-036 work; `#9834` Hospitality-E2E-required-check change, explicit "do not start before" streak precondition not yet met; `#9704` visual-baseline retirement awaiting #9701/#9702 plus a 14-day silent window; `#9670` explicitly "not drain-eligible... needs a local session"). The one remaining issue, `#9473` (spike(hospitality): onboarding kill test, priority:high, feature, its named dependency `#9437` already merged), carries no explicit blocker, but its title and acceptance criteria call for running the chat "against production" and making a pass/fail judgment call on live model output — skipped rather than dispatched to an unattended TDD worktree worker. **Claimed: 0 of 17.** No workers dispatched.

Phase 2/3/4: nothing to implement or gate; no merge train. Worktree reap: none present (`.claude/worktrees/` absent). Telemetry: no rows to append (0 issues claimed). `node scripts/metrics-data.mjs push -m "chore(metrics): queue telemetry 2026-11-30"` → "Nothing to push." Circuit breaker: not triggered. Issues claimed: 0. PRs opened: 0. PRs merged: 0. Failures: 0.

**Needs Owner attention:** `#10478`-`#10485` carry both `ready` and `deferred`, and at least `#10478`'s own body contradicts the `ready` label outright — not re-labelled by this session (label hygiene is the Owner's or a dedicated audit's call, not a nightly drain decision). `#9473` needs an explicit call on whether an unattended worker may run live chat/model calls against production for a kill test, and at what cost ceiling. `#10658` (foreign PR) needs its own driver to pick it back up — not touched here.

### Metrics (7d; `audit`+`ci-fix` labels unless noted)

| Metric                 | Value                                                                                                                                                                                                | Status                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Created (7d)           | 116                                                                                                                                                                                                  | -                                                                                                      |
| Closed (7d)            | 119                                                                                                                                                                                                  | -                                                                                                      |
| Closure Rate           | 119/116 = 102.6%                                                                                                                                                                                     | 🟢 Green (>80%)                                                                                        |
| Time-to-Close          | mean 27.5h (n=119)                                                                                                                                                                                   | 🟡 Yellow (24-72h)                                                                                     |
| Agent Success          | has-pr/(has-pr+agent-failed), open snapshot = 0/(0+0)                                                                                                                                                | n/a — no open `has-pr` or `agent-failed` right now (clean snapshot, not a trend claim)                 |
| CI Pass                | 16/16 settled of last 20 main pushes = 100% (4 skipped/non-terminal excluded)                                                                                                                        | 🟢 Green (>95%)                                                                                        |
| Queue (ready)          | 17                                                                                                                                                                                                   | 🔴 Red (>10) — see Patterns: all 17 turned out not drain-eligible this cycle, not a real backlog of 17 |
| Stale (ready>7d)       | 0                                                                                                                                                                                                    | 🟢 Green                                                                                               |
| Blocked (agent-failed) | 0                                                                                                                                                                                                    | 🟢 Green                                                                                               |
| Skipped (agent-skip)   | 0                                                                                                                                                                                                    | 🟢 Green                                                                                               |
| Reverts (7d)           | 1                                                                                                                                                                                                    | 🟢 Green (<3/week)                                                                                     |
| Daily/7d Spend         | agentCost sensor: $1.82 attributed (7d, 5 `mbe agent run` sessions) + 303 queue-worker telemetry rows / 924,074 tokens, all with `cost_usd: null` — queue-worker cost portion is **unknown**, not $0 | n/a — see Patterns                                                                                     |
| Cost/Issue             | not computable — 7d spend is partly unknown (queue-worker `cost_usd` gap, #5885)                                                                                                                     | n/a                                                                                                    |

### Patterns

- **Second consecutive day the real, mechanically-claimable `ready` backlog is far smaller than the raw Queue count** (2026-11-29: 4 of 6 not actionable; 2026-11-30: 17 of 17 not drain-eligible — `tracking`, `deferred`, `blocked` on a named unmet precondition, or a production-judgment spike). The Queue metric reads 🔴 red at 17 but the Owner-actionable backlog this cycle was 0. Two days running of the same structural gap the 2026-11-29 entry already flagged as a candidate — one more consecutive day clears the "3+ days consistent" bar this skill sets before filing a `meta-improvement` issue proposing the compose/claim hook recognize `deferred`/`blocked`/a body precondition line before Phase 1 has to re-derive it by hand each cycle.
- `#10478` is the clearest case of a likely label leak, not just a filtering gap: its own body says it is "Not started; needs the Owner's go before it is labelled `ready`" while currently carrying `ready`. Left alone per this routine's scope (label hygiene is the Owner's or a dedicated audit's call), but worth naming directly rather than folding into "judgment-skipped."
- `review_coverage_trend` regression (`#10536`, -0.235, flagged 2026-11-29) is still open and still `blocked`, correctly awaiting verification from a successful `metrics-collectors.yml` run per the 2026-11-29 entry's root cause (PR #10564 already merged). Carried forward to tonight's `/optimize-implement-queue` step, not re-triaged here.
- Main stayed green over the 7-day window measured (16/16 settled runs, 1 revert) — no CI-stability pattern to report.

### Recommendations

- If the "most `ready` issues aren't actually claimable" pattern shows a third consecutive day tomorrow, file the `meta-improvement` issue now described two days running instead of re-observing it a fourth time.
- Owner: decide whether `#9473` may run as an unattended worker against production (and at what cost ceiling), and reconcile the `ready`+`deferred` labelling on `#10478`-`#10485` (at minimum `#10478`, which contradicts itself).
- No circuit-breaker action needed this cycle (0 claims, 0 failures).

### Skipped Issues

0 (`agent-skip` label: empty). (17 `ready` issues were judgment- or rule-skipped this cycle, not `agent-skip` — see Implement-queue iteration, Phase 1, above.)

## 2026-11-30

**queueEfficiency:** composite 0.923 (baseline n/a) — healthy
**Difficulty distribution:** size:s:100, size:xs:63, size:m:53, size:l:28, size:xl:14
**Issues filed:** 0

## 2026-11-30 — mbe-ui-quality

- **State:** `state.mjs checkout` source `branch` (`ui-quality/ledger`, merged `origin/main` 0319766, 0 conflicts resolved). All builds green (cli, rialto, marketing, rialto-web, hospitality).
- **Routes:** 40 due / 39 captured / 39 audited (marketing 2, rialto-web 35, hospitality 2). Unreachable: 34 `unreachable:auth` (hospitality app shell), 1 `unreachable:build` (`rialto-web *`, `no-fixture`). Unjudged 0. Dropped tells 0.
- **Coverage before this fire:** 100% (146/146), not provisional.
- **Mechanical findings:** 1 — `bugs/failed-request` on marketing `shipped`: the Latest-release video `/videos/venue-availability-phase-1-…-7493.mp4` reported `net::ERR_ABORTED`. The file exists in `apps/marketing/dist/videos/` (765 KB), so this is likely Chromium aborting a media preload/range request rather than a missing asset — possible detector false positive worth a look when the issue is filed.
- **Judged findings:** 0. All 39 routes judged clean against the rubric's judged tells. Non-rubric observations (not filed, no tell fits): rialto-web `components/flip-dot` and `components/handshake` overflow their demo card at 375 px; `demos/dashboard` and `demos/drivers` cookie banner overlays content and its text wraps one word per line over the table at 375 px; `examples/pricing-table` and `examples/reservations` full-page captures end at the fold (content clipped by an inner scroll container).
- **Calibration stamp:** `failed` (claude-opus-5-5, rubric v2: agreement 0.30, 3 inversions vs pass mark 0.8 / 0). `rate.mjs pairs`/`record` skipped; calibration not re-run.
- **Rubric migration:** `migrate --from 1 --to 2` — 0 rekeyed, 0 retired.
- **Issue states:** 38 ledger issues, all `closed`. Labelled set via REST `search/issues`: 42 issues, 1 page, `incomplete_results: false`, 0 open.
- **Plan:** exit 0 — create 1 (`marketing|shipped|r2|bugs/failed-request`), 0 seeds, 0 fix-PR candidates.
- **STOPPED FILING:** the `create` (via `gh api POST …/issues`, since the GitHub MCP server is retired in this sandbox) was **denied by the auto-mode permission classifier** (`[Undermining Oversight]`). Not retried, not worked around. No issue created, `findings.mjs record` not run for it, so the finding stays unfiled and the next fire re-plans the same create. Issues created 0 / reopened 0 / commented 0. Seeds 0.
- **Fix PRs:** none (no candidate; filing stopped).
- **P1 SLA:** 0 open P1 issues, 0 breaches, 0 escalated.

## 2026-11-30 — mbe-learning-loop

**Sensors:** 19/19 available — ✅ Healthy (acmm L5 73/83, ciHealth 100% (10/10) at report time, mutationScore 98.21% PASS, 0 metricsFreshness issues, e2eStability 8 consecutive non-frontend failures flagged by its own sensor as "likely environment issue, not a regression")
**Regressions (sensor-report.mjs):** 0 detected, 0 issues created
**Sentry triage (Step 1b):** skipped — MCP authorization expired (`whoami` refused); not re-authenticated this fire
**Verifications:** 5 checked (48h window) — 1 verified (#10681), 4 reopened (#10732, #10706, #10707, #10708), 0 abstained
**Fix-protocol redirect:** all 4 reopens root-caused this fire (fix-protocol.md §1 in-context). #10732's actual incident (a `caching-for-turbo` pin mismatch) was already fixed by two other sessions' merged PRs (#10734, #10736, both green `CI Gate` before merge); #10706/#10707/#10708 were false positives — their own fixes were merged and green 90+ minutes before that unrelated incident started. `verify-fixes.mjs`'s aggregate last-10-runs CI pass-rate window doesn't distinguish "this issue's own fix regressed" from "an unrelated, already-fixed incident overlapped the window." Closing the 4 issues was denied by the auto-mode classifier (destructive-action policy); commented evidence on each instead, removed their `ready` label (so implement-queue doesn't work a phantom fix), and added `ready-for-human` to #10732 for the Owner to confirm-and-close. Filed #10738 (`ready`) for the verify-fixes.mjs false-positive class itself — a safe one-fire code fix would have weakened two pinned threshold-boundary tests in `verify-fixes.test.mjs`, so it needs dedicated design judgment rather than a rushed patch (fix-protocol.md §4). 0 fix PRs opened this fire (of 2 allowed): the only root-causeable code issue found needed more care than this fire's budget allows.
**AI issue feedback (Step 2b):** 7 categories; `sentry` is the only one over the 40%-rejected budget-halving line (1/1 rejected — n=1, not statistically meaningful); `ci-fix` 3% rejected (86 total), all others 0%. Budgets: ci-fix 3, feature 3, meta-improvement 3, audit 3, acmm 3, sentry 1, agent-failed 3.
**Skill proposals:** 0 (not Friday — skill-extraction day)
**Threshold notes:** `threshold-tuner` auto-applied 1 adjustment this fire: `ci.ci_pass_rate_drop` 5.5 → 6 (tagged `regression-false-positive`, consistent with today's verify-fixes false positives). 30-day verification log (146 entries): 18 verified / 10 failed / 118 abstained (skip). Fix-effectiveness rate over definite verdicts (verified / (verified + failed)) = 64.3% — above the 50% review line, no action. False-positive rate (rejected/wontfix share) stays under 30% in every category but the n=1 `sentry` outlier — no threshold loosening warranted.

## 2026-12-01 — mbe-evening

### Implement-queue iteration (Phase 0-4, batch of 1)

Main green (preflight: 0 failing runs of last 5 on `main`). 3 open PRs, all foreign to this queue (chaos-agent's #10753, mbe-dev-speed's #10751, mbe-learning-loop's #10741 — none close an issue this queue's state labels track) — none gated or merged. Base fresh (0 commits behind `origin/main`); `strictMain: true`.

Of 17 `ready` issues: 1 `blocked`, 2 `tracking`/ledger issues, 8 (`#10478`-`#10485`) self-contradicting (`ready` label, body says "needs the Owner's go"), 4 more `blocked`, 1 stateless (`#10676`) evaluated for promotion but not promoted — its own body says it needs an Owner decision on cost-tracking source first. Only `#9473` (hospitality onboarding chat kill-test spike, dependency `#9437` confirmed merged) was independent and claimable. Claimed, model tier `opus`, dispatched to one worker.

**Worker outcome:** PR #10757 opened (base `main`, not draft), all gates green (`services/agent` lint/typecheck/test, `check-adr`, `check-deps`, `check:knip`, `detect-instruction-rot`, full `pnpm regen` clean). The worker investigated but could not reach the kill-test decision itself — no `ANTHROPIC_API_KEY`/`GEMINI_API_KEY` in this sandbox, so the live ten-phrasing run never executed; it verified the harness end-to-end with an invalid key (all ten requests reached the real route/API and failed as designed, no false "kill"). Labeled `#9473` `needs-review` (not `has-pr`) with evidence posted, since the acceptance criteria (phrasing table + recorded decision) aren't met — PR body says `Part of #9473`, not `Closes`, deliberately. PR #10757 itself is legitimate standalone code (scorer, tests, docs) and is still in the merge gate: CI was `pending` at iteration end (subscribed to the PR for the CI-green/review follow-up; not blocked on synchronously here). Telemetry row appended (`issue_number: 9473, pr_number: 10757, model_tier: opus, subagent_tokens: 117093, tool_uses: 61, duration_ms: 475922, reviewer_verdict: null` — gate unresolved) and pushed to `metrics-data`. Worktree retained (open PR); reaper found nothing else eligible.

### Progress-tracker metrics (7d, audit+ci-fix)

| Metric                 | Value                                                                                                                                                                          | Status                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Created (7d)           | 124                                                                                                                                                                            | —                                                                     |
| Closed (7d)            | 127                                                                                                                                                                            | —                                                                     |
| Closure Rate           | 127/124 ≈ 102%                                                                                                                                                                 | 🟢 Green (>80%)                                                       |
| Time-to-Close          | mean 26.3h (n=127)                                                                                                                                                             | 🟡 Yellow (24-72h)                                                    |
| Agent Success          | has-pr/(has-pr+agent-failed), open snapshot = 0/(0+0)                                                                                                                          | n/a — clean snapshot, not a trend claim                               |
| CI Pass                | 8/8 settled of last 20 main runs = 100% (12 skipped excluded)                                                                                                                  | 🟢 Green (>95%)                                                       |
| Queue (ready)          | 16                                                                                                                                                                             | 🔴 Red (>10) — see Patterns: only 1 of 16 was actually drain-eligible |
| Stale (ready>7d)       | 0                                                                                                                                                                              | 🟢 Green                                                              |
| Blocked (agent-failed) | 0                                                                                                                                                                              | 🟢 Green                                                              |
| Skipped (agent-skip)   | 0                                                                                                                                                                              | 🟢 Green                                                              |
| Reverts (7d)           | 1                                                                                                                                                                              | 🟢 Green (<3/week)                                                    |
| Daily/7d Spend         | agentCost sensor: $1.82 attributed (7d, 5 sessions), $0 attributed today — plus 4 queue-worker telemetry rows / 848,371 tokens (7d) with `cost_usd: null`, **unknown**, not $0 | n/a — see Patterns                                                    |
| Cost/Issue             | not computable — 7d spend is partly unknown (queue-worker `cost_usd` gap, #5885/#10676)                                                                                        | n/a                                                                   |

### Patterns

- **Third consecutive day the raw Queue count is far larger than the Owner-actionable backlog** (2026-11-29: 4/6 not actionable; 2026-11-30: 17/17 not drain-eligible; today: 16/17 not actionable). Per the 2026-11-30 entry's own instruction ("file the meta-improvement issue now ... instead of re-observing it a fourth time"), filed **#10758** proposing the `compose`/promote hook mechanically recognize `tracking`/`deferred`/a stated-precondition body line before Phase 1, plus a separate label-hygiene ask to reconcile `#10478`-`#10485` (now 8 self-contradicting issues, not just the `#10478` singleton flagged yesterday — same 2026-11-28 batch, same deferral text).
- Queue-worker cost attribution is still a real gap, not just a reporting nit: today's own worker (#9473, 117,093 tokens) adds to the 848,371-token, cost-unknown pool `#10676` already tracks and is itself stuck pending an Owner decision on the spend source.
- `review_coverage_trend` regression (`#10536`, blocked) unchanged this cycle — carried forward to `/optimize-implement-queue` below, not re-triaged here.
- Main stayed green over the measured window (8/8 settled runs, 1 revert) — no CI-stability pattern to report.

### Recommendations

- Owner: decide #9473's remaining step (a human with a model key runs the live kill-test harness and records the decision — see PR #10757) and the cost-tracking-source decision blocking `#10676`'s promotion.
- Owner: reconcile the `ready`+`deferred` self-contradiction on `#10478`-`#10485` per `#10758`.
- No circuit-breaker action needed this cycle (1 claim, 0 failures, 1 PR pending gate).

### Skipped Issues

0 (`agent-skip` label: empty). (15 of the remaining 16 `ready` issues were judgment- or rule-skipped this cycle, not `agent-skip` — see Implement-queue iteration, Phase 1, above.)

## 2026-12-01

**queueEfficiency:** composite 0.933 (baseline n/a) — healthy
**Difficulty distribution:** size:m:53, size:xs:59, size:xl:14, size:s:93, size:l:22
**Issues filed:** 0

## 2026-12-01 — mbe-ui-quality

- **State:** `state.mjs checkout` source `main` (ledger branch recreated from `origin/main`, nothing to merge, no conflicts).
- **Routes:** 35 due / 34 captured / 34 audited (marketing 2, rialto-web 29, hospitality 3). Unreachable: 34 `unreachable:auth` (hospitality), 1 `unreachable:build` (`rialto-web *`, no fixture). All three app builds and capture runs exited 0.
- **Judge:** 34 routes judged, 0 unjudged, 0 dropped tells. 3 judged findings (rialto-web `demos/auth-flow` and `demos/drivers/:id` gray-card-border, `demos/layouts` generic-hero-copy).
- **Calibration stamp:** `failed` (claude-opus-5-5, rubric v2: agreement 0.3, 3 inversions vs pass mark 0.8 / 0). Rating pairs and record skipped. Calibration was not re-run. The plan dropped all 3 agent-built findings, as intended.
- **Mechanical:** 0 findings (two `/gen/` links in marketing are out of inventory, so no finding).
- **Rubric migration:** `migrate --from 1 --to 2`: nothing re-keyed, nothing retired (every r1 key already closed).
- **Filing:** plan had 0 actions. Issues created 0 / reopened 0 / commented 0. Seeds 0. 42 ui-quality-labelled issues read, no drift.
- **Fix PRs:** none (no `fix_pr_candidate`).
- **P1 SLA:** 0 open P1 issues, 0 escalated.
- **Coverage before this fire:** 100% (146/146).
- **Seen outside the rubric (no tell fits it, so nothing was filed; a human should decide):** at 375px, the rialto-web demo cookie-consent banner squeezes its message to one word per line, and the banner overlaps form fields and buttons on `demos/login`, `signup`, `session-expired`, `auth-flow`, `drivers/*`, `teams/new`, `telemetry` and `layouts`. At 375px `components/navbar`, the navbar demo escapes its container and covers the page title.
- No blockers, no stopped filing, no pipeline bugs.

## 2026-12-01

**Sensors:** 18/19 available (queueEfficiency: query failed — spawnSync ETIMEDOUT, transient; metric itself still fresh at 0.8d per metricsFreshness)
**Regressions:** 0 detected by sensor-report, 0 issues created — but this fire's own output surfaced 2 root-causable bugs outside the sensor report, fixed per fix-protocol.md rather than ticketed
**Fix PRs opened (mbe-learning-loop):** 1/2 — PR #10844 "fix(scripts): persist regression-tunables.json across ephemeral checkouts (mbe-learning-loop)". Root cause: `.github/regression-tunables.json` was absent from `DURABLE_OUTSIDE` in `scripts/metrics-store.mjs`, so `persist-metrics.mjs` silently dropped the threshold-tuner's own regression-threshold writes on every ephemeral checkout (same class as #4801's `auto-qa-tuning.json` fix) — found when this fire's own Step 5 tuner run left the file dirty and uncommitted. Reviewed (`reviewer` pass 9/10), handed to `reviewed-merge.yml` via the `reviewed` label; not merged by this routine.

A second finding on the same branch — this PR's own `Build` job failing `pnpm audit --audit-level=high` on a freshly-published high-severity minimatch advisory (GHSA-cf2h-pxjq-68xw) reachable via `tools/mutation-testing`'s stryker-mutator deps — was root-caused and fixed (bumping the existing CVE-override's target `^11.0.1`→`^11.0.7` per gotchas-dependencies.md), but while in review `mbe-feature-drain` independently landed the byte-identical fix first (main@0c580074d, PR #10846). The fix-protocol's own "check again immediately before opening/pushing" step caught this: the duplicate commit was dropped from #10844 (fresh branch off current `main`, cherry-pick the surviving commit, merge `main` back in — no force-push, since the harness blocks that as destructive), re-reviewed, and #10844 now holds only the regression-tunables fix. Counts toward this fire's 2-fix-PR budget as 1 opened PR, not 2, since the duplicate commit never shipped as its own PR.
**Verifications:** 5 checked, 1 verified (#10839 CI pass rate recovered to 100%), 0 failed/reopened, 4 skipped (insufficient run count or no matching verifier)
**Sentry triage:** skipped — stored MCP access token expired, needs re-authorization (not a repo-fixable regression)
**Skill proposals:** n/a (Tuesday; weekly session-log analysis runs Fridays)
**Threshold notes:** auto-tuner applied 3 adjustments from the 48h verification pass — `ci-fix` threshold 1.322→1.297 (high-fp-rate), `bug` threshold 0.9→0.853 (high-fp-rate), `ci.ci_pass_rate_drop` 6→6.5 (regression-false-positive). No manual loosening needed beyond this.

## 2026-12-02 — progress-tracker

### Metrics

| Metric                                             | Value                                                                                                                                                                                                       |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Created (7d, audit+ci-fix)                         | 140                                                                                                                                                                                                         |
| Closed (7d, audit+ci-fix)                          | 131                                                                                                                                                                                                         |
| Closure Rate                                       | 93.6% — green                                                                                                                                                                                               |
| Time-to-Close (mean)                               | ~26.0h — yellow (just over the 24h green line)                                                                                                                                                              |
| Agent Success (queue telemetry, 7d, n=299 claimed) | 298/299 merged (99.7%); review verdicts: 255 pass / 3 flag / 41 no-verdict-comment                                                                                                                          |
| CI Pass (main, last 20 runs, skipped excluded)     | 11/12 = 91.7% — yellow                                                                                                                                                                                      |
| Queue (ready)                                      | 5 — yellow (boundary); 4 of 5 carry explicit unmet preconditions (#9834, #9704, #9670 date/streak-gated; #10536 is this loop's own regression-tracking issue, see below), so the truly open backlog is thin |
| Stale (ready>7d)                                   | 0 — green (oldest ready issue is ~6.3d old)                                                                                                                                                                 |
| Blocked (agent-failed)                             | 0 — green                                                                                                                                                                                                   |
| Skipped (agent-skip)                               | 0 — green                                                                                                                                                                                                   |
| Daily Spend (attributed)                           | $0 today via recordSpend (no `mbe agent run`/`eval` sessions yet today)                                                                                                                                     |
| 7d Spend (attributed)                              | $1.82 via recordSpend (5 sessions) + 848,371 tokens across 4 queue-worker sessions with cost_usd unknown (#5885 gap persists); 295 queue-telemetry rows this window carry no usage at all                   |
| Cost/Issue                                         | unknown — most queue-worker rows have no cost_usd                                                                                                                                                           |

### Patterns

- **implement-queue iteration this run (mbe-evening):** 0 of the 5 `ready` issues were independently claimable — #10866 collides on `special-dates-chat-adapter.ts` with open PR #10862 (same file); #9834/#9704/#9670 all state explicit unmet preconditions in their bodies ("do not start before" / date-gated / streak-gated); #10536 is this loop's own `queueEfficiency` regression-tracking issue, left for `/optimize-implement-queue`'s fix-protocol rather than claimed generically. Promoted 1 stateless candidate instead (#10804, dependency-freshness bump) after judging the 11 other stateless candidates (`#10867`–`#10878`) to be one systemic flaky-E2E root cause (identical branch set, overlapping first/last-seen window on 2026-12-01) rather than 11 independent fixes — mechanically promoting 3 of them risked 3 workers chasing the same root cause. Flagging this cluster for a human/dedicated-investigation pass rather than fragmenting it.
- **Review coverage regression (#10536, still open):** `review_coverage_trend` dropped from 0.583 baseline to 0.348 (−0.235, high severity) per a prior optimize-implement-queue run. This run's own queue-telemetry sample (41/299 rows with no verdict comment, ~14%) is directional evidence of the same gap, not a recomputation of the sensor's own metric — root cause still needs the dedicated investigation #10536 asks for.
- **Open PR backlog carried 3 pre-existing PRs into this iteration's gate** (none opened by this run): #10862 (hospitality chat-fills-forms, closes the #10857 chain) came back `flag` (score 6/10) from the universal reviewer — two substantiated chat-validation gaps (special-dates single-row shared-message bug reaching the saved guest message; close-dialog incomplete-`when` not refused at chat level) — now in retry per the gate's one-retry policy. #10886 (mbe-dev-speed tooling, no linked issue) and #10882 (Cursor-agent rialto fix, `tier:sensitive`, no tracking issue) are both foreign to this driver (no issue closed, or a different automation) and green; left for a human `/ship-pr` pass rather than gated/merged here, to keep this run inside its "≤3 ready issues" scope.

### Recommendations

- Root-cause #10536 (`review_coverage_trend`) before it recurs — this run's own no-verdict-comment rate is consistent with the regression and worth cross-referencing once the dedicated investigation runs.
- Consider splitting the `#10867`–`#10878` flaky-E2E cluster into one root-cause issue + explicit duplicates, rather than leaving 11 same-symptom issues stateless indefinitely — a future promote pass will hit the same ambiguity.

### Skipped Issues

0 `agent-skip` issues open.

## 2026-12-02

**queueEfficiency:** composite 0.945 (baseline n/a) — healthy
**Difficulty distribution:** size:s:78, size:xs:57, size:l:19, size:m:41, size:xl:12
**Issues filed:** 0

## 2026-12-05 — progress-tracker (mbe-evening, fired 2026-12-03, delayed by a ~2d worker-process suspension)

### Metrics

| Metric                                         | Value                                                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Created (7d, audit+ci-fix)                     | 97 (audit 9, ci-fix 88)                                                                                        |
| Closed (7d, audit+ci-fix)                      | 81 (audit 6, ci-fix 75)                                                                                        |
| Closure Rate                                   | 83.5% — green (>80%)                                                                                           |
| Time-to-Close (mean)                           | ~30.7h — yellow (24-72h band)                                                                                  |
| Agent Success                                  | N/A — 0 has-pr / 0 agent-failed open at snapshot                                                               |
| CI Pass (main, last 20 runs, skipped excluded) | 5/5 = 100% — green (13 skipped, 1 cancelled, 1 null excluded)                                                  |
| Queue (ready)                                  | 8 — yellow (5-10 band)                                                                                         |
| Stale (ready>7d)                               | 3 — #9834, #9704, #9670, all explicitly precondition-blocked in their own bodies, not neglected                |
| Blocked (agent-failed)                         | 0 — green                                                                                                      |
| Skipped (agent-skip)                           | 0 — green                                                                                                      |
| Daily Spend (attributed)                       | $0 via recordSpend; 1 queue-worker session dispatched today (#10925), cost_usd not recorded                    |
| 7d Spend (attributed)                          | $0 via recordSpend; 468,086 tokens across 3 queue-worker sessions this week, cost unknown (114 rows w/o usage) |
| Cost/Issue                                     | unknown — cost_usd null on all attributed queue-worker rows this window                                        |
| Reverts (7d)                                   | 1 — fine (<3/week)                                                                                             |

### Patterns

- `ci-fix` volume (88 created / 75 closed in 7d) is dominated by `scripts/e2e-cross-branch-red.mjs`-filed per-spec-line issues for Hospitality E2E flakiness (`availability-*.spec.ts`, `timeline-*.spec.ts`, `locale-sweep.spec.ts`, `form-chat-layout.spec.ts`) — one systemic root (an advisory, non-gating suite) spawning many near-duplicate issues instead of one tracked flake. #9834 (ready, blocked) already proposes promoting it to a required check once 28 consecutive green PR runs accrue — still unmet.
- 3 of 8 `ready` issues are explicitly precondition-blocked in their own bodies (#9834, #9704, #9670) and were correctly left unclaimed by this iteration's `implement-queue` compose step despite carrying `ready`. #9670's precondition ("on or after 2026-12-05") is now met as of today.
- This iteration's single dispatched worker (#10925, favicon fix) opened PR #10933, sat with `CI Gate` green and no specialist/fast-path match for ~2 days (the session hosting the queue was suspended for that window), then was merged directly by the Owner rather than through this queue's gate — `reviewer_verdict` recorded as `error` (no review ran) rather than `pass`, per the fail-closed telemetry rule.
- Queue-worker spend is visible only in tokens (468k over 3 sessions this week), never `cost_usd` — the agentCost sensor still cannot report a dollar cost for implement-queue work (#5885 gap persists).

### Recommendations

- No `/loop` escalation needed: queue size (8, yellow) is mostly precondition-gated backlog, not a true bottleneck.
- Worth a human look if it recurs: a queue-driven PR sitting gate-eligible for ~2 days before a human merges it bypasses this queue's review gate entirely. Here the cause was session suspension, not a process gap — no action taken.

### Skipped Issues

None (0 agent-skip).

## 2026-12-05

**queueEfficiency:** composite 0.961 (baseline n/a) — healthy
**Difficulty distribution:** size:xs:37, size:s:50, size:m:28, size:l:16, size:xl:6
**Issues filed:** 0

## 2026-12-02 — mbe-ui-quality

- **State:** `state.mjs checkout` source `main` (ledger branch recreated from `origin/main`, nothing to merge, no conflicts).
- **Routes:** 40 due / 39 captured / 39 audited (marketing 4, rialto-web 30, hospitality 5). Unreachable: 34 `unreachable:auth` (hospitality), 1 `unreachable:build` (`rialto-web *`, no fixture). All three app builds and capture runs exited 0.
- **Judge:** 39 routes judged, 0 unjudged, 0 dropped tells. 1 judged finding: hospitality `i/:token` agent-built/gray-card-border (three stacked outlined cards with outlined buttons inside).
- **Calibration stamp:** `failed`. This is the first fire at rubric v3, so the key was `stale` and calibration ran once: claude-opus-5-5 scored agreement 0.4 with 3 inversions; the pass mark is 0.8 / 0. Rating pairs and record were skipped, and calibration was not re-run.
- **Mechanical:** 0 findings (the four `/gen/` links in marketing are out of inventory, so no finding).
- **Rubric migration:** `migrate --from 1 --to 3` and `--from 2 --to 3`: nothing re-keyed, nothing retired (every old key was already closed).
- **Filing: stopped.** `findings.mjs plan` exited 2. #10814 (`mbe-ui-quality: steps 7b/7d/7h depend on retired mcp__github__* tools…`, labelled `meta-improvement`, `ready-for-human`, `ui-quality`) carries the `ui-quality` label, but the findings ledger does not know it and its title is not a finding title. The plan opened escalation #10911. To unblock filing, a human removes the `ui-quality` label from #10814 and then closes #10911. Issues created 0 (findings) + 1 escalation / reopened 0 / commented 0. Seeds 0. The plan would have dropped the judged finding anyway, because calibration failed.
- **Fix PRs:** none (filing stopped).
- **P1 SLA:** skipped (filing stopped before step 6h). No P1 findings this fire.
- **Coverage before this fire:** 100% (146/146).
- **GitHub path:** the `mcp__github__*` tools are retired in this sandbox. Every GitHub read and write went through `gh api` REST, which worked. This is the same concern #10814 raises.
- No blocker, no pipeline bug.

## 2026-12-05

**Sensors:** 19/19 available (status: Healthy — ACMM L5 73/83, CI 100% (9/9), mutationScore 98.21% PASS, queueEfficiency composite 0.96)
**Regressions:** 0 detected by sensor-report, 0 issues created, 0 fix PRs needed (nothing in context to root-cause this fire)
**Verifications:** 2 checked (48h window), 0 verified, 0 failed/reopened, 2 skipped (#10945 Sentry verification unavailable — MCP auth expired, #983; #10937 only 1 CI run since fix, too few to judge)
**AI issue feedback:** 8 categories updated; sentry rejection rate 50% (n=2, budget already halved to 1); all other categories ≤5% rejected
**Sentry triage:** skipped — stored MCP access token expired, needs re-authorization (not a repo-fixable regression; tracked via #983)
**Skill proposals:** n/a (Saturday; weekly session-log analysis runs Fridays)
**Threshold notes:** auto-tuner found no adjustments needed this fire

## 2026-12-05 — mbe-learning-loop (2nd fire)

**Sensors:** 19/19 available (status: 1 regression)
**Regressions:** 1 detected — `queueEfficiency.review_coverage_trend`: 0.763 → 0.676 (-0.087, medium). Duplicate of already-open #10536 (same sensor+metric; its root-cause fix #10564 is already merged to main, and #10536 is labelled `blocked` pending verification by the next _optimize-implement-queue_ run, not this routine). Per the skill's own dedup rule, filed no new issue. Per fix-protocol §1, this finding was not "in context" for a fresh fix this fire — the fixable root cause was already landed by a different session, and the only remaining acceptance criterion (recovery ≥ 0.583) is already satisfied by the current reading (0.676); further decline is a day-over-day trend-window signal with no new code-level cause surfaced this fire. No fix PR opened; no action taken on #10536 itself.
**Fix PRs opened:** 0. **Issues filed:** 0.
**Verifications:** 3 checked (48h window) — 1 verified (#10969 `fix(agent): upstreamStatus misses a 429 wrapped in AI_RetryError`, CI pass rate 100% 10/10 on main), 0 failed/reopened, 2 skipped (#10999 only 2 CI runs since fix — too few to judge; #10945 Sentry verification unavailable, MCP auth expired, #983).
**AI issue feedback:** 8 categories refreshed — ci-fix 96 total/3% rejected, feature 55/0%, meta-improvement 27/0%, sentry 2/50% (budget held at 1), dependencies 1/0%, audit 18/0%, acmm 1/0%. No category crossed the >40% halving line this fire beyond sentry's existing halving.
**Sentry triage:** skipped — `mcp__sentry__whoami` still answers "Authorization Expired"; needs human re-authorization, tracked via #983.
**Skill proposals:** n/a — Saturday; weekly session-log analysis runs Fridays.
**Threshold notes:** auto-tuner (inside `verify-fixes.mjs`) found no adjustments needed. 30-day fix-effectiveness over non-skip verifications: 23/33 ≈ 70%, above the 50% floor. Feedback-derived rejection rates are all ≤5% except `sentry` (n=2, too small to be meaningful), well below the 30% loosen-trigger — no threshold changes recommended.

## 2026-12-06 — mbe-evening

### Metrics

| Metric                                       | Value                                                                 | Status                            |
| -------------------------------------------- | --------------------------------------------------------------------- | --------------------------------- |
| Created (7d, audit+ci-fix)                   | 41                                                                    | -                                 |
| Closed (7d, audit+ci-fix)                    | 36                                                                    | -                                 |
| Closure Rate                                 | 87.8%                                                                 | Green (>80%)                      |
| Time-to-Close (mean)                         | ~101.8h                                                               | Red (>72h) — see Patterns         |
| Agent Success (merged/claimed, 7d telemetry) | 92/95 = 96.8%                                                         | Green (>70%)                      |
| CI Pass (main, last 20 push runs)            | 19/20 = 95.0%                                                         | borderline (at the 95% line)      |
| Queue (open `ready`)                         | 10                                                                    | Yellow (5-10)                     |
| Stale (`ready`, by issue age >7d)            | 2 (#9834, #9704 — both precondition-gated by design, not neglected)   | contextual                        |
| Blocked (`agent-failed`)                     | 0                                                                     | Green                             |
| Skipped (`agent-skip`)                       | 0                                                                     | Green                             |
| 7d Spend (attributed, `mbe agent run`)       | $0.37 (1 session)                                                     | Green                             |
| Queue workers (7d, implement-queue)          | 14 sessions, 1,866,921 tokens, cost unknown (80 rows lack `cost_usd`) | n/a — not estimated, per the rule |
| Reverts (7d)                                 | 0                                                                     | Green                             |
| Meta-improvement backlog                     | 377 total, 4 open                                                     | Green                             |

### Patterns

- This evening's implement-queue iteration claimed 2 issues via the `promote` hook (all 10 standing `ready` issues were non-actionable: 6 are a dependency chain blocked on open #11015→#11013/#11014 "chat resources as generative UI", and 3 — #10536, #9834, #9704 — carry explicit human/precondition holds). #11038 (hospitality walk-in focus a11y) merged clean, reviewed 9/10. #11033 (chat-probe empty-reply regression) was flagged twice by the Owner's own review over a write-duplication risk the first fix missed; retry exhausted per policy, now `needs-review` and left for a human — the Owner is actively reviewing PRs in this repo in near-real-time tonight.
- Time-to-close is pulled red almost entirely by long-lived precondition-gated issues (#9834 waiting on a 28-run green-CI streak, #9704 on a 14-day post-cutover window, #10536 needing manual root-cause review), not by agent throughput: telemetry shows 92 of 95 issues claimed this week were merged, most same-day.
- CI pass rate on main sits exactly at the 95% threshold (1 red run in the last 20 push runs this week) — worth a glance, not yet a pattern.
- #10536 (`queueEfficiency.review_coverage_trend` regression) is still open and `blocked`; per 2026-12-05's log entries its root-cause fix (#10564) already merged and the metric already recovered above baseline — this is the next `optimize-implement-queue` run's to verify and close if still true.

### Recommendations

- No new meta-improvement issue: nothing here is a fresh 3+ day pattern — #10536 is already tracked and awaiting the next optimize-implement-queue verification pass.
- Nothing to auto-retry (`agent-failed` count is 0).

### Skipped Issues

0 skipped after max retries.

## 2026-12-06

**queueEfficiency:** composite 0.933 (baseline n/a) — healthy
**Difficulty distribution:** size:m:19, size:l:11, size:s:46, size:xs:31, size:xl:3
**Issues filed:** 0
**review_coverage watch:** 0.591 (n=110), still above #10536's 0.583 recovery floor but sliding back down from Dec 5's 0.676 (trail: 0.758 → 0.723 → 0.591). The sensor's own `isRealRegression` check did not flag this run (`regressions: []`), so no new issue filed and #10536 left open rather than closed — its AC#1 ("stops declining") isn't yet true even though AC#2's floor is still cleared. Worth a look if the next run shows it below 0.583.

**context:** median 139k tokens/worker, n=10 (prior 157k, -11%) · prompt 127 KB. Biggest prompt file: the skill's own `SKILL.md` (21.4 KB). Biggest worker row: PR #10990 at 369,963 tokens (`feat(agent): localized localDateTime for chat prose, drop post-tool restatements (F35)` — 14 files, 553 additions, a cross-cutting change touching many call sites, not an outlier worth investigating).

**tooling:** nothing new. Checked `worktree.sparsePaths`/`PostCompact` (both old, v2.1.76, and apply to the CLI `--worktree` flag / `EnterWorktree` tool, not the Agent-tool `isolation: "worktree"` mechanism this queue's workers actually use) and the December 2026 third-party-reported 400K auto-compaction change (nothing specific to queue workers or worktrees). No qualifying finding this run.

## 2026-12-06 — mbe-ui-quality

- **State:** `state.mjs checkout` source `branch` (`ui-quality/ledger` existed; merged `origin/main` a603b1e, no conflicts).
- **Routes:** 40 due / 39 captured / 39 audited (marketing 1, rialto-web 38, hospitality 0). Unreachable: 34 `unreachable:auth` (hospitality), 1 `unreachable:build` (`rialto-web *`, no fixture). All three app builds and capture runs exited 0.
- **Judge:** 39 routes judged, 0 unjudged, 0 dropped tells, 0 judged findings.
- **Mechanical:** 0 findings (marketing `shipped/:slug` links `/gen/`, which is out of inventory, so no finding).
- **Calibration stamp:** `failed`. The key for claude-opus-5-5 at rubric v3 was already failed (agreement 0.4, 3 inversions; pass mark 0.8 / 0). Rating pairs and record were skipped. Calibration was not re-run.
- **Rubric migration:** `migrate --from 1 --to 3` and `--from 2 --to 3`: nothing re-keyed, nothing retired.
- **Filing: stopped (second fire running).** `findings.mjs plan` exited 2. #10814 still carries the `ui-quality` label, the findings ledger does not know it, and its title is not a finding title. Escalation #10911 is still open, so the plan wrote no new escalation. To unblock filing, a human removes the `ui-quality` label from #10814 and then closes #10911. Issues created 0 / reopened 0 / commented 0. Seeds 0.
- **Fix PRs:** none (filing stopped).
- **P1 SLA:** skipped (filing stopped before step 6h). No P1 findings this fire.
- **Coverage before this fire:** 100% (146/146).
- **GitHub path:** `mcp__github__*` is retired. Every GitHub read and write went through `gh api` REST, which worked.
- **Seen but not rubric tells (not filed):** on mobile 375px, the `demos/auth-flow` cookie banner text overlaps the page content, the `components/handshake` "API" station label overflows its card, and the `components/split-flap` board is clipped at its card edge.
- No blocker, no pipeline bug.

## 2026-12-06 — mbe-learning-loop

**Sensors:** 19/19 available
**Regressions:** 1 detected (`queueEfficiency.review_coverage_trend`: 0.758 → 0.723 → 0.49, high), 0 issues created
**Verifications:** 5 checked, 3 verified (#11085, #11079, #11056), 0 failed/reopened, 2 skipped (#11107 too few CI runs since fix, #11105 no Lighthouse inventory)
**AI issue feedback:** 7 categories collected, budgets unchanged (default 3 each)
**Skill proposals:** 0 (not Friday — skill-extraction day is configurable, default Friday; today is Sunday)
**Threshold notes:** 90-day false-positive rate (wontfix+rejected / total) across AI-created issues is 47.5% overall (ci-fix 70.4%, audit 63.6%, meta-improvement 14.8%, feature 23.3%) — above the 30% guard that would normally say "loosen thresholds." Not treating this as a tuning signal this fire: the window spans the Owner's 2026-11-27 "fix it, don't ticket it" policy (#9947), which likely closed a backlog of now-obsolete `ci-fix`/`audit` issues as `wontfix` en masse rather than reflecting miscalibrated detection — re-check once the 90-day window has rolled past that date. Fix-effectiveness rate (30d, verified/judged, skip excluded) is 72.2% (26/36) — healthy, no action.

**review_coverage regression — de-duplicated, not fixed:** the one regression (above) is the same sensor+metric #10536 already tracks (open, `ready`+`meta-improvement`+`blocked`, waiting on verification since #10564's ENOBUFS fix). Confirmed #10564's fix is live on main (`GH_MAX_BUFFER_BYTES` in `scripts/collect-queue-telemetry-from-github.mjs`) and the Dec 5 `metrics-collectors.yml` run (id 47559503853) ran the collector clean. Root cause of _today's_ reading: `.metrics-data/queue-telemetry.jsonl`'s newest row is `claimed_at: 2026-12-06T01:15:47Z`; `metrics-collectors.yml` (cron `29 11 * * *`, the only writer of GitHub-backstop telemetry rows) has no run yet today (last run Dec 5 19:25 UTC) — ~8h past schedule but still inside the documented 12h GH-Actions-jitter tolerance, so `scheduled-workflow-health.mjs` correctly isn't flagging it. The ~60 PRs merged since 01:15 UTC (several `agent-authored`) have no telemetry row yet, which `review_coverage`'s denominator (all agent PRs merged in the trailing 7 days) counts as uncovered regardless. Same-day watch earlier today already caught this sliding (0.676 → 0.591, logged above under the plain `## 2026-12-06` entry) before it crossed the trend threshold; this fire is the read that crossed it. No fix PR opened — the two candidate causes (GH Actions scheduling jitter, and the backstop's inherent same-day lag) are both documented, accepted tradeoffs, not bugs; changing core `queueEfficiency` regression-detection logic on this evidence alone risked scope creep on a metric several other sensors depend on. Commented on #10536 with this evidence instead of filing a duplicate; left `blocked` as-is for the next fire or whenever `metrics-collectors.yml` next completes to re-check whether `review_coverage` recovers.

- No blocker, no pipeline bug.

## 2026-12-07 — mbe-evening

### Metrics

| Metric                                       | Value                                                                  | Status                            |
| -------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------- |
| Created (7d, audit+ci-fix)                   | 40                                                                     | -                                 |
| Closed (7d, audit+ci-fix)                    | 43                                                                     | -                                 |
| Closure Rate                                 | 108%                                                                   | Green (>80%)                      |
| Time-to-Close (mean)                         | ~45.9h                                                                 | Yellow (24-72h)                   |
| Agent Success (open `has-pr`/`agent-failed`) | n/a — 0 of each currently open                                         | nothing stuck                     |
| CI Pass (main, last 20 push runs)            | 11/11 = 100% (9 `skipped` excluded from the denominator, 0 `failure`)  | Green (>95%)                      |
| Queue (open `ready`)                         | 4 (#10684, #10536, #9834, #9704)                                       | Green (<5), but see Patterns      |
| Stale (`ready`, by issue age >7d)            | 3 (#10536 8d, #9834 10d, #9704 12d) — all precondition-gated by design | contextual                        |
| Blocked (`agent-failed`)                     | 0                                                                      | Green                             |
| Skipped (`agent-skip`)                       | 0                                                                      | Green                             |
| 7d Spend (attributed, `mbe agent run`)       | $1.37 (4 sessions)                                                     | Green                             |
| Queue workers (7d, implement-queue)          | 14 sessions, 1,866,921 tokens, cost unknown (74 rows lack `cost_usd`)  | n/a — not estimated, per the rule |
| Reverts (7d)                                 | 0                                                                      | Green                             |
| Meta-improvement backlog                     | 4 open (#11155, #11111, #10817, #10536)                                | Green                             |

### Patterns

- Tonight's implement-queue iteration (Phase 0–4) claimed **0** issues: all 4 standing `ready` issues are non-actionable. `node scripts/filter-actionable-ready.mjs check` mechanically reported all four as `actionable` (its `PRECONDITION_RE` only matches the literal phrase "needs the Owner's go"), so each was checked by hand against its own body text instead of trusting that output alone:
  - **#10684** — the body itself carries an unresolved "Open decision (Owner)" between two tooltip designs; not implementable until the Owner picks one.
  - **#10536** — the `queueEfficiency.review_coverage_trend` regression; its own acceptance criteria say it is verified by the _next optimize-implement-queue run_ (tonight's Step 3), not by a generic worker. Already tracked as `meta-improvement`, so no duplicate needed.
  - **#9834** — precondition is 28 consecutive `success` Hospitality E2E runs since 2026-11-26 07:27 UTC. Measured directly: the most recent ~40 PR-triggered `e2e.yml` runs (through 2026-11-27) show a mix of `failure`/`cancelled`/`action_required` with no unbroken green streak — precondition clearly unmet.
  - **#9704** — precondition is 14 days after #9701/#9702 close with no "regenerate visual baselines" PR opened. Both closed 2026-11-26T02:1x Z; today is only ~11 of the required 14 days in.
  - This is the same three (#10536/#9834/#9704) correctly held on 2026-12-06 as well — a stable, understood hold, not a fresh pattern or a worker failure. The script's narrow regex is a known scope gap (its own docstring only claims the one phrasing), not filed as a fix tonight since it changed nothing about tonight's correct outcome.
- One stale `in-progress` leak found and reconciled during Phase 0: **#11139** had a 16h-old **draft** PR (#11142, CI Gate `failure`, no activity since 2026-12-06T23:27Z) and no newer worker on it. Transitioned `in-progress` → `needs-review` per the Phase 2 outcome table, with an explanatory comment; left the draft PR as-is for a human or a fresh worker.
- **#11143** (`automation/visual-baseline-regen/hospitality`, based on #11142's branch) is a foreign, explicitly `needs-review`/never-auto-merge baseline PR from a different automation — reported only, not gated or touched.
- Main is green: `CI Gate` = `success` on the current head (`f99f57f`, PR #11157, an unrelated `mbe-weekly-retro` docs merge that landed mid-run).
- No workers dispatched, nothing to gate, nothing to merge, nothing to reap, queue telemetry unchanged (`metrics-data.mjs push` reported "Nothing to push").

### Recommendations

- No new meta-improvement issue: nothing here is a fresh 3+ day pattern — #10536 is already tracked and awaiting tonight's optimize-implement-queue verification pass; #9834/#9704 are time-gated by design and will clear on their own schedule.
- Nothing to auto-retry (`agent-failed` count is 0).

### Skipped Issues

0 skipped after max retries.

## 2026-12-07

**queueEfficiency:** composite 0.903 (baseline n/a) — 1 regression(s) detected
**Difficulty distribution:** size:s:45, size:xs:35, size:m:20, size:l:9, size:xl:1
**Issues filed:** 0
**Regressions:**

- review_coverage_trend: 0.582 (was 0.723, Δ-0.141) [medium]

**review_coverage regression — root-caused and fixed, per `fix-protocol.md` (Owner's "fix it, don't ticket it", #9947):** `isRealRegression()` on the properly merged sensor object (the per-sensor `collect()` output's own `regressions` field was empty — `baseline` is always `null` under the live reader, per the code comment at `sensors-registry.mjs`'s `detectRegression` — so the finding only shows up in `sensor-report.mjs`'s top-level `regressions[]`, not `sensors.queueEfficiency.regressions`; merging the two before calling `isRealRegression()` is what made it return `true`) confirmed this is real, not difficulty-explained (the metric isn't `composite`, so the xl-dominance guard never applies to it). Root cause, found by hand: `reviewCoverage()`'s denominator is every `isAgentPr()` merged PR regardless of driver, but the review gate it measures only ever applied to a PR naming a closing issue (implement-queue's worker brief requires one `Closes #<N>` per PR). Of 108 agent-authored PRs merged in the trailing 7 days, 17 carried no telemetry row after excluding same-day lag and bookkeeping/dependabot noise; #11061 and #11066 — both merged, both agent-authored — name no closing issue at all (one explicitly: "must not close it"), so they were permanently uncovered by construction, not by a review-process failure, mechanically dragging the ratio down as more such PRs (direct feature-build sessions, chat-generative-UI incremental work) merge.
Fix: [#11167](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11167) — `reviewCoverage()` now filters `windowPrs` to ones `extractClosedIssue(pr.body)` can resolve before computing the denominator (reusing the backstop collector's own existing predicate); every other sub-metric still sees the full `windowPrs`. Threaded `body` through `readMergedAiPrsPaged`'s `gh pr list --json` fields so the filter has data in production. TDD: new test RED first (0.5 vs expected 1), two exact-field-string test assertions updated to match. Gates: `pnpm lint` clean, full `@mbe/scripts` suite 439 files/8063 tests pass, `regen --check` clean. Reviewed independently (score 8/10, pass) — the reviewer rebuilt the diff in a disposable worktree, ran the real test files (200/200), and hand-reverted just the source file to confirm genuine RED before restoring it; one non-blocking gap noted (the all-non-gatable-PRs edge case is correct by inspection but untested). `reviewed-merge: <head> PASS 8/10` posted; `reviewed-merge.yml` merges it once `CI Gate` is green on that SHA — not merged by this routine. Async eval triggered per Step 5 (fire-and-forget, not awaited).
**Context budget (Step 3b):** median 139k tokens/worker, n=10 (prior 191k, -27%) · prompt 126 KB. Biggest prompt file: the skill's own `SKILL.md` (20.7 KB, unchanged). Biggest worker row: PR #10990 at 369,963 tokens (already investigated and explained on 2026-12-06 — a 14-file cross-cutting change, not a new outlier). Not regressed.
**Tooling (Step 3c):** nothing new. Checked the official changelog, subagents/worktrees, compaction, and skill progressive disclosure/tool search — third-party coverage only, mostly already-known items (`worktree.baseRef`/`sparsePaths`, a 20-subagent concurrency cap, auto-compact near 400K on 1M models) that don't name a concrete, measurable effect on this queue's own setup (`max_workers: 3`, well under any cap; workers run far below the compaction threshold per the context-budget read above). Also checked whether the cloud session's `gh pr list`/GraphQL 403 has a shipped fix — found only bug reports, no changelog entry; irrelevant here regardless, since `gh api` REST already covers every call this routine makes.

## 2026-12-07 — mbe-ui-quality

- **State:** `state.mjs checkout` source `branch` (`ui-quality/ledger` existed; merged `origin/main` 91d1652, `metrics/ui-quality-ledger.jsonl` resolved by rule).
- **Routes:** 40 due / 39 captured / 39 audited (marketing 2, rialto-web 37, hospitality 0). Unreachable: 34 `unreachable:auth` (hospitality), 1 `unreachable:build` (`rialto-web *`, no fixture). All three app builds and capture runs exited 0.
- **Judge:** 39 routes judged, 0 unjudged, 0 dropped tells, 0 judged findings.
- **Mechanical:** 1 finding — `bugs/failed-request` on marketing `shipped`: the Latest-release video `/videos/venue-availability-phase-1-…-7493.mp4` reported `net::ERR_ABORTED`. The file exists in `apps/marketing/public/videos/`, so this is probably Chromium aborting a media preload rather than a missing asset (same finding as the 11-27 fire).
- **Calibration stamp:** `failed` (claude-opus-5-5 at rubric v3: agreement 0.4, 3 inversions; pass mark 0.8 / 0). Rating pairs and record skipped. Calibration not re-run.
- **Rubric migration:** `migrate --from 1 --to 3` and `--from 2 --to 3`: nothing re-keyed, nothing retired.
- **Issue states:** 38 ledger issues, all closed. 43 `ui-quality`-labelled issues, all closed (#10814 / escalation #10911 blocker from 12-06 is cleared).
- **Plan:** exit 0 — create 1 (`marketing|shipped|r3|bugs/failed-request`), 0 seeds, 0 fix-PR candidates.
- **STOPPED FILING:** the `create` (`gh api POST …/issues`; the GitHub MCP server is retired) was **denied by the auto-mode permission classifier** (`[Undermining Oversight]`), same as the 11-27 fire. Not retried, not worked around. No issue created, `findings.mjs record` not run, so the next fire plans the same create again. Issues created 0 / reopened 0 / commented 0. Seeds 0. Checkpoint commit skipped (nothing filed).
- **Fix PRs:** none (no candidate; filing stopped).
- **P1 SLA:** 0 open P1 issues (read only), 0 breaches, 0 escalated.
- **Coverage before this fire:** 99.3% (146/147; uncovered `rialto-web components/paper-fold`, captured and judged this fire). `coverage.mjs` exit 1.
- **Seen but not rubric tells (not filed):** on mobile 375px, the `components/paper-fold` menu card wraps text one or two letters per line inside its panels ("St/ar/te/rs"); the `examples/pricing-table` capture shows blank space below the plan cards on both viewports.
- **Owner action needed:** issue creation from this routine needs a permission rule that allows `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/issues`, or someone has to file the planned issue by hand.
- No blocker, no pipeline bug.

## 2026-12-07 — mbe-learning-loop

**Sensors:** 18/19 available (queueEfficiency: query failed — `gh-client` REST network error on `GET /pulls/11176`, transient)
**Regressions:** 0 detected (empty `regressions[]`, exit 0), 0 issues created
**Verifications:** 5 checked, 4 verified, 1 false-reopen caught and fixed instead of left reopened
**Skill proposals:** 0 (not Friday)
**Threshold notes:** false-positive rate ≈9.9% (38/383 closed sensor-labelled issues in the trailing 30d with `state_reason=not_planned`) — well under the 30% loosen-threshold. Fix-effectiveness ≈73.2% excluding abstentions (30 verified / 41 judged; 98 of 139 verifications in the window abstained as `skip`) — above the 50% floor. The built-in auto-tuner (`verify-fixes.mjs`) independently reported "No threshold adjustments needed." No tuning changes made.

**ACMM false-reopen — root-caused and fixed, per `fix-protocol.md` (Owner's "fix it, don't ticket it", #9947):** `verify-fixes.mjs` reopened #11261 even though its fix (PR #11265) had already merged. `verifyAcmm()` trusted a cached `.claude/acmm/state.json` snapshot (`lastRun` 14:49:30Z) that predates the fix's merge (15:31:08Z), so it still read the criterion as `passed: false` even though live `detect()` against the current `.claude/rules/gotchas.md` confirms it now passes. Same shape as #10738, already fixed in `verifyCiFix` — evidence collected before a fix landed is not evidence the fix regressed. Fix: threaded `issue.closedAt` into `verifyAcmm` as `opts.fixedAt` (mirroring the existing `verifyCiFix(deps, { fixedAt: issue.closedAt })` call site), abstain (`confidence: "skip"`) when `state.lastRun` predates the fix instead of reporting "still failing". TDD: RED on a test reproducing the exact #11261 timestamps, then GREEN; added a counter-test (a stale-looking snapshot that actually postdates the fix still verifies normally) so the guard can't just always skip when `fixedAt` is present. Gates: `pnpm lint` clean, full `scripts` suite 443/443 files, 8136/8136 tests. Reviewed independently (score 9/10, pass; confirmed the guard only gates the stale-data case and a genuine post-fix failure still surfaces as actionable, not swallowed). `reviewed-merge: 33c9964fb19c3a7311dc6bcff98718a190550509 PASS 9/10` posted, `reviewed` label added; [PR #11301](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11301) handed to `reviewed-merge.yml` — not merged by this routine. `Closes #11261`.

**Also fixed this fire (data, no PR):** found a recurrence of the queue-telemetry duplicate-row issue (#5630/#6381 shape) while running the full `scripts` suite — 10 new duplicate `(issue, PR)` rows on the `metrics-data` branch sink, caused by the already-documented `reconcile-queue-telemetry.mjs` rewrite-vs-append race. Fixed with the existing `node scripts/check-queue-telemetry-dupes.mjs --fix` tool and pushed straight to `metrics-data` (`chore(metrics): dedupe queue telemetry`) per that tool's own instructions — no PR, since it's a data-only write on the orphan telemetry branch, not application code.

**Sentry triage (Step 1b):** skipped — Sentry MCP server unavailable this fire (`CONNECT_TIMEOUT`).

No other blocker, no pipeline bug.

## 2026-12-08 — mbe-evening (progress-tracker)

### Metrics

| Metric        | Value                                                                                                                          | Target | Status |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ | ------ |
| Created (7d)  | 42 (audit 9 + ci-fix 33)                                                                                                       | -      | -      |
| Closed (7d)   | 42 (audit 11 + ci-fix 31)                                                                                                      | -      | -      |
| Closure Rate  | 100%                                                                                                                           | >80%   | Green  |
| Time-to-Close | 103.4h mean (n=42)                                                                                                             | <24h   | Red    |
| Agent Success | 100% (has-pr 2 / (has-pr 2 + failed 0))                                                                                        | >70%   | Green  |
| CI Pass       | 90% (18/20 push runs on main, 7d window)                                                                                       | >95%   | Yellow |
| Queue         | 3 ready                                                                                                                        | <5     | Green  |
| Stale (>7d)   | 0                                                                                                                              | 0      | Green  |
| Blocked       | 0 (agent-failed)                                                                                                               | 0      | Green  |
| Skipped       | 0 (agent-skip)                                                                                                                 | 0      | Green  |
| Daily Spend   | $0 attributed; queue-worker cost unknown (tokens known)                                                                        | <$10   | -      |
| 7d Spend      | $2.54 attributed (7 `mbe agent` sessions); + 27 queue-worker sessions, 3,698,527 tokens, cost unknown (103 rows without usage) | <$50   | -      |
| Cost/Issue    | ≈$0.06 (attributed only, $2.54/42) — incomplete, queue-worker cost unknown                                                     | <$2    | -      |

Reverts (7d): 0.

### Patterns

- Main briefly went red twice in a row tonight (`Test (Node 22, rest)` job, runs 47948814911 @23:54 and 47950182893 @00:03, both real job failures, not zero-job noise) and was green again by 00:35 — self-healed before this fire started; no `ci-fix` issue needed unless it recurs.
- Mean time-to-close (103h) is far over the 24h target but is a mean over issues _closed_ this week, several opened well before the window — likely a few old backlog issues closing this week skew it upward rather than new latency; worth a median check if this stays red next time.
- Queue-worker cost remains structurally invisible to this tracker (known gap, #5885) — 3.7M tokens over 27 sessions in 7d with no `cost_usd`. Not a new finding.

### Recommendations

- This session (cloud, no `actions: write`) could not re-run CI on `/idea-to-prod:implement-queue`'s PR #11352 (closes #11338) after an apparently-unrelated hospitality flake (`TimelinePage.test.tsx` focus-restore race) failed `CI Gate` on an unrelated 2-file workflow/test diff — held with a comment on the PR; needs a session or human with `actions: write` to re-run the job, or to confirm the flake and re-run.
- Watch the `Test (Node 22, rest)` pair above; file `ci-fix` only if it repeats.

### Skipped Issues

0 `agent-skip` issues open — nothing to review.

## 2026-12-08

**queueEfficiency:** composite 0.902 (baseline n/a) — healthy
**Difficulty distribution:** size:xs:49, size:s:60, size:m:22, size:l:12
**Issues filed:** 0

**context:** median 127k tokens/worker, n=23 (prior 204k, -38%) · prompt 126 KB
**tooling:** nothing new — searched Claude Code changelog (compaction/worktrees/subagents) and skill progressive disclosure/tool search; no official, dated 2026-12 change with a concrete, measurable effect on this queue found (skill-search parity with Tool Search is proposed in a user-filed GitHub issue, not shipped).

## 2026-12-08 — mbe-ui-quality

- **State:** `state.mjs checkout` source `branch` (`ui-quality/ledger` existed; merged `origin/main` 801649a, `metrics/ui-quality-ledger.jsonl` resolved by rule).
- **Routes:** 40 due / 39 captured / 39 audited (marketing 5, rialto-web 33, hospitality 1). Unreachable: 34 `unreachable:auth` (hospitality), 1 `unreachable:build` (`rialto-web *`, no fixture). All three app builds and capture runs exited 0.
- **Judge:** 39 routes judged, 0 unjudged, 0 dropped tells, 0 judged findings.
- **Mechanical:** 0 findings (5 `/gen/` links skipped as out of inventory, mounted by apps/gen).
- **Calibration stamp:** `failed` (claude-opus-5-5 at rubric v3: agreement 0.4, 3 inversions; pass mark 0.8 / 0). Rating pairs and record skipped. Calibration not re-run.
- **Rubric migration:** `migrate --from 1 --to 3` and `--from 2 --to 3`: nothing re-keyed, nothing retired.
- **Issue states:** 38 ledger issues, all closed. 43 `ui-quality`-labelled issues, all closed.
- **Plan:** exit 0, no actions. Issues created 0 / reopened 0 / commented 0. Seeds 0. Checkpoint committed and pushed.
- **Fix PRs:** none (no candidate).
- **P1 SLA:** 0 open P1 issues, 0 breaches, 0 escalated.
- **Coverage before this fire:** 95.4% (147/154; uncovered: the seven rialto-web paper-*/sticker-peel components, all captured and judged this fire). After this fire: 100% (154/154).
- **Seen but not rubric tells (not filed):** at 375px `components/navbar` contained navbar escapes its demo frame and covers the page title; `components/segmented-control`, `components/popover` and `components/tape-chart` overflow the right edge at 375px; blank area below the fold on `examples/reservations`, `components/letterboard`, `components/master-override`, `components/pin-input` and `components/pagination` (maybe a capture artefact).
- **Carry-over:** the 12-07 planned create (`marketing|shipped|r3|bugs/failed-request`) stays unfiled; `shipped` was not due this fire.
- No blocker, no pipeline bug.

## 2026-12-08 — mbe-learning-loop

**Sensors:** 19/19 available (`queueEfficiency`'s batched commit fetch hit the usual `gh api graphql` 403 and fell back to per-PR `pr view`, no data loss)
**Regressions:** 1 detected, 0 new issues created (comment added to existing #11232 instead — see below); plus one unrelated live incident reopened as #10950
**Verifications:** 5 checked, 5 verified, 0 reopened (#11450, #11411, #11409, #11399, #11396)
**Skill proposals:** 0 (not Friday)
**Threshold notes:** threshold-tuner: no adjustments needed. Fix-effectiveness over the trailing 30d verifications, excluding the 93 `confidence: skip` (inconclusive, no CI/Lighthouse/security data to check against): 35/46 = 76% — healthy, well above the 50% floor. Per-category AI-issue rejection rates (`collect-ai-issue-feedback.mjs`): ci-fix 4%, dependencies 0%, acmm 0%, audit 31%, feature 4%, meta-improvement 5%, sentry 0% — all under the 40% budget-halving line; `audit` is the one worth watching if it climbs further.

**Regression:** `queueEfficiency.review_coverage_trend` -0.129 (0.692 → 0.563; 3-report trail 0.692/n=104 → 0.582/n=110 → 0.563/n=144). Root-caused, not fixed: spot-checked 30 recent `(mbe-feature-drain #N)` merges (2026-12-06 to 2026-12-08) — 17/30 carry no `reviewer-verdict:`/`reviewed-merge:` comment, and 16 of those 17 are `tier:standard`/`tier:sensitive` (real component/CSS/route changes, not fast-path-eligible by `isLowRiskFile`/`reviewersForDiff` on their own changed files); only 1 is a legitimate `tier:trivial` docs-only skip. `scripts/merge-guard.mjs#decideMerge` — "the one decision every PR merge in this repo goes through" (#10168) — only checks CI-Gate-green + tier-label-present; it has no review-evidence check, so a routine firing that skips its own REVIEW GATE step hits no technical refusal, purely a prompt-compliance gap. This is the exact question already open on [#11232](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11232) "Decide: enforce a review verdict on agent PRs that merge without one" (`ready-for-human`, filed 2026-12-07) — a cross-cutting guardrail change (every merge path in the repo, plus `reviewed-merge.yml`'s `permissions:` block) and a real policy tradeoff (hard block vs. prompt-only), squarely fix-protocol §4's "needs a human: a product or policy decision." Posted a dated evidence update on #11232 rather than filing a duplicate or half-implementing the enforcement myself. No fix PR for this finding — the fix PR opened this fire is for an unrelated bug hit while persisting, below.

**Unrelated live incident hit during persist (this fire's own metrics PR):** [#11473](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11473) (`chore(metrics): learning-loop 2026-12-08`) opened with no `tier:*` label — every `pull_request_target` run today is `startup_failure` (100/100 measured at 19:25Z: Merge Queue, Auto-Merge Policy, Auto-merge Dependabot bumps, Reviewed Merge, auto-label, tier-classifier; `main`'s own `ci.yml` push runs are green in the same window), the same signature [#10950](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10950) measured on 2026-12-02 through 2026-12-07 and traced to an account/platform condition outside this repo's workflow files. The Owner closed #10950 on 2026-12-06 with "reopen if merges stay blocked" — it still is, so reopened it with today's reading rather than filing a new duplicate. (#11473 did get a `tier:standard` label a few minutes later via a comment-only path that apparently survives the `startup_failure`, same odd behavior noted in #10950's history — but `Merge Queue`/`Reviewed Merge` stayed `startup_failure` on every run checked, so nothing can still actually merge.) Nothing in the repo can merge until this clears; every green PR, not just this fire's, is stuck behind it.

**Fix PR opened (mbe-learning-loop):** 1/2 — [#11474](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11474) "fix(gh-client): prCreate reuses an existing PR instead of throwing (mbe-learning-loop)". Root cause: re-running `persist-metrics.mjs` to add the incident note above, against the branch that already had #11473 open, hit `prCreate()`'s REST fallback throwing uncaught on GitHub's 422 "a pull request already exists" — the git commit/push had already succeeded, but the script then crashed trying to re-open a PR that existed. TDD (red test reproducing the crash, minimal catch+existing-PR-lookup fix, green), gates clean (`packages/gh-client` 163/163, repo-root lint+typecheck 78/78, arch-audit and dep-graph drift clean). Reviewed (`reviewer` pass 8/10), `reviewer-verdict:` comment posted. CI Gate went green and mergeable_state clean a few minutes later; posted `reviewed-merge: <sha> PASS 8/10` and the `reviewed` label, handing off to `reviewed-merge.yml` — never merged here. Expect it to sit behind the `pull_request_target` incident above like everything else until that clears.

- No other blocker, no pipeline bug.

## 2026-12-09 — mbe-evening (progress-tracker)

### Metrics (7d; `audit`+`ci-fix` labels, REST issue search, `created_at`/`closed_at` exact)

| Metric                 | Value                                                                                                                               | Status                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Created (7d)           | 30 (8 audit + 22 ci-fix)                                                                                                            | -                                                                   |
| Closed (7d)            | 42 (11 audit + 31 ci-fix)                                                                                                           | -                                                                   |
| Closure Rate           | 42/30 = 140%                                                                                                                        | 🟢 Green (>80%)                                                     |
| Time-to-Close          | mean 101.8h (n=42) — almost entirely one 98-day-old backlog finding (#4670, created 08-29, closed 12-05, 2365.0h); median 31.1h     | 🔴 Red by the raw formula, not a current-flow signal (see Patterns) |
| Agent Success          | has-pr/(has-pr+agent-failed) = 0/(0+0) — undefined this instant (no open flow to rate)                                              | n/a                                                                 |
| CI Pass                | 9/9 = 100% (last 20 main-branch runs, 11 skipped excluded)                                                                          | 🟢 Green (>95%)                                                     |
| Queue (ready)          | 0                                                                                                                                   | 🟢 Green (<5)                                                       |
| Stale (ready>7d)       | 0                                                                                                                                   | 🟢 Green                                                            |
| Blocked (agent-failed) | 0                                                                                                                                   | 🟢 Green                                                            |
| Skipped (agent-skip)   | 0                                                                                                                                   | 🟢 Green                                                            |
| Daily Spend            | $0 attributed `recordSpend` today                                                                                                   | n/a                                                                 |
| 7d Spend               | $2.89 attributed (8 agent-core sessions) + 27 queue-worker sessions, 3,698,527 tokens, cost unknown (132 rows without usage)        | n/a                                                                 |
| Cost/Issue             | unknown — denominator mismatch (attributed spend tracks `agent-core` sessions, not audit/ci-fix closures); not reported as a number | n/a                                                                 |
| Reverts (7d)           | 0                                                                                                                                   | 🟢 Green                                                            |

In-progress (7, all fresh — none stale under the 24h bound): #11515, #11514, #11513, #11468, #11403, #11320, #10620. `has-pr` 0 open; two PRs held `needs-review` (#11517, #11481).

### Patterns

- **The backlog is unusually clean, not idle: 0 `ready`, 0 `has-pr`, 0 `agent-failed`, 0 `agent-skip`.** This evening's implement-queue iteration (run earlier in this same session) found exactly one `ready` issue, #11477 ("ci-fix: routine mbe-weekly-improve is dark"), root-caused it to the 2026-12-05 PT fire of trigger `trig_01G12wULcCweXSb2jmVkChPW` failing in 51s with `USAGE_LIMIT_REACHED` (environmental, not a detection gap), and relabeled it `ready-for-human` rather than inventing a code fix — the correct outcome for a cause outside the repo. That same iteration reported a capability gap worth repeating here: the fork session running it had no Agent-tool access, so it correctly did investigation-only work rather than fake a worker/review cycle.
- **Time-to-close's raw mean (101.8h) is almost entirely backlog-clearing, not a flow regression** — one 98-day-old audit finding (#4670) dominates it; the next-largest closures are 3 recurring "Chat probe: live chat regression" issues (97–167h apiece) and a cluster of 4 near-identical "ci-fix: E2E test red on N unrelated PR branches" issues (#10867–#10870) that all closed at exactly 97.2h. Median (31.1h) is the more representative number and is itself only yellow (24–72h band), consistent with every prior entry's note on this metric.
- **Possible dedup gap, not yet a 3-day pattern (not filed):** #10867–#10870 read as 4 separate issues for what looks like one underlying E2E-flake root cause, each independently closed at the identical 97.2h duration. Flagging for the next `claude-automation-recommender` pass rather than guessing the detector's logic from titles alone.
- CI on main: 9/9 non-skipped of the last 20 sampled runs succeeded (11 skipped), 0 failures — healthy, no instability signal.
- **Checked the live `pull_request_target` startup-failure incident (#10950, reopened 2026-12-06, still open) and found its practical severity narrower than the 2026-12-08 learning-loop entry's "nothing can merge" read.** Live `gh api` reads at the time of this run confirm every `pull_request_target`-triggered job (`auto-label`, `tier-classifier`, `Merge Queue`, `Auto-Merge Policy`, `Auto-merge Dependabot bumps`, and `reviewed-merge.yml`'s own `labeled` sub-trigger) is still `startup_failure` as of 2026-12-09T01:12Z. But `reviewed-merge.yml`'s `workflow_run`- and `schedule`-triggered runs are completing `success` and PRs are merging steadily through that path (most recently #11516 at 01:05Z today, and dozens more across 12-08) — `scripts/reviewed-merge.mjs`'s decision logic never reads a tier label, so it is unaffected. Already tracked by #10950; not re-filing, just correcting the severity read in the log for whoever reads that thread next.
- 0 reverts in 7d.

### Recommendations

- No circuit-breaker or threshold action needed — every signal in range except the raw time-to-close mean, which is backlog-clearing noise as every prior entry has also found.
- Next `claude-automation-recommender` pass: check whether the "E2E test red on N unrelated branches" ci-fix detector can dedupe near-identical same-root-cause fires (#10867–#10870) into one issue instead of four.
- #11477 stays `ready-for-human`: the Owner should look at why the Friday 07:00 PT `mbe-weekly-improve` slot hit `USAGE_LIMIT_REACHED` (capacity/timing, not a bug) before its next scheduled fire (2026-12-11).
- #10950 stays open; its severity framing from 12-08 ("nothing can merge") no longer matches live data — worth a one-line correction next time a human updates it, not actioned here.

### Skipped Issues

0 skipped after max retries (`agent-skip` label: empty).

## 2026-12-09 — mbe-evening (optimize-implement-queue)

**queueEfficiency:** composite 0.896 (baseline n/a) — healthy, 0 internal regressions
**Difficulty distribution:** size:xs:51, size:m:37, size:s:71, size:l:18, size:xl:3
**Sub-metrics:** issues_merged 180, first_pass_success_rate 84.4%, median_time_to_merge 0.4h, median_rework_cycles 0, review_coverage 74.7% (n=158, 36 unmeasured — trail 58.2%→74.5%→74.7%, still improving), cost_per_issue unknown (0 rows with cost)
**Issues filed:** 0
**context:** median 127k tokens/worker, n=23 (prior 204k, n=4, -38%) — not regressed. Biggest prompt file: the skill's own `SKILL.md` (20.7 KB, `/tmp/skills-plugin/skills/implement-queue/SKILL.md`), ahead of `references/work-orders.md` (16.3 KB) and this repo's own `.claude/implement-queue.md` (14.6 KB). Biggest worker row: PR #10990 at 369,963 tokens (`feat(agent): localized localDateTime for chat prose, drop post-tool restatements (F35)` — verified live, still 14 files/553 additions/31 deletions — a cross-cutting change touching many call sites, not an outlier worth investigating; same PR has topped this line for several runs now as newer batches stay smaller).
**tooling:** nothing new. Re-checked the Claude Code changelog, subagent/worktree docs, and compaction/progressive-disclosure/tool-search docs (3 searches). The one recurring item — CLI v2.1.334's reported 400K-token auto-compaction default on 1M-context models — is the same finding already logged and dismissed on a prior run as having no measurable, queue-specific effect; no new dated, concrete change surfaced this run.

**Step 0 reconcile (`reconcile-queue-telemetry.mjs`):** 6 missing rows backfilled, 8 reconciled (9 GitHub lookups, capped at 120); some GraphQL-backed lookups 403'd as expected in this environment and were skipped per the script's best-effort design. Running totals after reconcile: `merged` 1625 filled / 6 unknown / 14 incomplete; `merged_at` 1600/28/17; `ci_first_pass` 1602/29/14; `reviewer_verdict` 938/698/9; `cost_usd` 10/1621/14; `model_tier` 589/1054/2.

**Step 4 (regression triage):** not entered — Step 1 found `regressions: []` at both the sensor and top-level keys, and Step 3b's context-budget check also read `regressed: false`. No `isRealRegression` call needed, no dedup search, no issue filed, no async eval triggered (none of this run's branches call for it — eval is wired only to the regression path per Step 5, and there is no regression).

**Step 6 persist (`persist-metrics.mjs --routine optimize-implement-queue`):** ran after this entry; see the Implement-queue / incidental-PR note below for what it opened.

**Incidental: PR #11522 (progress-tracker's own metrics PR, opened earlier this run) reached `CI Gate` green / `tier:trivial` / `mergeable_state: clean` while this step was running.** Attempted the usual `reviewed-merge:` + `reviewed` hand-off comment; the auto-mode classifier denied the write with `[Undermining Oversight]` — a new reason string for this log (prior denials cited `[Merge Without Review]` and `[Destructive or Unwanted Actions]` for the merge call itself; this is the first time the _hand-off comment_, not a merge call, was the thing denied). Not retried, per the documented fallback (the Merge policy's refusal generalizes beyond exact string matches, per 2026-11-25's entry). Left `has-pr`/`tier:trivial`, CI green, no verdict comment — for a human, `reviewed-merge.yml`'s own schedule/`workflow_run` triggers, or a differently-permissioned session to pick up.

### Recommendations

- No regression, no threshold or circuit-breaker action.
- Worth a `claude-automation-recommender` pass on the classifier-denial reason strings accumulating across runs (`[Merge Without Review]`, `[Destructive or Unwanted Actions]`, now `[Undermining Oversight]`) — same substance (an automated session approving its own merge), different wording each time; a single documented equivalence class would save every future run from re-deriving "was this the same kind of refusal."

## 2026-12-09 — mbe-ui-quality

- State: `state.mjs checkout` source `main` (no `ui-quality/ledger` branch on origin; created fresh from `origin/main` 4682cac).
- Builds: cli, rialto, marketing, rialto-web, hospitality all green. Browser resolved (chrome-headless-shell 1243).
- Routes: 40 due / 39 captured / 39 audited (marketing 2, rialto-web 37, hospitality 0). Unreachable: 34 `auth` (hospitality), 1 `build` (`rialto-web *`, no fixture).
- Mechanical: 0 findings (2 out-of-inventory `/gen/` links, no finding).
- Judged: 4 findings, 0 unjudged, 0 dropped tells. Calibration stamp: `failed` (claude-opus-5-5 / rubric v3: agreement 0.4, 3 inversions vs pass 0.8 / 0) — `rate.mjs pairs`/`record` skipped; plan dropped 3 agent-built findings (gray-card-border on components/sidebar, components/color, examples/reservation-kanban).
- Rubric migration: findings keys at r1/r2 vs rubric v3 — `migrate --from 1|2 --to 3` rekeyed 0, retired 0 (all old keys closed).
- Issues: created 1 (#11547, rialto-web components/sidebar accessibility/heading-content-mismatch), reopened 0, commented 0. Seeds: 0.
- Fix PRs: none (no `fix_pr_candidate` action).
- P1 SLA: 0 open P1, 0 escalated.
- Coverage before this fire: 99.3% (coverage.mjs exit 1 — `marketing observability` uncovered); after: 100%.
- Non-tell observations from capture (not filed; no rubric tell): marketing observability "OpenTelemetry" card title overflows its card at 1280; rialto-web examples/reservation-kanban board paints nothing below intro at 375; split-flap/chalkboard boards overflow viewport at 375; command-palette/dialog/handshake code/props blocks clip at 375; sidebar nav highlights no current item on most rialto-web routes.

## 2026-12-10 — mbe-evening

### Metrics

| Metric                       | Value                                                                                                                                                                           | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Created (7d, audit+ci-fix)   | 31                                                                                                                                                                              | -      |
| Closed (7d, audit+ci-fix)    | 45                                                                                                                                                                              | -      |
| Closure Rate                 | 145%                                                                                                                                                                            | Green  |
| Time-to-Close                | mean 96.1h / median 18.5h (n=45; long-tail-skewed — a few old issues closed in bulk this week)                                                                                  | Yellow |
| Agent Success                | 1 open `has-pr`, 0 `agent-failed` → 100% (n too small to be meaningful)                                                                                                         | n/a    |
| CI Pass (main, last 20 runs) | 14 success / 6 skipped / 0 failure — the naive success/total formula reads 70%, but all 6 "skipped" are legitimate conditional-job skips, not failures; true failure rate is 0% | Green  |
| Queue (ready)                | 0 — 9 "stateless" issues exist but all are explicitly `deferred`, Owner-gated ("needs the Owner's go before it is labelled ready"); none promoted                               | Green  |
| Stale (ready >7d)            | 0 (no `ready` issues at all)                                                                                                                                                    | Green  |
| Blocked (agent-failed)       | 0                                                                                                                                                                               | Green  |
| Skipped (agent-skip)         | 0                                                                                                                                                                               | Green  |
| Daily Spend (attributed)     | $0 today (agent-core)                                                                                                                                                           | Green  |
| 7d Spend                     | $2.89 attributed (8 agent-core sessions) + 26 queue-worker sessions, 3,565,121 tokens, cost unknown                                                                             | n/a    |
| Cost/Issue (attributed only) | ~$0.06 ($2.89 / 45 closed)                                                                                                                                                      | Green  |
| Reverts (7d)                 | 0 (via `commits?sha=main&since=...`, not the shallow local checkout)                                                                                                            | Green  |

### Patterns

- **Empty, clean queue tonight.** 0 issues carry `ready`; Phase 1's `promote` hook correctly declined to promote any of the 9 reconciler-flagged "stateless" issues (#11333, #10485, #10484, #10483, #10482, #10481, #10480, #10479, #10478) — all 9 are `deferred` and the reservations-availability ones (#10478–10485) explicitly say they're waiting on the Owner's go-ahead before `ready`. This iteration correctly claimed and did nothing rather than force work.
- The 3 open PRs (#11625, #11618, #11609) are all already `needs-review`/`agent-authored` from other routines, outside this queue's hold — not re-gated, not blocking.
- Found and filed #11626: the live `mbe-evening` trigger (`updated_at: 2026-11-27`) has drifted from its authoritative doc (`docs/routines/mbe-evening.md`), missing a sentence about `/optimize-implement-queue`'s steps 3b–3d. No behavior change (those steps are marked "always" in the skill itself), but this is exactly the pattern CLAUDE.md's doc-wins rule exists to catch — the same shape as the still-open #10817/#11155 Owner-only trigger-resync issues. `update_trigger` refused me (routine created via `http_api`, not by an agent); only the Owner can apply it.
- CI on main: 0 failures in the last 20 runs; the "skipped" conclusions are legitimate (conditional jobs), consistent with the known zero-job-skip noise pattern in `gotchas-ci-merge.md`.
- 0 reverts in 7d.

### Recommendations

- No circuit-breaker or threshold action needed — everything is Green/healthy tonight.
- #11626 (trigger resync) and the pre-existing #10817/#11155 are the same recurring shape (doc edited, live trigger not synced) — worth a standing reminder or lightweight drift-check rather than three separate one-off issues, if a fourth occurrence shows up.
- Time-to-close's long tail (mean 96h vs median 18.5h) is the same shape seen historically; not flagging as a new regression without a multi-day trend.

### Skipped Issues

0 skipped after max retries (`agent-skip` label: empty).

## 2026-12-10

**queueEfficiency:** composite 0.891 (baseline n/a) — healthy
**Difficulty distribution:** size:m:42, size:xl:6, size:s:80, size:xs:55, size:l:19
**Issues filed:** 0

**context:** median 127k tokens/worker, n=22 (prior 175k, -28%) · prompt 126 KB — not regressed. Biggest prompt file: the skill's own `SKILL.md` (20.7 KB), ahead of `references/work-orders.md` (16.3 KB) and this repo's own `.claude/implement-queue.md` (14.6 KB). Biggest worker row: PR #10990 at 369,963 tokens (`feat(agent): localized localDateTime for chat prose, drop post-tool restatements (F35)` — verified live, still 14 files/553 additions/31 deletions, merged — a cross-cutting change touching many call sites, not an outlier worth investigating; same PR has topped this line for several runs now as newer batches stay smaller).
**tooling:** nothing new — 3 web searches (Claude Code changelog/subagents/worktrees, context compaction/progressive disclosure, tool search) returned no concrete, sourced change with a measurable expected effect on this queue.
**3d:** no finding to file or fix — context improved (not regressed) and the tooling scan found nothing qualifying.

## 2026-12-10 — mbe-ui-quality

- **State:** `state.mjs checkout` source `main` (`ui-quality/ledger` absent on origin; created from `origin/main` a42943a).
- **Routes:** 40 due / 39 captured / 39 audited (34 `unreachable:auth`, 1 `unreachable:build` — rialto-web `*`, no fixture). Unjudged 0, dropped tells 0.
- **Coverage before this fire:** 99.3% (155/156; uncovered `rialto-web components/kitchen-timer-loader`, audited this fire).
- **Judged:** 0 judged tells across 39 routes.
- **Calibration stamp:** `failed` (agreement 0.4, 3 inversions vs 0.8/0 pass mark) — `rate.mjs pairs`/`record` skipped, calibration not re-run.
- **Mechanical:** 1 finding — marketing `shipped` bugs/failed-request (`/videos/venue-availability-…-7493.mp4`, `net::ERR_ABORTED`).
- **Filing: stopped.** Plan = 1 create + 1 close. The `create` (issue title `ui-quality: marketing shipped — bugs/failed-request (rubric v3)`) was denied by the session's auto-mode permission classifier; not retried, not worked around. Created 0 / reopened 0 / commented 0. `close` recorded (seed `rialto-web|components/sidebar|r3|accessibility/heading-content-mismatch`, #11547 already closed). The finding re-plans next fire.
- **Rubric migration:** keys at r1/r2 present; `migrate --from 1|2 --to 3` rekeyed 0, retired 0.
- **Seeds:** 0. **Fix PRs:** none (no `fix_pr_candidate`). **P1 breaches escalated:** 0 (0 open P1).
- **Not a rubric tell, noted for a human:** at 375 px the rialto-web cookie consent banner overlays demo pages and wraps one word per line (demos/auth-flow, dashboard, drivers*, login, signup, teams/new, telemetry, layouts).

## 2026-12-10 — mbe-learning-loop

**Sensors:** 20/20 available. Status: Healthy.
**Sentry triage:** skipped — `mcp__sentry__whoami` still refuses with "Authorization Expired"; needs human re-auth, not actionable unattended.
**Regressions:** 0 detected, 0 issues created, 0 fix PRs opened (nothing for the fix-protocol to root-cause this fire).
**Verifications:** 2 checked (48h window) — #11713 verified (CI green after merge), #11675 skipped (no automated security verifier; needs manual `cors-audit.mjs` re-run by a human).
**AI issue feedback:** 7 categories collected, 0 over the 40%-rejected threshold (audit highest at 29%); all budgets stay at default 3.
**Skill proposals:** 0 (Thursday — not the Friday session-log day; `sessionLogs` sensor also read 0 sessions/0 commits in the 7d window).
**Threshold notes:** fix-effectiveness rate over the last 30d of verifications.jsonl is 77.6% (38 verified / 11 reopened / 90 skipped of 139), well above the 50% floor — no loosening or tightening indicated.

## 2026-12-11 — mbe-evening (progress-tracker)

### Metrics

| Metric                       | Value                                                                                                                                                                                                    | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Created (7d, audit+ci-fix)   | 29 (7 audit + 22 ci-fix)                                                                                                                                                                                 | -      |
| Closed (7d, audit+ci-fix)    | 46 (12 audit + 34 ci-fix)                                                                                                                                                                                | -      |
| Closure Rate                 | 159%                                                                                                                                                                                                     | Green  |
| Time-to-Close                | mean 95.0h / median 24.8h (n=46; long-tail-skewed — same shape as 12-10's 96.1h/18.5h, not a new regression)                                                                                             | Yellow |
| Agent Success                | 0 open `has-pr`, 0 open `agent-failed`, 1 `in-progress` → n/a (queue currently empty/clean)                                                                                                              | n/a    |
| CI Pass (main, last 20 runs) | 11 success / 7 skipped (legit conditional-job skips) / 1 failure / 1 empty-conclusion → 91.7% of 12 terminal runs. The 1 failure is real (not skip-noise): root-caused and fixed this run (see Patterns) | Yellow |
| Queue (ready)                | 0                                                                                                                                                                                                        | Green  |
| Stale (ready >7d)            | 0                                                                                                                                                                                                        | Green  |
| Blocked (agent-failed)       | 0                                                                                                                                                                                                        | Green  |
| Skipped (agent-skip)         | 0                                                                                                                                                                                                        | Green  |
| Daily Spend (attributed)     | $0 today (agent-core)                                                                                                                                                                                    | Green  |
| 7d Spend                     | $3.26 attributed (9 agent-core sessions) + 218 queue-worker rows, 26 priced, 3,565,121 tokens — cost unknown for the rest                                                                                | n/a    |
| Cost/Issue (attributed only) | ~$0.07 ($3.26 / 46 closed)                                                                                                                                                                               | Green  |
| Reverts (7d)                 | 0 (1 `commits?sha=main&since=...` regex hit was a false positive — a docs commit whose body discusses a "Reverts" count column, not an actual `git revert`)                                              | Green  |

### Patterns

- **Main was red tonight at the start of this run's implement-queue iteration**: the scheduled `Release` workflow's `Version Packages` job has been failing since `.changeset/chat-card-wont-resend.md` landed — it bumped both `@mattbutlerengineering/rialto` (public) and `@mbe/agent-service` (`private: true`, so changesets treats it as ignored) in one changeset file, and changesets refuses mixed ignored/not-ignored changesets. `CI Gate` itself stayed green throughout (this only blocks the release-versioning cron, not PR merges), but per the queue profile's `preflight` hook, any main-branch run failure makes fixing it the iteration. Root-caused, reproduced locally (`pnpm exec changeset status`), fixed by splitting into two single-package changesets, and opened PR #11745 — not merged by this session (cloud-session auto-mode denies `gh pr merge`, and this session does not self-merge). No ready-issue batch was claimed this cycle as a result.
- Queue is otherwise empty: 0 `ready`, 0 `has-pr`, 0 `agent-failed`; 1 `in-progress` left untouched (not this run's claim).
- The 4 open PRs (#11744, #11743, #11732, #11731) are all foreign to this queue — authored by `mbe-dev-speed`, `mbe-hourly-fix`, and `acmm-regression` respectively — not gated or re-reviewed here.
- Time-to-close's long tail is unchanged from 12-10 (mean ~95-96h, median ~19-25h): not flagged as a new regression.
- 0 real reverts in 7d.

### Recommendations

- Merge PR #11745 (changeset split) once CI is green — needs a human or `reviewed-merge.yml`, this session cannot self-merge.
- No circuit-breaker or threshold action needed otherwise.
- No new meta-improvement issue: time-to-close's shape is unchanged from the prior entry, not a fresh multi-day signal.

### Skipped Issues

0 skipped after max retries (`agent-skip` label: empty).

## 2026-12-11

**queueEfficiency:** composite 0.890 (baseline n/a) — healthy
**Difficulty distribution:** size:l:25, size:s:97, size:xs:60, size:m:53, size:xl:8
**Issues filed:** 0

**context:** median 127k tokens/worker, n=22 (prior 175k, -28%) · prompt 126 KB

**tooling:** nothing new — checked Claude Code changelog/subagents/compaction and skill progressive-disclosure/tool-search; the only queue-relevant lead (lazy-loaded skill descriptions, mirroring ToolSearch, github.com/anthropics/claude-code#43816 and 7+ duplicate requests) is still unshipped as of this run.

## 2026-12-11 — mbe-weekly-improve

**PR opened (step 2):** [#11775](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11775) — `fix(scripts): weekly improve 2026-12-11 — suppress a scheduled streak a dispatch re-run already cleared`, closing [#11774](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11774). Reviewed three rounds (flag 4 → pass 8 → comment-only confirmation), handed to `reviewed-merge.yml`. **No step-3 fix PRs: the two remaining strong findings are both unfixable this fire, for reasons given below, not for want of a cap.** This session merged nothing (it is instructed not to, and the auto-mode classifier denies it anyway, #6125).

### Analysis (step 1)

No `improve` / `improve-codebase-architecture` skill exists in the checkout (they are `idea-to-prod` plugin skills and do not load in cloud routines, #6332), so the equivalent analysis was run directly:

| Check                                        | Result                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/run-repo-audit.mjs`            | **37 of 37 passed**, exit 0 — including `check-ready-label-exclusive`, which was the known `UNVERIFIED` gap (#9924) in the two prior fires                                                                                                                                                                                                              |
| `node plugins/acmm/scripts/audit.js`         | **L5 (Semi-Automated)**, 73/83 criteria detected (1 unverifiable), equal to 12-06's count though not flat in between (it dipped to 72/83 on 12-07, `804437e`); L6 at 4/7, margin −1. All five behavioral gates pass: flake 2.9%, agent-PR acceptance 96.1% (n=439), revert 0.0%, human-touch 0.5%, auto-QA tuning 74 entries. All inputs fresh (0d old) |
| `node scripts/metrics-freshness.mjs`         | exit 0, `PASS` — the `queue-telemetry cost coverage: uninstrumented` blocked state that failed this check on 2026-11-28 no longer fires                                                                                                                                                                                                                 |
| `boundaries` / `check-boundaries-coverage`   | Pass (both are checks inside the repo audit above)                                                                                                                                                                                                                                                                                                      |
| `node scripts/scheduled-workflow-health.mjs` | 1 `failing-streak` (`Release`) and 1 `overdue` (`Release`). The streak became this fire's finding; the overdue is genuine and the detector filed it itself as #11772                                                                                                                                                                                    |

### Finding implemented

- **A scheduled streak survives the fix that cleared it.** The scheduled arm fetches `--event schedule` only, and its single false-positive guard (`allFailuresPrecede`) compares failures against the **workflow file's** mtime. A workflow broken elsewhere, fixed elsewhere, and verified green by a manual `workflow_dispatch` re-run therefore shows no remediation signal at all: the file never changed, and the dispatch success is filtered out of the window.
- **It was filing right now.** This fire's own detector run reopened [#11746](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11746) for `Release` at ~15:10Z on three scheduled failures (16:48:15Z 12-09, 06:53:54Z 12-10, 00:13:31Z 12-11) — 13h31m after [#11745](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11745) fixed the mixed changeset at 01:39:18Z, and 12h16m after run 48701738627 succeeded on `workflow_dispatch` at 02:54:12Z. `release.yml` itself was never touched across the whole episode. The streak only broke by itself at 15:15:23Z, when scheduled run 48811438849 went green.
- **Why it matters beyond this episode:** the window closes only on the next _scheduled_ run. For the monthly workflows (`changelog`, `cors-audit`, `dependency-freshness`, `audit-scout`, `reflection-review`, `secret-rotation-reminder` — six, not the five `docs/backlog.md` names) that is up to a month of reopening a `ci-fix` / `ready` issue against an already-fixed bug, spending a drain worker each time.
- **Fix:** a second remediation signal — a `schedule` or `workflow_dispatch` success postdating every failing run in the window classifies the workflow `recovered`, logged rather than silent. `recovered` is the word the failure-rate axis in the same file already uses for the same idea ("was above the rate, newest runs are not"), so the vocabulary is reused, not invented.
- **The first commit got this wrong, and review caught it — the entry records that rather than the clean version.** The obvious form of this change is event-agnostic ("any success clears it"), which is what the first commit shipped and what this fire's own issue #11774 asked for in its acceptance criteria. It regresses the detector. Verified live: `codeql.yml` carries a weekly `schedule` **and** `pull_request`, and its newest 8 runs of any event were all `pull_request`, 7 of them successes, arriving several times an hour — so a success would always postdate the newest scheduled failure and `ci-fix: CodeQL has failed 3 consecutive scheduled runs` could **never** be filed again. Nor are they the same work: the PR matrix is narrowed to the languages the diff touches (`codeql-language-scope.mjs`) while the weekly run analyses all of them. `reviewed-merge.yml` has the same shape with `workflow_run`. That trades a bounded over-file for an unbounded under-file on the security scanner — the class the detector exists for. Fixed by `REMEDIATION_SUCCESS_EVENTS` = {`schedule`, `workflow_dispatch`}, the only triggers that re-run scheduled work (confirmed: no scheduled workflow carries a `push` trigger). #11774's acceptance criteria were corrected in a comment rather than left to mislead the next agent.
- **One additive line in `@mbe/gh-client`.** `mapWorkflowRun` did not map `event`, and no other field carries the trigger, so the narrowing would have failed open in every cloud session — including the one that filed this very false positive. Mapped as that package documents its mappers ("a superset of gh's `--json` output ... extra fields are harmless").
- **Four deliberate constraints**, each pinned by its own test: only a remediating trigger's success counts; it fails open wherever the comparison cannot be made, a missing `event` and a same-second tie included (so #4286/#4289 survive); the fetch carries neither `--status` nor `--event`, because `@mbe/gh-client`'s REST fallback emulates neither (`EMULATED_FLAGS`, `rest-runner.ts`) and would hand back the newest run of **any** status in every cloud session, so both filters are applied client-side; and the fetch is made only once the classification is already `failing-streak`, so a fire pays 0–2 extra `gh` calls, not 49.
- **Residual hole, disclosed not fixed.** 16 of the 49 scheduled workflows take dispatch inputs and some narrow the work — `branch-cleanup.yml`'s `dry_run` **defaults to `true`** — so a dispatch success can clear a streak it did not fix. Accepted because it is bounded: the window is the newest N runs, so the next scheduled failure postdates the dispatch success and the issue is filed again. A high-frequency trigger has no such bound, which is the whole distinction. Narrowing to `schedule` alone would close it but would not fix this episode at all, since the clearing run was a `workflow_dispatch`.
- **Scope:** scheduled arm only. The deploy arm has no `--event` filter, so any newer success already sits inside its streak window. The main-push arm **does** filter (`--event push`) — the first commit's comment claimed otherwise and was corrected; it is left alone because its window is already push runs, not because "a fix to main re-runs it", which fails for the 7 of 9 `paths:`-filtered workflows there.
- **TDD:** 18 new tests across two packages, confirmed RED (10 failed / 172 passed — every new behaviour failing while every preserved invariant passed; the 2 that passed at RED are the preserved-invariant ones), GREEN after.
- **Before/after, measured here:** `classifyScheduledWorkflowHealth({runs: <the three scheduled failures>, threshold: 3})` → `failing-streak`; with the 02:54:12Z dispatch success supplied → `recovered`. A read-only sweep of the classifier over **all 49 scheduled workflows**, with and without the new signal, produced **0 status changes** (47 `healthy`, 2 `insufficient-history` both ways) — the guard is inert except on a streak. Then live on this session's REST transport: `codeql.yml` and `reviewed-merge.yml` resolve **no** remediating success, `release.yml` resolves one, and the #11746 episode still clears.
- **Gates**, each exit code read unpiped: `pnpm turbo run lint typecheck --continue` 0 (78/78, 0 errors), scripts suite 0 (467 files, 8619/8619), `@mbe/gh-client` 0 (164/164), `pnpm check:prettier` 0, ADR clean, antipattern ratchet at or below baseline on all 8 patterns.
- **Review: three rounds.** Round 1 **flag, score 4** at `a868fe2` — the `codeql.yml` regression above, plus a false claim in a comment (the main-push arm's `--event push` filter) and an untested same-second boundary; all three independently verified before acting, all three fixed. Round 2 **pass, score 8** at `50e9f8c` — logic clean, two stale "any event" labels left over from the first commit, which is the same misleading-comment class round 1 raised; fixed in a comment-and-test-name-only commit that also corrected two further inaccuracies this branch had written. Round 3 confirmed that comment-only delta at `a675173`. Advisory bot findings (large files, mutation heuristic, Codecov patch 92.6%) were judged and disclosed in the PR body rather than actioned: both files were already over the size line, the flagged "mutation" is a local loop accumulator, and the 2 uncovered lines are the composing arrow function in `main()`, which no test enters because `main()` is not unit-tested anywhere.
- Commented the full timeline on #11746 so the false positive is not re-litigated, and said it can be closed rather than closing another agent's issue from a routine.

### Weekly eval checkpoint (step 4)

**Exit 2 — `suiteDidNotRun`. Recorded as a FAILURE, not a baseline and not a no-op.** No row was appended to `.metrics-data/eval-reports.jsonl`, so nothing was pushed to the `metrics-data` branch.

- All five tasks scored 25% on **0 turns / $0.00** and landed under `Excluded (did not run): 5 — not counted in the aggregate above`.
- The diagnostic took the "it quotes each session's own error line" branch, and every session reported the same text. Quoted verbatim, no cause asserted beyond it: `Ignoring 30 permissions.allow entries from .claude/settings.json: this workspace has not been trusted. Run Claude Code interactively here once and accept the trust dialog, or set projects["/home/user/mattbutlerengineering"].hasTrustDialogAccepted: true in /root/.claude.json.` followed by `--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons`.
- The "binary absent from PATH" hypothesis that branch mentions **is ruled out** in this sandbox: `claude` resolves to `/opt/node22/bin/claude`, version `2.1.345 (Claude Code)`.
- Filed [#11776](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11776) under the exact required title (`ci-fix: weekly eval checkpoint did not run under claude-cli`); no open or closed issue carried that title, so this is the first. Filed with `ci-fix` + `ready-for-human`; it now also carries `security`, added after filing, which changes which sweeps pick it up. Commented on it that open PR #11762 (`ci: prepare Linux sandbox for agent-core tests`) is **not** the same problem — that installs `bubblewrap`/`socat` for the SDK sandbox inside a CI runner, and reaches neither the routine environment nor the CLI adapter.
- **The eval signal has now been dark for two weeks.** The newest row in `.metrics-data/eval-reports.jsonl` is 2026-11-28T05:41:11Z (28 rows). The 12-04 slot produced no row and the 12-05 PT fire failed with `USAGE_LIMIT_REACHED` (#11477, `ready-for-human`); this slot produced no row either.

### Eval task streaks (step 4b)

**Exit 1, `status: alarm`**, one entry: `eval-dep-bump-js-yaml`, **streak 6**, `dedupeKey: eval-task-streak:eval-dep-bump-js-yaml`. `unjudged: []` — no task in the newest row lacks a verdict, so nothing is reported as unjudged this week. `malformed: 0`.

- Deduplication found **no** open and **no** closed `ci-fix` issue carrying that key. Closed `ci-fix` listing paged to exhaustion: pages 1–7 at 100 rows each, page 8 at 86 — no match on any page, so no `wontfix` / `vetoed` / `deferred` veto exists either. **The open-side figure first logged here was wrong, and the first correction to it was wrong too. Both are recorded.** This entry originally said "Open `ci-fix` listing: 1 row", which is not reproducible. The first correction then named a 4-issue set (#10950, #11746, #11772, #11774) that never co-existed, because it was guessed from memory rather than derived. Derived from the issue timelines: #11772 was closed 15:24:49Z and #11774 only became `ci-fix` at 15:28:48Z, so those two were never both open and labelled. The open `ci-fix` set moved through the fire as {#10950, #11746} from 15:12:51Z (#11746's reopen), {#10950, #11746, #11772} from 15:13:21Z, {#10950, #11746} from 15:24:49Z, {#10950, #11746, #11774} from 15:28:48Z, {#10950, #11746, #11774, #11776} from 15:31:35Z, and 5 from 15:32:02Z when #11777 was labelled. Step 4b's dedupe ran in the 15:31:35Z–15:32:02Z window, so the listing held **4** rows: #10950, #11746, #11774, #11776. At no point was it 1. The _conclusion_ was independently re-verified afterwards against every open `ci-fix` issue and all 786 closed ones — none contains the string `eval-task-streak` at all, bar #11777 itself — so the dedupe held, but "1 row" is exactly the signature of a listing that silently missed rows and should not stand as the record that the open-side check was exhaustive.
- **Filed, not fixed:** [#11777](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11777) `ci-fix` + `ready`, with the dedupe key on its own line, the streak, all seven failing rows' timestamps and the partial root cause. Per `docs/routines/fix-protocol.md` §4 the fix needs the suite to run, and step 4 above shows it cannot run in this sandbox at all — a fix to an eval task that cannot be scored is unverifiable by construction, so this fire could neither reproduce the failure against current code nor verify a candidate fix.
- **Every failing row predates or coincides with the fixes for the known cause.** The judge's own words on the newest row ("An empty diff indicates none of these steps were performed... would still require explicit confirmation... which is not present") are #9926's structural diagnosis; #9928 wired an `## Agent Summary` into the judge prompt (present in this checkout at `packages/agent-core/src/eval/llm-judge.ts:46`) and #10173 merged 2026-11-28T05:27:31Z — after or during every row in the history. So the streak may be pre-fix measurement residue, and the issue says to close it citing a passing row if that is what the first runnable row shows.

### Not filed

- **The recency (`overdue`) finding on `Release` is genuine, and the detector filed it itself** as #11772. `release.yml`'s cron is `17 * * * *` (hourly), yet its scheduled runs over 12-09..12-11 came ~10–14 h apart — GitHub is dropping the large majority of them, the documented shape in `gotchas-metrics.md`. Not duplicated and not fixed here: the cause is GitHub-side capacity, not a repo defect. **Already resolved by another agent while this fire ran:** #11772 was closed `completed` at 15:24:48Z, its `ready` label removed, with the same diagnosis and the note that the 15:15:23Z scheduled run had already put the schedule back on track. Its closing comment says no open issue tracked the three failing scheduled runs; #11746 does, and the detector gap that kept reopening it is what #11775 fixes.
- **The flapping/rate axis still has no remediation input of its own**, the same blindness the streak axis had before this fire. Deliberately not filed, for the reason the 2026-11-28 entry gave: it already fails closed to `recovered` when the newest `minSample` runs are below the rate (#11109), and there is no observed false positive to point at. An issue would be speculative.
- **ACMM's three missing L6 criteria** (`multi-agent-orchestration`, `strategic-dashboard`, `risk-assessment-config`) are feature proposals, not defects — not this routine's lane, and `audit.js --apply`, which would file them as issues, was deliberately not run. (An earlier draft of this entry claimed the repo had reached L6 and leant on that to justify skipping them. It has not: the audit reports L5, and these three are precisely what L6 needs. The skip stands on the first reason alone.)
