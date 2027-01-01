# CLAUDE.md - Development Guidelines for Claude Code

> This file contains mandates and skills specific to **Claude Code**.
> For core project context, architecture, and code style, see [AGENTS.md](./AGENTS.md).
> It loads into every session, so its size is budgeted by `scripts/check-instruction-budget.mjs`. Reference tables (skills, subagents, `mbe` CLI, GitHub labels, the learning-loop directories) live in [docs/claude-reference.md](./docs/claude-reference.md). Read them there when you need them.

## Communication

Always use caveman mode (full intensity) for all responses — ultra-compressed, dropping filler, articles, and pleasantries while keeping full technical accuracy. Code, commits, and PRs use normal formatting. Disable only when user says "stop caveman" or "normal mode".

## Focus

Hospitality exists so venues give guests exceptional experiences; rank work by it. Venue- or guest-felt work outranks the rest; finish in-flight features before starting new ones; tooling must name the feature work it speeds up or protects. Filter: [PRODUCT.md](./PRODUCT.md).

## Core reference

- **Primary Source of Truth:** [AGENTS.md](./AGENTS.md)
- **Design System Specs:** [packages/rialto/CLAUDE.md](./packages/rialto/CLAUDE.md)
- **Domain Context:** See `CLAUDE.md` files in each `services/*` or `packages/*` directory.
- **UI rules:** [.claude/rules/ui-quality.md](./.claude/rules/ui-quality.md) — loads automatically for `apps/**/*.{tsx,css}` and `packages/rialto/**`; read it before writing UI anywhere else.
- **Known gotchas:** [.claude/rules/gotchas.md](./.claude/rules/gotchas.md) plus path-scoped `gotchas-*.md` siblings.

## Behavioral Guidelines

