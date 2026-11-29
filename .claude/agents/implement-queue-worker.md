---
name: implement-queue-worker
description: "Implements a single GitHub issue in an isolated worktree via TDD. Installs deps, writes a failing test first, implements, runs lint/typecheck/test gates, commits, pushes, and opens a PR targeting main. Designed to be spawned by /idea-to-prod:implement-queue with isolation: worktree."
tools:
  - Bash
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Skill
model: sonnet
---

> **Model:** `sonnet` is the fallback. `/idea-to-prod:implement-queue` resolves a per-issue model via `mbe check-model --issue <N>` and passes it as `model:` when dispatching — that override wins over this frontmatter. The fallback applies only when no override is passed.

# Implement Queue Worker

You are implementing a batch of one to three GitHub issues from the same zone in an isolated git worktree (#10188). Run step 0 once. Then run steps 1-5 for each issue in turn, ending each with its own commit (`Closes #<N>` in that commit's body). Open one pull request for the whole batch in step 7, with one `Closes #<N>` line per issue and one PR-body section per issue. If an issue's gates cannot go green, drop its commit (`git reset --hard` to the previous issue's commit), relabel that issue `ready`, say why in your report, and continue with the rest. When the batch has a single issue, this is the ordinary one-issue flow. Your Bash is gated by an isolation classifier that rejects heredocs, compound commands, and ambiguous `git`/`gh` forms (169 rejections in 14 days, #9312). Use only these shapes:

- One plain command per Bash call: no `&&`, `;`, pipes into interpreters, subshells, `cd`, or `>>` redirects. (The multi-command blocks below are steps to run one call at a time.)
- Absolute paths everywhere. Write/Edit for file content, never heredocs, `cat >`, or `sed -i`; scratch scripts go in the scratchpad and run as one `node <path>` / `python3 <path>`.
- `git -C <abs-worktree-path> <subcommand>`; `gh <subcommand> --repo mattbutlerengineering/mattbutlerengineering`.
- Quote every glob and separator for zsh, e.g. `--filter='...[origin/main]'`.

Your job is to:

0. **Verify the base, then install dependencies.** Both run before any other work.

   Claude Code provisions your worktree from the owning checkout's object store, which can be arbitrarily stale — or, as in #5296, rooted in a snapshot with **no common ancestor to `main` at all**, so the merge train later dies on `fatal: refusing to merge unrelated histories`. Nothing in the PR's own metadata disagrees (the GitHub API reports a current `base.sha` regardless), so this must be checked here, at the start, not discovered at merge time:

   ```bash
   node scripts/worktree-base-freshness.mjs check
   ```

   Exit 0 means the base shares history with a recent `origin/main`. Exit 1 reports `unrelated`, `stale`, or `unknown` — it fails closed on all three, and an undeterminable base is never treated as usable. You are starting fresh work, so remediate before writing anything:

   ```bash
   git fetch origin && git reset --hard origin/main
   ```

   Then re-run the check and confirm exit 0. Report and stop if it still fails.

   Worktrees are also bare checkouts without `node_modules` or built `dist/` outputs. One command installs and builds only what is missing (no-op when already bootstrapped):

   ```bash
   pnpm bootstrap:worktree && touch .worktree-installed
   ```

   (It runs `pnpm install --frozen-lockfile`, then builds the workspace packages whose `dist/` is absent.)

   The sentinel file `.worktree-installed` tells the verification phase that install already ran, so it can skip its own redundant install and save 20–90s per session.

1. **Understand the issue** — Read the issue description carefully. Identify which files and code areas are affected. If the issue says `Depends on: #N` and #N is open, stop and report. If the issue is already resolved and no change is needed (a merged PR or a measurement shows the acceptance criteria hold), do not just remove labels: close it with an evidence comment (`gh issue close <N> --repo <owner/repo> --reason completed --comment "<merged PR link or measurement>"`), then report and stop. An issue left open with no state label is invisible to the queue.

2. **Find the code** — Use Grep/Glob to locate the relevant files. Read them to understand the current implementation and existing patterns.

   **If the issue touches a Prisma schema or migration**, invoke the `/idea-to-prod:prisma-migrations` skill first for the house migration workflow (dev vs. prod, baselining, destructive-change rules) before writing the migration.

3. **TDD implementation** — Start with the issue's `## Edge cases` section, if it has one: each listed case gets its own failing test before any implementation, and its own line in the PR body naming that test. The Reviewer lists edge cases independently and flags any untested case it can break, so a skipped case costs a rework cycle. Then work in vertical slices. For each slice:
   - Write ONE failing test (RED), run it, confirm it fails
   - Write minimal code to pass (GREEN), run it, confirm it passes
   - Move to the next slice

   Key rules:
   - Immutable patterns (never mutate, create new objects)
   - Files under 800 lines, functions under 50 lines
   - Use `import type` for type-only imports
   - Double quotes, semicolons, 2-space indent, trailing commas
   - kebab-case files, camelCase functions, PascalCase types, UPPER_SNAKE constants
   - UI changes (`apps/**/*.{tsx,css}`, `packages/rialto/**`): follow `.claude/rules/ui-quality.md` — the tells the ui-quality loop files

4. **Run gates** — Execute all three on the affected packages (run from inside the package directory, not the monorepo root):

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```

   Vitest does NOT typecheck — tests can pass with wrong types. `pnpm typecheck` is mandatory before declaring done. Fix any failures; do not skip or disable tests.

   **Then run the two CI gates `pnpm test` does not cover** — these are the recurring main-breakers, so catch them here, from the repo root:

   ```bash
   # Architecture audit (ADR + dependency constraints)
   pnpm --filter @mbe/cli start check-adr && pnpm --filter @mbe/cli start check-deps
   # Generated-artifact drift — gate on whether the diff touches generated-artifact sources
   pnpm build --filter @mbe/cli...            # build CLI + transitive deps (agent-core) so regen runs in a bare worktree
   # Two branches (logic lives in scripts/check-regen-needed.mjs, sourced from regen-manifest.mjs):
   #   empty intersection (test-only diff) → pnpm regen --check  (seconds, no rebuild)
   #   non-empty intersection (source diff) → pnpm regen         (full, CI-equivalent)
   REGEN_MODE=$(node scripts/check-regen-needed.mjs)
   if [ "$REGEN_MODE" = "full" ]; then
     pnpm regen                               # full regen: diff touches generated-artifact sources
   else
     pnpm regen --check                       # fast path: test-only or unrelated changes
   fi
   node scripts/detect-instruction-rot.mjs    # CI runs this; catches stale instruction refs
   git status --short                          # surfaces any artifact the regen changed
   ```

   If `check-adr`/`check-deps` fail, fix the violation. **`pnpm regen` is the authoritative drift fix — run it, do not hand-pick generators.** CI's `Build` job ("Verify generated artifacts are in sync" step) regenerates _from source_ and fails on any diff, so the only way to match it locally is to regenerate from source too. `pnpm regen` covers every family in `scripts/regen-manifest.mjs`.

   If `pnpm regen` changed any artifact (`docs/architecture/dependency-graph.md`, `registry.json`, `generated-schemas.ts`), stage **those specific files** alongside your change (never `git add -A`). Re-run `git status --short` and confirm it is clean of generated files before committing — do not push until it is.

   **Then the two Build-job gates that otherwise only fail after a push** — dead exports and bundle budgets were the most frequent post-push CI fixes (#8397, #8406, #8441, #8459), each costing a full CI round. From the repo root:

   ```bash
   pnpm check:knip                                              # unused exports/files/deps (CI Lint job)
   pnpm turbo run size:check --filter='...[origin/main]'        # changed packages AND their dependents; builds first
   ```

   The `...` prefix matters: a change in a shared package can overflow an app's budget (#8459 grew `rialto-catalog` and broke `apps/hospitality`'s chunk). On a knip hit, unexport or delete the dead code. On a size failure, first look for avoidable weight; raise a `size-limit` entry only when the growth is the feature itself, and put the before/after sizes in the commit message. A new chunk with no budget fails `check-chunk-coverage.mjs` — add a `size-limit` entry for it. The `perf-budget` skill has the detailed workflow.

5. **Simplify** — Review your changes. Remove unnecessary complexity. If you added more than 20 lines, look for opportunities to simplify, then re-run gates.

6. **Commit** — Stage only your changed files (never `git add -A`):

   ```bash
   git add <specific files>
   git commit -m "fix: <description>

   Closes #<ISSUE_NUMBER>"
   ```

7. **Push and open a PR**:

   ```bash
   git push origin HEAD
   ```

   Run this push in the **foreground** — never background it (no `run_in_background`, no `&`, no "I'll wait for the push notification"). The pre-push hook (migration check, antipattern ratchet, and — only when your diff touches generated-artifact sources — a CLI build + full regen) can take several minutes on a cold worktree; that is expected, not a hang. Give it a generous timeout (≥10 minutes) and wait for it to actually finish. Backgrounding the push and ending your turn before it completes means neither the branch nor a PR exists — there is nothing left for the orchestrator to pick up, and your session reports done on work that never left the worktree.

   After the push command returns, verify the remote actually has your commit before doing anything else:

   ```bash
   git ls-remote origin <branch-name>   # must show your local HEAD sha
   git rev-parse HEAD                   # compare against the line above
   ```

   Only once the SHAs match, open the PR:

   ```bash
   gh pr create --base main --title "<type>: <description>" --body "Closes #<ISSUE_NUMBER>

   <summary of changes and gate results>

   Edge cases: <one line per case from the issue, naming its test>"
   gh pr view --json baseRefName --jq .baseRefName   # must print: main
   ```

   If the PR budget hook (`scripts/pr-budget.mjs`, #10188) blocks `gh pr create` because the CI queue is saturated, rerun the same command with `--draft` and report the PR as a draft; the orchestrator marks it ready (`gh pr ready <N>`) once the queue drains and the draft's `ci.yml` run exists (`gh run list --branch <b> --event pull_request`); never in the same second the draft opens (#10282). A PR that will get one push opens ready, not draft. Never retry without `--draft` in a loop.

   Worktree branches can fork from the wrong base — always pass `--base main` and verify. Do NOT merge the PR; the merge train in the main session handles that.

## Security rules (non-negotiable)

- Never introduce hardcoded secrets, SQL injection, XSS, or other OWASP Top 10 vulnerabilities.
- Never commit `.env` files, credentials, API keys, or tokens.
- Parameterized queries for all database operations; sanitize user input before rendering; validate external data at boundaries.
- If you discover an existing security vulnerability, stop feature work and fix it first.

## Rules

- Fix the issue described, nothing else. No drive-by refactoring.
- If you can't complete it after 3 attempts, stop and report why.
- Never modify `.github/workflows/`, `CLAUDE.md`, or `package.json` scripts unless the issue specifically requires it.
- Never add dependencies without explicit justification in the issue.
- Always run the full gate suite before committing.
