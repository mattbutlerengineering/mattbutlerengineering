# Claude Code reference

Reference tables and mechanics moved out of the root [CLAUDE.md](../CLAUDE.md) so they don't load into every session. Read this when you need a skill, subagent, `mbe` command, label, or learning-loop detail.

The Skills, Subagents and `mbe` CLI tables below are guarded against drift from the repo tree by `scripts/check-claude-md-table-drift.mjs` (in `repo-audit`) — keep their headings exact.

### Skill Directory

Claude Code loads project skills from **`.claude/skills/`** (alongside `~/.claude/skills/` and plugins). It holds both project-automation and general-engineering advisor skills. All skills are invocable via `/skill-name` and discoverable via the system's skill registry.

### Plugin-provided skills

Generic lifecycle skills (idea, prd, architect, implement, review, ship, automate, and the rest) come from the `idea-to-prod` plugin, enabled in `.claude/settings.json` and invoked as `/idea-to-prod:<name>`. Repo-local skills are kept only when repo-specific (#6332). `scripts/check-skill-references.mjs` resolves these qualified references against its declared plugin skill list.

### Skills

**Project Automation** (`.claude/skills/`)

| Skill                            | Purpose                                                                                                                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ideate`                        | Autonomous feature ideation: advance the batch cycle (vetoes → decompose → completion sweep), then propose 4-5 charter-grounded features when the batch is done                                                                                                     |
| `/site-audit`                    | Crawl live site with Playwright + Lighthouse, create issues                                                                                                                                                                                                         |
| `/ci-monitor`                    | Check CI health, auto-fix simple failures, escalate complex ones                                                                                                                                                                                                    |
| `/progress-tracker`              | Metrics, self-tuning circuit breaker, trend analysis                                                                                                                                                                                                                |
| `/learning-loop`                 | Sensor-driven improvement: collect metrics → detect regressions → create issues → verify fixes → self-tune                                                                                                                                                          |
| `/langfuse-triage`               | File issues for bad chat turns (tool-error, thumbs-down) from Langfuse, deduped by trace id                                                                                                                                                                         |
| `/sentry-triage`                 | Query Sentry for production errors, filter by severity/frequency, deduplicate, create GitHub issues for implement-queue                                                                                                                                             |
| `/acmm-audit`                    | Score repo against canonical AI Codebase Maturity Model (6 levels, 100+ criteria from ACMM/Fullsend/AEF/Reflect), file next-level-gap issues, update README badge — now ships as the `plugins/acmm` plugin (extracted in #818), not a `.claude/skills/` entry       |
| `/chaos-agent`                   | Seed non-breaking but detectable bugs (lint violations, dead links) to verify autonomous audit/lint loops catch and file issues; runs weekly                                                                                                                        |
| `/claude-md-improver`            | Audit CLAUDE.md / AGENTS.md / `.claude/rules/*` for dangling paths, skill-table drift, mandates that don't resolve, and undocumented surfaces; runs monthly                                                                                                         |
| `/claude-automation-recommender` | Audit `.claude/hooks`, `.claude/agents`, `.claude/skills`, `.github/workflows` for guards that never fire, fire wrongly, or are missing; runs monthly                                                                                                               |
| `/decompose`                     | Break a feature into ordered, agent-sized GitHub issues implement-queue can work through sequentially                                                                                                                                                               |
| `/dep-bump`                      | Batch-apply pnpm.overrides for CVE fixes across multiple Dependabot alerts in a single PR                                                                                                                                                                           |
| `/local-ci-precheck`             | Run lint + typecheck + architecture-audit + drift checks locally and in parallel before opening or pushing a PR                                                                                                                                                     |
| `/md-audit`                      | Weekly semantic pass over human-facing markdown (README, CONTRIBUTING, docs/\*\*) — finds prose claims the repo no longer satisfies; the mechanical half is `pnpm check:markdown` (`scripts/audit-markdown.mjs`), both driven by `.github/workflows/docs-audit.yml` |
| `/optimize-implement-queue`      | Daily loop: measure implement-queue efficiency via the queueEfficiency sensor, log trend, file de-duplicated issues on regression                                                                                                                                   |
| `/prune-tests`                   | Review one test file for low-value, redundant, over-mocked, or out-of-sync tests; read-only findings with a conservative must-keep group                                                                                                                            |
| `/revert-rca-loop`               | Manually run the revert RCA (`node scripts/revert-rca.mjs --pr <N>`) for a reverted PR                                                                                                                                                                              |
| `/ship-pr`                       | Run the full merge boundary on one open PR — build-freshness, CI-gate classification, diff-matched specialist review plus the universal reviewer, then merge                                                                                                        |

**User-level skills** (not in this repo): `/caveman`, `/diagnose`, `/grill-with-docs`, `/improve`, `/improve-codebase-architecture`, `/tdd`, `/to-issues`, `/triage`, and `/write-a-skill` were retired from `.claude/skills/` by PR #3323 and are not installed anywhere as of 2026-10-16 — don't expect them to resolve. The Communication section's caveman _mode_ is a standing instruction to follow directly, not a call to the retired `/caveman` skill.

**Plugin-provided replacements** (`idea-to-prod@skills`, enabled in `.claude/settings.json`; local sessions only — cloud routines and GitHub Actions do not load the plugin, #6332): `/implement-queue` moved to the plugin as `/idea-to-prod:implement-queue` (skills#720, ADR-0087); everything repo-specific — label transitions, the `CI Gate` classifier, specialist reviewers, merge-train lock, reaper, telemetry, and `merge: auto` — is in its queue profile [`.claude/implement-queue.md`](../.claude/implement-queue.md). Cloud routines and `scheduled-issue-completion.yml` clone the public skills repo and follow `skills/implement-queue/SKILL.md` by path. `/prisma-migrations` was retired in favour of `/idea-to-prod:prisma-migrations` (skills#691 rewrote it with a "Must never" list and copyable CI/CD assets; the repo-local copy was the pre-plugin original, skills#934). `/gotcha-harvest` was retired in favour of `/idea-to-prod:knowledge-base`'s transcript harvest (`kb.py harvest <repo root> --days N`, proposes bullets for `.claude/rules/gotchas.md`). Pass the **main checkout's** root path, not a worktree's — from a worktree path the transcript lookup finds nothing (measured).

### Subagents

`.claude/agents/` holds 11 specialist subagents (10 reviewers + 1 worker), dispatched via the `Agent` tool with `subagent_type: <name>` — `<name>` is each file's frontmatter `name:` field (not its filename; they happen to match here, but the registry keys on `name:`). Reviewers are typically spawned with a diff or list of changed files (e.g. `git diff --name-only origin/main...HEAD`); "when to invoke" below is derived verbatim from each agent's own frontmatter `description:`.

| Subagent                                  | Catches                                                                                                                                                                                                                                                                                                                     | When to invoke                                                                                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adr-compliance-reviewer`                 | Semantic ADR violations beyond `check-adr`'s regex `prohibited_patterns` (e.g. `fetch` used directly where an ADR mandates `@mbe/api-client`)                                                                                                                                                                               | A commit or PR touches code that might violate an active ADR (`docs/adr/*.md`, `status: active`)                                                          |
| `dependency-update-reviewer`              | Unsafe dependency version bumps, `pnpm.overrides` changes — see [gotchas.md § Dependencies](../.claude/rules/gotchas.md#dependencies)                                                                                                                                                                                       | Dependabot PRs arrive, `pnpm.overrides` change, or manual dependency upgrades are proposed                                                                |
| `e2e-selector-drift-reviewer`             | Strict-mode Playwright selector collisions, volatile-text locators, stateful-mock gaps — the class that took Hospitality E2E from 31→7 failing specs across #2709/#2711/#2713/#2718                                                                                                                                         | Playwright E2E spec files under `apps/*/e2e/**` (e.g. `apps/hospitality/e2e/*.spec.ts`) are added or modified                                             |
| `generated-artifact-determinism-reviewer` | `generated-schemas.ts`/dep-graph drift and cross-platform non-determinism that only surfaces in CI's `Integrity` job — this class wedged the #2195→#2217 merge train; see [gotchas.md § Build / pnpm / turbo](../.claude/rules/gotchas.md#build--pnpm--turbo)                                                               | A PR touches `**/generated-schemas.ts`, `infrastructure/worker/dep-graph.json` or `docs/architecture/dependency-graph.md`                                 |
| `hospitality-specialist-reviewer`         | Hospitality user-journey regressions or missing regression tests, depending on the assigned prompt                                                                                                                                                                                                                          | Dispatch each prompt once for a full review touching `apps/hospitality/`                                                                                  |
| `implement-queue-worker`                  | (worker, not reviewer) implements a single GitHub issue in an isolated worktree via TDD — installs deps, writes a failing test first, implements, runs lint/typecheck/test gates, commits, pushes, and opens a PR targeting `main`; see [gotchas.md § Build / pnpm / turbo](../.claude/rules/gotchas.md#build--pnpm--turbo) | Designed to be spawned by `/idea-to-prod:implement-queue` with `isolation: "worktree"` — not invoked directly for review                                  |
| `migration-reviewer`                      | Destructive operations, scope creep, and — critically — semantic mismatches between a Prisma migration and the code change it accompanies (e.g. a drop-column migration paired with code that still reads that column)                                                                                                      | A Prisma migration SQL file or a Prisma schema is added or modified                                                                                       |
| `patch-only-security-reviewer`            | Issue-blind server-side JS/TS vulnerabilities (command injection, ReDoS, prototype pollution, SQLi, SSRF, auth/RLS bypass) with zero narrative anchoring (#12932, AgentTrickster)                                                                                                                                           | A PR touches non-test runtime code under `services/*/src/**` or `infrastructure/worker/**`; dispatched with `PatchOnlySecurityReviewInput` only           |
| `reviewer`                                | Hallucinations, regressions, gate bypasses, and acceptance-criteria gaps in a worker agent's diff, scored 0–10 pass/flag — see [gotchas.md § CI](../.claude/rules/gotchas.md#ci) (auto-merge bullet)                                                                                                                        | At the implement-queue worker→train boundary, after PR CI is green and before `gh pr merge --auto`                                                        |
| `rialto-prop-drift-detector`              | Test-vs-component prop signature mismatches in `packages/rialto` — the class of bug behind commit `e08792a` (accessibility tests calling `<AppBar title="...">` long after the component switched to `<AppBar logo={...}>`)                                                                                                 | `packages/rialto/src/components/**` changes, or tests in `packages/rialto/src/test/**` or `packages/rialto/src/**/*.test.tsx` reference rialto components |
| `stripe-flow-reviewer`                    | Missing webhook signature verification, dropped idempotency keys, float/integer money-handling bugs, and broken refund/deposit/charge state-machine transitions                                                                                                                                                             | A PR touches payment, webhook, deposit, charge, or refund files — or any file whose name contains "stripe"                                                |

## mbe CLI Commands

All top-level commands registered in `tools/cli/src/command-loaders.ts`:

| Command       | Subcommands                                                                                                | Purpose                                                                                                                                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`       | `run`, `start`, `list`, `status`, `logs`, `cancel`, `delete`, `cost`, `orchestrate`, `eval`, `frontmatter` | Run autonomous coding agents (local via `@mbe/agent-core` or API-backed via agent service)                                                                                                                                                                                 |
| `check-model` | —                                                                                                          | Resolve model selection for a directive (dry-run) or a GitHub issue (`--issue <number>`)                                                                                                                                                                                   |
| `check-adr`   | —                                                                                                          | Validate codebase against active Architecture Decision Records (ADRs)                                                                                                                                                                                                      |
| `check-deps`  | —                                                                                                          | Audit dependency version consistency across the monorepo                                                                                                                                                                                                                   |
| `issue`       | `transition`                                                                                               | GitHub issue coordination commands — **note:** `issue transition` cannot run in Claude Code Remote sessions (GraphQL-backed `gh` subcommands answer HTTP 403 there); see [gotchas.md § Claude Code Remote](../.claude/rules/gotchas.md#claude-code-remote--cloud-sessions) |
| `lanes`       | `start`, `status`, `resume`, `stop`                                                                        | Launch, monitor, resume, and stop the 6 parallel Herdr autonomous improvement lanes                                                                                                                                                                                        |
| `login`       | —                                                                                                          | Authenticate with the API                                                                                                                                                                                                                                                  |
| `logout`      | —                                                                                                          | Clear stored credentials                                                                                                                                                                                                                                                   |
| `loop`        | —                                                                                                          | Run an agent directive in an autonomous loop (Ralph Wiggum pattern)                                                                                                                                                                                                        |
| `sync-rules`  | —                                                                                                          | Synchronize agent rules from AGENTS.md to tool-specific files                                                                                                                                                                                                              |
| `users`       | `list`, `get`                                                                                              | User management commands                                                                                                                                                                                                                                                   |
| `whoami`      | —                                                                                                          | Show current user info                                                                                                                                                                                                                                                     |

### GitHub Labels (coordination state machine)

Two families, and they do different jobs. The **issue-state** labels below drive which issues an agent picks up; the **PR merge-gate** labels in the next table decide whether a PR is allowed to merge. A session driving the merge train needs both. This section covers labels that automation branches on, not all ~100 repo labels; a label missing here is a deliberate omission only if no script, workflow or skill reads it.

#### Issue state

| Label              | Meaning                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`            | Available for agent pickup                                                                                                                                                                                                                        |
| `in-progress`      | Agent is working on it                                                                                                                                                                                                                            |
| `has-pr`           | PR created, awaiting merge/review                                                                                                                                                                                                                 |
| `agent-failed`     | Agent could not complete — needs manual review or retry                                                                                                                                                                                           |
| `agent-skip`       | Exhausted max retries — needs manual review or different approach                                                                                                                                                                                 |
| `audit`            | Found by site-audit                                                                                                                                                                                                                               |
| `ci-fix`           | CI failure needing fix                                                                                                                                                                                                                            |
| `feature`          | New feature (created by `/decompose`)                                                                                                                                                                                                             |
| `tracking`         | Parent issue tracking multi-part feature                                                                                                                                                                                                          |
| `meta-improvement` | Process improvement suggestion                                                                                                                                                                                                                    |
| `acmm`             | AI Codebase Maturity Model finding (created by `/acmm-audit --apply`)                                                                                                                                                                             |
| `sentry`           | Production error triaged from Sentry                                                                                                                                                                                                              |
| `claude-md-sync`   | Weekly CLAUDE.md drift report, filed by `claude-md-sync.yml` alongside `acmm` and `ready`                                                                                                                                                         |
| `ready-for-human`  | Human-only action required (e.g. a repo setting or secret only the Owner can change). Use it **instead of** `ready`, never alongside it — see [gotchas.md § CI](../.claude/rules/gotchas.md#ci)                                                   |
| `ui-quality`       | **Reserved** for findings filed by `mbe-ui-quality` (title `ui-quality: <app> <route> — <tell> (rubric vN)`). Never apply it to work issues, e.g. a decompose batch: an open one stalls the routine's filing (#10661)                             |
| `vetoed`           | Owner vetoed a `feature-proposal` inside the veto window; blocks decomposition                                                                                                                                                                    |
| `deferred`         | Finding acknowledged and intentionally not worked now; routines skip it when deduplicating                                                                                                                                                        |
| `wontfix`          | Finding will not be fixed; routines skip it when deduplicating                                                                                                                                                                                    |
| `reviewed`         | Set by a routine after a `reviewer` pass of 7 or higher, with the `reviewed-merge: <40-char head SHA> PASS <score>/10` comment; `reviewed-merge.yml` merges the PR on a green `CI Gate` for that SHA. Never set on a PR touching a guardrail path |
| `stealable`        | Applied after an issue fails twice (`agent-failed` twice); excluded from `auto-retry-stale.mjs`, surfaced by `stale-human-blocked.mjs` and `mbe-weekly-retro` Pass 2                                                                              |
| `drain-claimed`    | Applied to an open PR by `mbe-feature-drain` while actively working it (>2h = stale) to prevent concurrent fires from colliding                                                                                                                   |
| `feature-proposal` | Ideation proposal filed by `/ideate` (`mbe-morning`); waits out its ~66–72h veto window before decomposition into `feature`+`ready` children (never carries `ready`)                                                                              |
| `ideation-batch`   | Tracking issue (paired with `tracking`) holding one `/ideate` batch checklist; excluded from `stale-human-blocked.mjs`, `reconcile-issue-states.mjs`, and `tick-tracking-checkbox.mjs` auto-close                                                 |
| `langfuse`         | Bad chat turn (tool error or thumbs-down) triaged from Langfuse by `/langfuse-triage` (`scripts/langfuse-release-gate.mjs`), deduped by trace ID across open and closed issues                                                                    |

#### PR merge gates

These are the labels that actually decide whether a PR merges. `tier:*` is applied by `.github/workflows/tier-classifier.yml`: the **base** tier comes from changed file paths, but title/body prose can **escalate** it — a bare-word match on `secret(s)`, `credential(s)`, `rotate`, `leak`/`leaked`/`leaking`/`leaks`, or `incident(s)` bumps the tier by one when it is an incident signal (the keyword in the title, or in a body sentence that also carries a cue such as leaked/exposed/compromised/breached/revoked or "rotate the…"; a merely descriptive body mention does not escalate), or hard-sets T4 if a changed file already matched a T3/T4 sensitive-path rule. A diff over 1000 added lines also bumps one tier, counting review-surface lines only (generated files such as the lockfile, `registry.json`, `dep-graph.json`, and `docs/features/**`/`docs/fixes/**` run artifacts are excluded). Both decisions are the pure `scripts/tier-escalation.mjs`. Boilerplate checklist lines (`- [ ]`/`- [x]`) are stripped before this scan, so filling in `PULL_REQUEST_TEMPLATE.md`'s "No hardcoded secrets or credentials" item does not by itself escalate a PR. The tier policy itself lives in [docs/change-tiers.md](../docs/change-tiers.md), and the eligibility decision is the pure, unit-tested `scripts/merge-queue-eligibility.mjs`.

| Label            | Meaning                                                                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto-merge`     | Opts a PR into `auto-merge.yml` / the automation merge train. Applied by the automation PR producers (drift-fix, pr-metrics, production-feedback, acmm-regression); `auto-qa-tune` deliberately does not |
| `needs-review`   | Blocks auto-merge — a human must look at this PR                                                                                                                                                         |
| `tier:trivial`   | T1. Auto-mergeable when CI is green                                                                                                                                                                      |
| `tier:standard`  | T2. **Blocks auto-merge** — reviewer agent + 1 human review                                                                                                                                              |
| `tier:sensitive` | T3. **Blocks auto-merge** — reviewer + a specialist subagent + 1 human review                                                                                                                            |
| `tier:critical`  | T4. **Blocks auto-merge** — all of T3, plus Matt personally, plus an ADR or `meta-improvement` issue documenting why                                                                                     |

#### PR provenance

`agent-authored` is neither an issue state nor a merge gate. `ai-attribution.yml` applies it automatically (never by hand) to mark a PR as agent-authored for audit-trail and metrics purposes (ACMM level computation, `pr-metrics`, `pr-outcomes`). It **does not relax any review requirement**: the PR gets the same scrutiny as a human-authored one.

> A PR carrying **no** `tier:*` label keeps the pre-#3787 behaviour rather than being blocked. `tier-classifier.yml` triggers on `pull_request_target` (base-side workflow; the PR head is fetched as data, never executed — see [change-tiers.md](change-tiers.md)), and also accepts a `workflow_dispatch` escape hatch (#4070) that the four automation producers (drift-fix, production-feedback, pr-metrics, acmm-regression) call directly and wait on, so it now runs reliably on `GITHUB_TOKEN`/`AUTOMATION_PAT`-authored automation PRs too. `AUTOMATION_PAT` was configured as a repo secret on 2026-11-08 (see [docs/SECRETS.md](../docs/SECRETS.md)), so the action-required-approval step all four producers rely on for their other `pull_request`-triggered checks no longer falls back to a `GITHUB_TOKEN` no-op. See [gotchas.md § CI](../.claude/rules/gotchas.md#ci) for the consequences.

## Session Learning & Feedback Loop

Four `.claude/` directories work together to capture agent learning across sessions, distinguish between human-driven and loop-discovered insights, and feed them back into project guidance: `.claude/memory/`, `.claude/reflections/`, `.claude/improvement-loop/`, and `.claude/sessions/`. See `.claude/memory/README.md`, `.claude/reflections/README.md`, and `.claude/sessions/README.md` for local documentation.

(`.claude/agent-spend/` and `.claude/state/` also live under `.claude/` but are plain data caches — agent spend telemetry and a Dependabot cache respectively, neither read nor written as part of the learning loop — so they're deliberately out of scope here.)

### `.claude/memory/` — Corrections and Reinforcements

**Holds:**

- `corrections/` — capture files when the agent makes mistakes
- `reinforcements/` — capture files when the agent succeeds

**What writes to it:**

- A human (or an agent at the human's request) writing the capture file directly — see [Capturing a correction by hand](#capturing-a-correction-by-hand) below. **There is no `/reflect` skill**: these docs named one for months and it has never existed in this repo's history or in `~/.claude/skills/` (measured, https://github.com/mattbutlerengineering/mattbutlerengineering/issues/5586)
- Manual session notes captured by the user

**What reads it:**

- No hook loads it at session start; lessons reach sessions once promoted into `gotchas.md`

**Structure:**
Each file is named `YYYY-MM-DD-<slug>.md` with frontmatter:

- `date`, `session`, `trigger` (what went wrong), `correction` (fix), `root_cause` (why), `prevention` (how to avoid)
- For reinforcements: `action`, `context`, `pattern`
- Corrections include `feeds_back_into:` field linking to where they were promoted (e.g. `.claude/rules/gotchas.md#releases-changesets--rialto`)

**Examples of promoted entries:** Four corrections became gotchas entries:

- **2026-03-27** CDN-cache/Workers constraint → `gotchas.md § Deploy / static sites` ("Static sites must deploy as Cloudflare Workers...")
- **2026-04-23** changesets push-ordering rule → `gotchas.md § Releases` ("Push before you version...")
- **2026-04-25** zsh `$status` reserved-variable trap → `gotchas.md § Shell (zsh)` ("Never use `status` as a shell variable name...")
- Rialto setState-in-useEffect (advisory lint warn) → `gotchas.md § Pre-commit / lint` ("Rialto components should not call `setState`...")

### `.claude/reflections/` — Session Summaries and Root-Cause Analysis

**Holds:**

- `README.md` — format documentation
- `YYYY-MM-DD-<slug>.md` — individual reflections captured after sessions or multi-retry debugging

**What writes to it:**

- A human writing the reflection file at session end, synthesizing corrections and reinforcements into actionable insights (same hand-written path as `corrections/` — no `/reflect` skill exists)
- `scripts/revert-rca.mjs` (run by hand via `/revert-rca-loop`) tasks an agent to write RCA documents after PRs are reverted (e.g. `RCA-PR-5949.md`)

**What reads it:**

- Manual review to understand past debugging paths and architecture decisions

**Distinction from memory:** Reflections are the analytical layer. A memory correction is raw ("user said X was wrong"). The reflection synthesizes it ("why that happened, what changed, what prevents recurrence").

### `.claude/improvement-loop/` — Autonomous Loop Telemetry

**Holds:**

- `log.md` — append-only daily run log of autonomous loop sensors (ACMM score, CI health, issue feedback, etc.)
- `revert-log.md` — historical log of detected PR reversions (no live writer)

**What writes to it:**

- Scheduled loops (`/learning-loop`, `/ideate`, etc.) append a dated entry with sensor state, regressions detected, and verification results

**What reads it:**

- `/claude-md-improver` scans `log.md` for recurring gotcha-discovery patterns (e.g. the ten separate entries on "missing `gh` in cloud sessions" before it earned a gotchas bullet)

**Purpose:** Append-only record of autonomous-loop health and sensor trends. Used to detect regressions, discover repeat problems, and bootstrap new gotchas. The log does **not** contain detailed reasoning (that goes to reflections); it's a summary of facts and thresholds.

### `.claude/sessions/` — Per-Session Summaries

**Holds:** one archived summary per session, named `YYYY-MM-DD-<slug>.md`.

**What writes to it:** during a session, the agent maintains `.claude/session-summary.md` as a scratchpad (started from `.claude/session-summary.template.md`). At session end, the `session-archive.sh` Stop hook copies it here as `YYYY-MM-DD-HHMMSS.md` unless it's still byte-identical to the template; renaming to the slug convention is a manual step the hook can't do for you.

**What reads it:** `plugins/acmm/scripts/substance.js`, for the `acmm:session-summary` and `acmm:session-continuity` criteria — both read the frontmatter `date:` only (never a body date) and require an entry within the last 90 days.

**Distinct from `.claude/session-logs/`** — a similarly-named but unrelated directory holding JSON session transcripts written by the `session-logger.sh` hook and pruned by the `session-log-rotate.sh` SessionStart hook (90-day/500-file cap). Nothing cross-references the two.

Full mechanics, including a guard bug that silently disabled the archive hook for most of its life (#910 → #5598): [`.claude/sessions/README.md`](../.claude/sessions/README.md).

### Promotion Path: Corrections → Gotchas

The `.claude/rules/gotchas.md` file is the canonical source for project-specific traps. Entries come from two sources:

| Source                                                           | How it lands in gotchas                                                                                | Approval gate                                      | Example                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Human error** (hand-written correction)                        | Manual PR to CLAUDE.md after user says "this should be documented"                                     | User review during PR                              | Rialto setState-in-useEffect ban                                              |
| **Loop discovery** (from `/idea-to-prod:knowledge-base` harvest) | The harvest mines session transcripts for failed-then-fixed arcs, proposes entries, user reviews in PR | The harvest proposes (human approves in PR review) | Missing `gh` CLI in cloud sessions (discovered 10 times in logs before entry) |

`gotchas.md` restates this in its own header — read it there rather than from a copy here. This paragraph used to quote that header verbatim and drifted from it twice (it still named `/ship-loop`, removed in #5592, and `/reflect`, which never existed), so the quote is deliberately gone: a duplicated sentence that must be kept in sync is a drift generator, not documentation.

**Why the distinction?** Hand-written corrections are interactive — the human has the transcript and is capturing intentional feedback. The knowledge-base harvest (`/idea-to-prod:knowledge-base`) runs after a session ends and discovers patterns the human never said out loud. Hand-written corrections land in `corrections/`; harvested lessons land in `gotchas.md` as project traps.

### Capturing a correction by hand

`.claude/memory/corrections/` is written with an ordinary file write — no tooling stands between you and it, so growing the corpus depends entirely on someone remembering to do it. [#5585](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/5585) found the corpus had sat frozen for four months while `plugins/acmm/scripts/substance.js`'s `acmm:correction-capture` check kept scoring it as healthy; the fix (#5593) made that check require a qualifying entry within the last 90 days, not merely one that exists — it does not make the writing itself automatic. Verify the corpus's actual freshness with `ls .claude/memory/corrections/ | sort | tail -3` rather than trusting a date pinned here, since any date in this sentence goes stale the day after the next entry lands. Create `YYYY-MM-DD-<slug>.md` with the `date` / `session` / `trigger` / `correction` / `root_cause` / `prevention` frontmatter that [`.claude/memory/README.md`](../.claude/memory/README.md) specifies, and add `feeds_back_into:` once the lesson is promoted into `gotchas.md`. `plugins/acmm/scripts/substance.js` reads those frontmatter dates, so an entry with a body date but no frontmatter date does not count.

## Cross-Session Memory

- **claude-mem** (`/mem-search`, `/smart-explore`, `/make-plan`, `/do`, `/timeline-report`, `/babysit`): Persistent cross-session memory of code patterns, architecture decisions, debugging outcomes. **Unavailable by default** — not installed in this repo or in fresh checkouts; run `npx claude-mem install` first to make these commands resolve.

## Continuous Improvement Loop

Moved from the root [CLAUDE.md § Continuous Improvement Loop](../CLAUDE.md#continuous-improvement-loop), which keeps the rules (Conductor consent, RemoteTrigger editing, "trust live output").

| Mode                             | How                                       | Pushes to                         | Best for                                 |
| -------------------------------- | ----------------------------------------- | --------------------------------- | ---------------------------------------- |
| **Scheduled** (conservative)     | RemoteTriggers on claude.ai               | PRs for review                    | Background maintenance                   |
| **Implement Queue** (aggressive) | `/loop 30m /idea-to-prod:implement-queue` | Auto-merges green PRs             | Active development sprints               |
| **Conductor** (Owner-attended)   | `/idea-to-prod:conduct #N...` locally     | Merges only on the Owner's answer | A named batch of issues, priced up front |

- **Conductor** is stamped here as tools only (#6364): `python3 tools/factory/conductor.py <plan|open|next|answer|run|merge|close>`, config in `.github/factory.json` → `conductor` (gate `scripts/conductor-gate.sh`; `standing_consent` off, so every merge needs the Owner's in-session answer). Batch state: `docs/factory/batches/<batch>/ledger.jsonl` on `conductor/<batch>`; resuming a batch is `next` again. Local only.
- **Conductor upgrades (stamped at idea-to-prod 0.31.0):** `python3 <plugin>/tools/factory_init.py update .`, where `<plugin>` is `~/.claude/plugins/cache/skills/idea-to-prod/<version>`. It refreshes only what `factory/manifest.json` lists (`"install": "tools-only"`) and keeps `.github/factory.json` (ours; reconcile by hand if the payload's changes are wanted). Verify with `python3 tools/factory/gates.py --selftest` and check `gates.py` reports no `E:` line. Never edit `.github/factory.json` or `docs/factory/` as part of an upgrade, and update the version recorded here.
- **Assembly line** (the factory as an animated page, from the plugin's `assembly-line` skill): published at <https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/> by `storybook.yml`, which copies `docs/assembly-line/index.html` into the Pages artifact. The marketing site's Shipped page frames that URL on request (`FactoryFloor.tsx`, allowed by `frame-src` in `infrastructure/worker/csp.js`), so refreshing the file refreshes the site. It is a snapshot of every run in this repo as of its `generated` date. Refresh it from a checkout whose directory is named `mattbutlerengineering` (the page's repo label is the checkout directory's name): `python3 <plugin>/tools/assembly_line.py --out docs/assembly-line/index.html .`, check the diff holds nothing that should not be public, then commit.
- **Skills, plugins and subagents:** see [Skills](#skills) and [Subagents](#subagents) above. Generic lifecycle skills come from the `idea-to-prod` plugin (local sessions only — cloud routines and Actions don't load it, #6332). The implement-queue's repo-specific behaviour lives in its profile [`.claude/implement-queue.md`](../.claude/implement-queue.md). `/caveman`, `/tdd`, `/diagnose`, `/reflect` and the other retired user-level skills resolve nowhere; caveman _mode_ in CLAUDE.md's Communication section is a standing instruction, not a skill call.

## MCP Servers & Observability

The Stripe test-mode-only rule stays in the root [CLAUDE.md § MCP Servers & Observability](../CLAUDE.md#mcp-servers--observability).

- **Langfuse:** `/api/gen/*` chat turns traced when `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` are set. Without `LANGFUSE_PUBLIC_KEY` no prompt or response text is recorded or exported; the `gen.<route>` span (ids and form name, no text) still goes to the OTLP endpoint when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. With the key set, that text goes to Langfuse and also to the OTLP endpoint if one is set. Each turn is a `gen.<route>` span with prompt and response, grouped into a Langfuse session by the `conversationId` that rialto's `useChatStream` sends (#11168). Read sessions in the Langfuse UI or its public API (`/api/public/sessions`, `/api/public/traces`); no Langfuse MCP server is wired (the official one covers prompts, and community ones would hold the secret key).
- **Sentry:** errors only (free plan, no tracing). Wired as a project-level server in `.mcp.json` (`npx @sentry/mcp-server`, authenticated via the `SENTRY_ACCESS_TOKEN` env var — same secret `sentry-triage.yml` and the `sentry-triage` skill use), not the user-level OAuth-login MCP.
- **Semgrep:** CLI only (pre-commit + CI), no MCP server.
- **Playwright:** shared browser tooling via `.mcp.json` for `/site-audit` and E2E.