Bias toward **caution over speed** (adapted from [Karpathy's CLAUDE.md](https://github.com/multica-ai/andrej-karpathy-skills/blob/main/CLAUDE.md)).

1. **Think before coding:** state assumptions, surface trade-offs, push back when a simpler approach exists, and ask immediately when terminology is ambiguous.
2. **Simplicity first:** the minimum code that meets the requirement. No speculative features, abstractions, or configurability. Would a senior engineer call it overcomplicated?
3. **Surgical changes:** touch only what the task needs, match existing style, no drive-by fixes, and remove only what your change orphaned.
4. **Track all work as GitHub issues, and only as issues:** every task, follow-up and Owner-only action gets one: `in-progress` (never `ready`) if this session works it, `ready` only to hand it to the drain, `ready-for-human` if only the Owner can. Chat, memory, plans and watchers cite issue numbers, never hold the list.

## Continuous Improvement Loop

Automated system that audits the live site, finds and fixes issues, builds features, and verifies deploys.

- **Modes** (Scheduled, Implement Queue, Conductor), Conductor setup and upgrades, and where skills, plugins and subagents come from: [docs/claude-reference/continuous-improvement.md](./docs/claude-reference/continuous-improvement.md).
- **Conductor:** `standing_consent` is off, so every merge needs the Owner's in-session answer. Never edit `.github/factory.json` or `docs/factory/` as part of an upgrade.
- **Plugin skills** (`idea-to-prod`) load in local sessions only — cloud routines and Actions don't (#6332). Retired user-level skills (`/caveman`, `/tdd`, `/diagnose`, `/reflect`) resolve nowhere; caveman _mode_ is a standing instruction, not a skill call.
- **RemoteTriggers** are managed at https://claude.ai/code/routines ([docs/scheduled-tasks.md](./docs/scheduled-tasks.md)). `docs/routines/<name>.md` is the authoritative, agent-neutral prompt of each `mbe-*` routine (run on any CLI: `scripts/routines/run.mjs`): merge a docs PR editing it first. A live trigger holds only the stub; one that still holds a copy is synced after merge, then `get_trigger` to verify. Never edit a live trigger directly.

**Key principle:** Trust live output. For any actionable decision (which issues to close, what to build next), re-run source-of-truth checks (e.g., `node plugins/acmm/scripts/audit.js`) instead of recalling earlier summaries from conversation history.

## Dispatching Worktree Agents

Worktrees are bare checkouts without `node_modules`. Always include `pnpm bootstrap:worktree` as the first step in agent prompts, and run `pnpm typecheck` before declaring done. See [gotchas.md § Build](./.claude/rules/gotchas.md#build--pnpm--turbo).

## Feature Implementation

TDD always: failing test (RED) → minimal pass (GREEN) → refactor; no code before a failing test. Commit a test only per [test-decisions](./.claude/rules/test-decisions.md).

## Before Committing

Perform the **Zero-Touch Audit** in [AGENTS.md](./AGENTS.md): `pnpm lint`, `pnpm typecheck`, `pnpm test`, conflict-marker scan, import check, generated files updated. Run the `/local-ci-precheck` steps before opening or pushing a PR (lint + typecheck + architecture-audit + drift checks, in parallel, ~30 s).

## Pipeline Stage Hooks (idea-to-prod / autorun)

Every stage — including autorun's per-stage subagents — must run the hook for its stage and record the outcome in that stage's artifact.

- **`prd`:** state the assumption, a counts-only measure, a drop bar (ADR-103).
- **`implement` (before first push):** Run the checks in [`.claude/skills/local-ci-precheck/SKILL.md`](./.claude/skills/local-ci-precheck/SKILL.md) directly (`disable-model-invocation`), fix every failure before pushing. Record in PR body / `breakdown.md`.
- **`ship` (pre-flight):** Same `local-ci-precheck` steps on final branch head; red = failed pre-flight. Record in `release.md`.
- **`operate` (retro):** Run `/idea-to-prod:knowledge-base` harvest (`<idea-to-prod plugin>/tools/kb.py harvest <main checkout root> --days N`); propose `gotchas.md` entries as follow-ups (zero findings is valid). Record in `retro.md`. The `idea-to-prod` plugin is available in local sessions only; in cloud routines or GitHub Actions, record as skipped with that reason.

A hook that did not run must be stated as skipped, with the reason, in the stage artifact — never omitted.

## Manual Deployment

GH Actions runs on this account (verify with `gh run list --limit 5`). To ship without waiting on CI:

- **Static sites**: `cd apps/<marketing|hospitality|rialto-web> && pnpm dlx wrangler@4.171.0 deploy`. Not `apps/gen` — its Worker is Pulumi-managed (`infrastructure/pulumi/index.ts`), so a wrangler deploy there drifts Pulumi state: `pnpm build --filter=@mbe/gen`, then the Pulumi line.
- **DO services** (all services + db-migrate, single app): `doctl apps create-deployment $DO_APP_ID --wait` (`DO_APP_ID` from your local `.env` or shell)
- **DO build logs**: `doctl apps logs $DO_APP_ID <agent-api|users-api|reservations-api|db-migrate-<users|reservations|agent>> --type=build --deployment <id>` (component is positional, NOT `--component`)
- **Pulumi**: `cd infrastructure/pulumi && pulumi up --stack prod`
- **Rialto visuals:** rialto is workspace-only (never published), so `pnpm --dir packages/rialto build && pnpm --dir apps/rialto-web build`, then deploy rialto-web.

## MCP Servers & Observability

- **Langfuse, Sentry, Semgrep, Playwright:** [docs/claude-reference/mcp-and-observability.md](./docs/claude-reference/mcp-and-observability.md).
- **Stripe:** from the user-level `stripe` plugin. Test-mode keys only (`sk_test_…`, prefer read-only RAKs); **never** `sk_live_…`.

## Session Learning

`.claude/memory/` (corrections and reinforcements, hand-written — there is no `/reflect` skill), `.claude/reflections/` (synthesis and RCAs), `.claude/improvement-loop/` (loop telemetry) and `.claude/sessions/` (archived session summaries) feed lessons back into `gotchas.md`. Mechanics, the promotion path, and how to capture a correction by hand: [docs/claude-reference/session-learning.md](./docs/claude-reference/session-learning.md).

<!-- prettier-ignore-start -->
<!-- BEGIN KB INDEX: generated by kb.py index; edit page summaries, not this block -->
## Knowledge base

Non-inferable project knowledge, one page per line. Read a page before changing what its line names.

- docs/kb/changesets-workspace-only-rialto.md: Rialto is versioned workspace-only: non-dev edges to private pkgs or mixed changeset files fail changeset version.
- docs/kb/dual-waitlist-slot-alert-cancellation.md: Cancel runs SlotAlert (15m pre-hold) before TimeWaitlist (30m pipeline recheck, no hold), then time upgrades.
- docs/kb/edge-routing-two-gates.md: New API prefix returns HTML 200 or 404 unless listed in both routes-config.json originRoutes and Pulumi DO ingress.
- docs/kb/postgres-rls-owner-and-force.md: RLS inert on table owner and BYPASSRLS fails on DO: FORCE + app_reservations role + plpgsql DEFINER policy + runWithVenueContext().
- docs/kb/stripe-deposit-webhook-quirks.md: Deposit auth fires amount_capturable_updated (not succeeded); unknown cancel reasons mark uncollectable; pending refund throws 500.
<!-- END KB INDEX -->
<!-- prettier-ignore-end -->
