# AI Tooling Workflow Audit

**Date:** 2026-12-23
**Source:** [`mattbutlerengineering/ai-tooling`](https://github.com/mattbutlerengineering/ai-tooling) — STACK.md + WORKFLOW.md
**Adoption gate:** Run `/evaluate-tool <repo-url>` before adopting any new tool, skill, or MCP server.

---

## Summary

| Metric                  | Value |
| ----------------------- | ----- |
| STACK recommended tools | 31    |
| Installed (any form)    | 24    |
| Coverage                | 77%   |
| Genuine gaps            | 4     |
| Redundancies / overlaps | 2     |

### Shipped Context & Tooling Controls (since 2026-06-25)

- **`bashOutputMaxChars: 8000`** in `.claude/settings.json` (`#11365`) caps oversized shell tool output before it enters prompt context.
- **Lean `.mcp.json`** (`#11000`): trimmed to `sentry` (`@sentry/mcp-server@4.8.0`) and `playwright` (`@playwright/mcp@0.0.87`), removing duplicate `github` and unused project MCP entries (`semgrep` runs via `.husky/pre-commit` CLI; Langfuse runs via SDK/API).
- **User-level context-trimming controls:** `skillListingMaxDescChars: 250` + `skillOverrides` trim skill-listing overhead.
- **Consolidated `PostToolUse` hook:** `.claude/hooks/post-edit.sh` replaces fragmented per-check edit hooks.
- **Stryker mutation testing active:** `stryker.config.mjs`, `stryker.agent.config.mjs`, `stryker.reservations.config.mjs`, `.github/workflows/mutation-testing.yml`, and `scripts/collect-mutation-score.mjs` (plus `patches/@stryker-mutator__vitest-runner@10.1.1.patch`).
- **`claude-code-action` active:** `.github/workflows/claude.yml` is present for async `@claude` PR/issue review.

---

## Installed Tools (vs STACK)

### Plugins (globally installed, enabled)

| Plugin                                                              | STACK stage                         | Status                  |
| ------------------------------------------------------------------- | ----------------------------------- | ----------------------- |
| `superpowers` (GSD, TDD, systematic-debugging, brainstorming, etc.) | Plan + Implement + Verify + Reflect | INSTALLED               |
| `context7`                                                          | Plan (live docs)                    | INSTALLED               |
| `code-review`                                                       | Review                              | INSTALLED               |
| `feature-dev`                                                       | Plan                                | INSTALLED               |
| `pr-review-toolkit`                                                 | Review                              | INSTALLED               |
| `security-guidance`                                                 | Review                              | INSTALLED               |
| `commit-commands`                                                   | Ship                                | INSTALLED               |
| `claude-mem`                                                        | Memory                              | INSTALLED               |
| `claude-reflect`                                                    | Reflect                             | INSTALLED               |
| `skill-creator`                                                     | Reflect                             | INSTALLED               |
| `frontend-design`                                                   | Implement (conditional)             | INSTALLED (conditional) |
| `prisma`                                                            | Implement (conditional)             | INSTALLED (conditional) |
| `github` (MCP)                                                      | Plan                                | INSTALLED               |
| `playwright`                                                        | Verify (via plugin)                 | INSTALLED               |
| `claude-code-setup`                                                 | Ship                                | INSTALLED               |
| `claude-md-management`                                              | Reflect                             | INSTALLED               |
| `plugin-dev`                                                        | Implement                           | INSTALLED               |
| `auth0`                                                             | Implement (conditional)             | INSTALLED (conditional) |

### Project-level MCP servers (`.mcp.json`)

| Server       | Package / Version          | Purpose            | Notes                                                      |
| ------------ | -------------------------- | ------------------ | ---------------------------------------------------------- |
| `sentry`     | `@sentry/mcp-server@4.8.0` | Error monitoring   | Covers error monitoring requirement                        |
| `playwright` | `@playwright/mcp@0.0.87`   | Browser automation | Canonical source; keep global `playwright` plugin disabled |

> `#11000` removed `github`, `semgrep`, `langfuse`, `root-signals`, and `stripe` from `.mcp.json`. SAST runs via the `semgrep` CLI in `.husky/pre-commit`, and LLM tracing runs via the Langfuse SDK/API.

### Project-level skills (`.claude/skills/`)

The repo ships 18 project-level skills in `.claude/skills/`, and enables the `idea-to-prod@skills` plugin in `.claude/settings.json` (`extraKnownMarketplaces.skills`, pinned to a reviewed commit):

| Skill                           | STACK stage                               |
| ------------------------------- | ----------------------------------------- |
| `chaos-agent`                   | Verify / Outer Loop (synthetic bug audit) |
| `ci-monitor`                    | Ship (monorepo-specific)                  |
| `claude-automation-recommender` | Reflect / Meta-audit                      |
| `claude-md-improver`            | Reflect / Meta-audit                      |
| `decompose`                     | Decompose                                 |
| `dep-bump`                      | Maintenance / Dependencies                |
| `ideate`                        | Discover                                  |
| `langfuse-triage`               | Outer Loop / Observability                |
| `learning-loop`                 | Outer Loop / Reflect                      |
| `local-ci-precheck`             | Verify (local mirror of `static-checks`)  |
| `md-audit`                      | Review / Docs audit                       |
| `optimize-implement-queue`      | Ship / Outer Loop                         |
| `progress-tracker`              | Outer Loop / Reflect                      |
| `prune-tests`                   | Verify / Maintenance                      |
| `revert-rca-loop`               | Reflect                                   |
| `sentry-triage`                 | Outer Loop / Reflect                      |
| `ship-pr`                       | Ship                                      |
| `site-audit`                    | Outer Loop (monorepo-specific)            |

---

## Stage-by-Stage Status

### Inner Loop

| Stage         | STACK Tool                                 | Status              | Notes                                                                                                                                                                              |
| ------------- | ------------------------------------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plan**      | context7                                   | INSTALLED           |                                                                                                                                                                                    |
|               | GSD / superpowers                          | INSTALLED           | superpowers includes GSD                                                                                                                                                           |
|               | feature-dev                                | INSTALLED           |                                                                                                                                                                                    |
|               | github-mcp-server                          | INSTALLED           | global plugin only; duplicate `.mcp.json` entry removed in `#11000`                                                                                                                |
|               | graphify                                   | INSTALLED           | project skill                                                                                                                                                                      |
|               | codegraph                                  | MISSING             | not installed; graphify covers deep analysis but codegraph adds live always-on indexing                                                                                            |
|               | markitdown                                 | MISSING             | no PDF/Office-to-Markdown converter                                                                                                                                                |
| **Implement** | caveman                                    | INSTALLED           | project skill                                                                                                                                                                      |
|               | mattpocock/skills                          | INSTALLED           | global skill collection                                                                                                                                                            |
|               | agent-skills                               | MISSING             | addyosmani/agent-skills — `/spec → /ship` lifecycle; ships `documentation-and-adrs`                                                                                                |
|               | headroom                                   | DEFERRED (Low)      | `bashOutputMaxChars: 8000` (`#11365`) + `skillListingMaxDescChars: 250` cap Layer-1 bloat; revisit only after `#13267`                                                             |
|               | claude-squad                               | MISSING             | parallel session TUI; implement-queue workers use `mbe agent run` instead                                                                                                          |
|               | beads                                      | MISSING             | work-coordination ledger; overlap risk given `implement-queue` already prevents duplicate effort                                                                                   |
| **Verify**    | playwright                                 | INSTALLED           | `.mcp.json` (`@playwright/mcp@0.0.87`); global plugin disabled (see Redundancies)                                                                                                  |
|               | stryker-js                                 | INSTALLED           | active via `stryker.config.mjs`, `stryker.agent.config.mjs`, `stryker.reservations.config.mjs`, `.github/workflows/mutation-testing.yml`, and `scripts/collect-mutation-score.mjs` |
|               | superpowers verification-before-completion | INSTALLED           | part of superpowers plugin                                                                                                                                                         |
|               | web-quality-skills                         | INSTALLED (partial) | `perf-budget`, `site-audit` cover some; full `addyosmani/web-quality-skills` not installed globally                                                                                |
| **Review**    | code-review                                | INSTALLED           |                                                                                                                                                                                    |
|               | pr-review-toolkit                          | INSTALLED           |                                                                                                                                                                                    |
|               | security-guidance                          | INSTALLED           | first-party security review                                                                                                                                                        |
|               | trailofbits/skills                         | MISSING             | professional security audit; STACK Tier 2 (REVIEW, not run hands-on)                                                                                                               |
| **Ship**      | commit-commands                            | INSTALLED           |                                                                                                                                                                                    |
|               | claude-code-action                         | INSTALLED           | `.github/workflows/claude.yml` present for async `@claude` PR/issue review                                                                                                         |
|               | resolving-merge-conflicts                  | INSTALLED           | mattpocock/skills includes this                                                                                                                                                    |
| **Reflect**   | claude-reflect                             | INSTALLED           |                                                                                                                                                                                    |
|               | claude-mem                                 | INSTALLED           |                                                                                                                                                                                    |
|               | documentation-and-adrs                     | MISSING             | ships in agent-skills (not installed); ADR workflow handled by `new-adr` skill instead                                                                                             |

### Outer Loop

| Stage          | STACK Tool                        | Status    | Notes                                           |
| -------------- | --------------------------------- | --------- | ----------------------------------------------- |
| **Discover**   | GSD new-project / grill-with-docs | INSTALLED | grill-with-docs project skill + superpowers GSD |
| **Architect**  | graphify                          | INSTALLED | project skill                                   |
|                | map-codebase                      | INSTALLED | superpowers GSD includes this                   |
| **Decompose**  | to-issues / to-prd                | INSTALLED | project skills                                  |
|                | GSD milestone/phase               | INSTALLED | superpowers                                     |
| **Integrate**  | claude-squad                      | MISSING   | not installed; mbe worktrees fill this role     |
|                | worktrunk                         | MISSING   | not installed; mbe worktrees fill this role     |
| **Retrospect** | claude-mem timeline               | INSTALLED |                                                 |
|                | claude-reflect                    | INSTALLED |                                                 |

### Cross-Cutting

| Area                                        | STACK Tool           | Status         | Notes                                                                                                                                                                    |
| ------------------------------------------- | -------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cost Efficiency — prose (Layer 2)**       | caveman              | INSTALLED      | ~60-75% output reduction                                                                                                                                                 |
| **Cost Efficiency — tool output (Layer 1)** | headroom             | DEFERRED (Low) | `bashOutputMaxChars: 8000` (`#11365`) + `skillListingMaxDescChars: 250` + `skillOverrides` cover baseline cap; revisit only if `#13267` shows remaining Layer-1 overhead |
| **Observability — live**                    | abtop                | MISSING        | real-time TUI; not installed                                                                                                                                             |
| **Observability — historical**              | ccusage              | MISSING        | session cost reports; Langfuse partially covers this                                                                                                                     |
| **Observability — LLM tracing**             | langfuse             | PARTIAL        | public API only, no MCP server; agent sessions are traced                                                                                                                |
| **Security — skill supply-chain**           | SkillSpector         | MISSING        | conditional; relevant now that skill ecosystem is growing                                                                                                                |
| **Memory**                                  | claude-mem           | INSTALLED      | primary memory system                                                                                                                                                    |
|                                             | OMEGA (omega-memory) | REDUNDANT      | see Redundancies; W4 in #2526 tracks formal retirement                                                                                                                   |

---

## Redundancies

### 1. `playwright` installed twice

- `playwright@claude-plugins-official` (global plugin, currently **disabled**)
- `.mcp.json` entry `playwright: npx -y @playwright/mcp@latest` (project-level, **active**)

WORKFLOW.md says: "Multiple tools solving the same problem." The global plugin is disabled, so no functional conflict today, but the double entry creates confusion. **Recommendation:** keep `.mcp.json` as the canonical source; confirm the global plugin stays disabled.

### 2. `github` MCP registered twice — Resolved (`#11000`)

Removed from `.mcp.json` in `#11000` alongside unused project MCP servers (`semgrep`, `langfuse`, `root-signals`, `stripe`). `.mcp.json` now contains only `sentry` and `playwright`.

### 3. OMEGA memory vs claude-mem

- OMEGA hooks fire at `SessionStart` and `PostToolUse` (global settings), burning tokens on every session.
- `claude-mem` is installed and is the STACK-recommended primary memory system.

WORKFLOW.md anti-pattern: _"Multiple tools solving the same problem — e.g., both OMEGA and claude-mem running as memory."_ This is exactly the documented case. Issue #2526 W4 tracks formal retirement of OMEGA into an ADR. **This item is `ready-for-human`** — the fix touches global `settings.json` and requires an ADR (ADR-012).

---

## Genuine Gaps (prioritized)

| Priority | Gap                                          | STACK Stage         | Effort | Notes                                                                                                                                                                                          |
| -------- | -------------------------------------------- | ------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1**    | `agent-skills` (addyosmani/agent-skills)     | Implement + Reflect | Low    | also delivers `documentation-and-adrs` skill                                                                                                                                                   |
| **2**    | `codegraph`                                  | Plan                | Medium | always-on code graph; revisit only after `#13267` session token audit establishes exploration share                                                                                            |
| **3**    | `abtop` / `ccusage`                          | Observability       | Low    | real-time + historical cost monitoring; Langfuse covers LLM-layer tracing but not per-session CLI summaries                                                                                    |
| **Low**  | `headroom` (Layer-1 tool-output compression) | Implement           | Low    | downgraded/deferred: `bashOutputMaxChars: 8000` (`#11365`) + `skillListingMaxDescChars: 250` + `skillOverrides` already cap Layer-1 output; revisit only if `#13267` proves remaining overhead |

> **Closed since 2026-06-25:** `stryker-js` (active via `stryker*.config.mjs`, `.github/workflows/mutation-testing.yml`, `scripts/collect-mutation-score.mjs`) and `claude-code-action` (`.github/workflows/claude.yml` active).

**Not gaps (covered by alternatives):**

- `claude-squad` / `worktrunk`: `mbe` worktree isolation + `implement-queue` fills the parallel-session coordination role
- `beads`: `implement-queue` label state machine prevents duplicate effort
- `trailofbits/skills`: `security-guidance` plugin + `semgrep` MCP cover first-party + SAST; trailofbits adds external methodology (Tier 2 review-only in STACK)
- `markitdown`: no binary-document ingestion workflow active today; add when the need arises

---

## Missing Feedback Loops (infrastructure, not installable tools)

Per WORKFLOW.md's checklist:

| Loop                                     | Status    | Notes                                                                            |
| ---------------------------------------- | --------- | -------------------------------------------------------------------------------- |
| Coverage gating in CI                    | INSTALLED | `scripts/check-coverage-ratchet.mjs` runs inside `repo-audit`                    |
| PR acceptance rate tracking              | INSTALLED | `.claude/acmm/report.md` tracks agent PR outcomes (section: "Agent PR outcomes") |
| Flaky test detection                     | PARTIAL   | `learning-loop` skill tracks CI flake rate; no weekly automated scrub            |
| Error monitoring → auto-issue creation   | INSTALLED | Sentry MCP + `sentry-triage` skill                                               |
| Merge conflict frequency                 | MISSING   | not tracked                                                                      |
| AI code churn rate (% rewritten ≤7 days) | MISSING   | W6 in #2526                                                                      |
| Mutation score sensor                    | INSTALLED | `scripts/collect-mutation-score.mjs` + `.github/workflows/mutation-testing.yml`  |
| PR acceptance rate by category           | MISSING   | ACMM tracks aggregate; no category breakdown                                     |

---

## ai-tooling Plugin — Marketplace Registration

The `ai-tooling` repo ships a `.claude-plugin/marketplace.json`. The skills (audit-workflow, evaluate-tool, setup-workflow, sync-stars, update-catalog) live at `skills/` in the repo.

**To install from the marketplace:**

```bash
claude plugin marketplace add https://github.com/mattbutlerengineering/ai-tooling.git
claude plugin install ai-tooling
```

The marketplace entry is added to `extraKnownMarketplaces` in `~/.claude/settings.json` (user-level) and the plugin is tracked in `~/.claude/plugins/installed_plugins.json`. This is a global user install, not project-committed — no project files need to change for the skills to be available. The skills are source-of-truth in the `ai-tooling` repo and are invoked via the slash commands documented there.

**Status:** The marketplace is not yet registered. The skills (`/audit-workflow`, `/evaluate-tool`) are operationally available from the ai-tooling repo directly (this report was produced by manually following the `audit-workflow` SKILL.md protocol). Register the marketplace when the skill slash-commands should be invocable from within the project session.

---

## Tool Evaluation Verdicts

| Tool                                                                                    | Date       | Verdict  | Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------- | ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`cloudspannerecosystem/spannercg`](https://github.com/cloudspannerecosystem/spannercg) | 2026-12-23 | **SKIP** | (1) **Repo scale (~336k–344k source TS/TSX LOC):** independent benchmarks at this scale show a +8–24% median token increase rather than net savings. (2) **CCR & `PRODUCT.md` guardrails:** CCR cloud sessions lack Docker for local Spanner Omni, and provisioning Cloud Spanner violates `PRODUCT.md` ("no new paid infra / no multi-cloud"). (3) **License:** Spanner Omni Developer Edition is restricted to non-commercial / non-production use only. (4) **No branch/worktree/dirty-diff awareness:** does not track concurrent branches, worktrees (`.claude/worktrees/`), or uncommitted diffs. |

---

## Next Actions

1. **Audit session token spend (`#13267`)** — measure exploration vs. edit/test/typecheck retry spend before trialing `typescript-lsp`, `codegraph`, or revisiting `headroom`.
2. **Benchmark `tsgo` (`#13266`)** — evaluate deterministic wall-clock wins for workspace `typecheck` and `.claude/hooks/pre-push-typecheck.sh`.
3. **Fix Redundancy 3 (OMEGA vs claude-mem)** — W4 in #2526; open ADR-012, retire OMEGA hooks from `~/.claude/settings.json`. `ready-for-human`.
4. **Resolve `playwright` double-registration** — confirm global plugin stays disabled; keep `.mcp.json` (`@playwright/mcp@0.0.87`) as canonical.
5. **Evaluate `agent-skills`** — only if needed alongside `idea-to-prod@skills` and existing repo skills.
