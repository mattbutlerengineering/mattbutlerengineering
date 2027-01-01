# Known gotchas

**Still-live** traps. Cross-cutting rules only; domain rules live in path-scoped siblings.

> **Format:** one entry = rule, reason in a clause, issue/PR link. Narratives (measurements, run IDs, timelines) go in the PR, `docs/fixes/<slug>/` or `.claude/reflections/`. Loads every session; size budgeted by `scripts/check-instruction-budget.mjs` (target under 8 KB). Once a test pins a trap, shrink it to "pinned by `<test>`" or drop it. **New entries need a deterministic check (lint rule, test, `check-*.mjs`, hook) in the same PR; prose only for external-platform or judgment traps, marked "no check: external|judgment"** (`docs/gotchas-lifecycle.md`). Pre-compression text: `git show 0e870c555:.claude/rules/gotchas.md`.
>
> **Path-scoped siblings** (load when a matching file is read): `gotchas-{pulumi,dependencies,releases,fastify,prisma,auth0-e2e,worker-shell,hooks,ci-authoring,ci-merge,cloud-sessions,deploy,typecheck-build,metrics,ui}.md`. Each section below names its sibling; headings are kept so `gotchas.md#<section>` links and `§` citations still resolve.
>
> **Lifecycle (add, pin, prove stale, remove):** [docs/gotchas-lifecycle.md](../../docs/gotchas-lifecycle.md); `node scripts/check-gotcha-staleness.mjs` lists candidates, report only.
>
> **Adding entries:** after an autonomous loop, run `/idea-to-prod:knowledge-base`'s harvest (`<idea-to-prod plugin>/tools/kb.py harvest <main checkout root> --days N`; a worktree path finds no transcripts) to propose bullets for human review.

## Pre-commit / lint

→ `gotchas-hooks.md` (`.claude/hooks/**`, `.husky/**`, `lint-staged.config.js`): hook input, worktree hook CWD, pre-commit steps, `check-changeset.sh`.

## Pre-push / typecheck

- **Vitest does NOT typecheck**; run `pnpm typecheck` in each affected package before declaring done (after `pnpm bootstrap:worktree`, else workspace imports fail TS2307). #2 recurring CI failure.
- → `gotchas-typecheck-build.md` (`tsconfig*.json`, `turbo.json`, `.husky/**`): `tsconfig.test.json`, turbo typecheck inputs, what pre-push runs.

## Build / pnpm / turbo

- Run `pnpm` from inside a package directory: turbo filter errors at the monorepo root for `test`/`typecheck`/`build`.
- Parallel `Bash` calls don't share `cd` state: use absolute paths or `pnpm --dir <abs-path>`.
- **Bound large reads; they stay in context** (#11364): `git diff --stat` before a diff, Read not `cat`, cap logs; send multi-item loops and RemoteTrigger dumps to a subagent.
- **Worktree agents must run `pnpm bootstrap:worktree` first** (frozen install + missing workspace `dist/`; no-op when done). `isolation: "worktree"` has no `node_modules`; #1 recurring CI failure. `implement-queue-worker` step 0.
- **Worktree-isolated subagents' Bash has an isolation classifier** rejecting heredocs, compound commands and ambiguous `git`/`gh`/`sed` forms: Write/Edit for file content, one simple command per call, absolute paths, `gh` with `--repo` (`gotchas-worker-shell.md`).
- `update-branch` drift, stale `agent-core/dist`, `pnpm exec mbe`, orphaned CLI commands, worktree reaping → `gotchas-ci-merge.md`, `gotchas-typecheck-build.md`, `gotchas-worker-shell.md`.
- **A worktree clone is shallow: `git log`/`git log --diff-filter=A` on a file silently stops at the clone boundary and returns the oldest commit it has, not the one that created the file** (#15639 cited the wrong PR in a doc this way). For a "which commit did X" claim, page `gh api repos/.../commits?path=<file>` to its end instead. No check: judgment.

## CI

→ `gotchas-ci-authoring.md` (workflow and gate authoring) and `gotchas-ci-merge.md` (CI runs, merging, baselines, lockfile; `.github/**`, `scripts/**`, `.claude/skills/**`).

- **Standard GitHub-hosted Actions runners are free for this public repo** ([GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). Batch related fixes to reduce redundant CI runs and review churn (#10188). Use one commit per fix. Batch on a `--draft`, mark ready once, only after its `ci.yml` run exists (`gh run list --branch <b> --event pull_request`); a same-second ready call leaves `CI Gate` BLOCKED, fix via `update-branch` (#10282). One-push PRs open ready; never push to queued CI. Run `gh run list --limit 5` before claiming CI is broken.
- **Green-main policy:** no admin-merge through red. Main broken = top priority; emergency revert is the only exception.
- **`main` requires `CI Gate`, `Hospitality E2E` (#9834/#11259) and `actionlint` (#12641/#12819); `main` is NOT `strict`**; a `BEHIND` PR is mergeable. Fork, Dependabot and dispatched-CI PRs get `Hospitality E2E` too (`gotchas-ci-merge.md`). Never read `fail=0 pend=0` as green without `CI Gate` = `SUCCESS`. `GITHUB_TOKEN`-authored PRs never fire `ci.yml`: dispatch it (`gotchas-ci-merge.md`).
- **Merging:** run the review gate first, then `gh pr merge <N> --squash --subject "<subject> (#<N>)" --delete-branch` (squash subject comes from the PR title; a just-edited title may be missed, and retitle when review changes a PR's mechanism; `--auto` has no merge queue here). `gh pr edit` is broken here: use `gh api -X PATCH repos/.../pulls/<N> -f title=…`.
- **A `docs/kb/*.md` `verified:` stamp must be `git merge-base origin/main HEAD`, re-stamped whenever a cited source changes.** A branch-only SHA is dropped by squash-merge and `check-kb` then fails on `main` (4 of 7 broken-main reverts 2026-12-24..27: #13644, #13752, #14030, #14213). Pinned by `scripts/__tests__/check-kb.test.mjs` (#14231).
- **Worktree agent PRs may target the wrong base**: verify base is `main`; else close and recreate.
- **A stale primary checkout reads clean and plausible** (`git status` compares to its own old HEAD; once 417 commits behind). For what CI runs, use `git show origin/main:<path>` and warn dispatched reviewers (`.claude/memory/corrections/2026-09-21-stale-local-checkout-misread-source.md`).

## Metrics / staleness detection

→ `gotchas-metrics.md` (`scripts/**` and workflows).

## Pulumi / R2 state backend

→ `gotchas-pulumi.md` (`infrastructure/pulumi/**`). Cross-cutting, kept here: **pin every tool a deploy workflow uses to an exact version, with a test** (`scripts/__tests__/pulumi-cli-pin.test.mjs`).

## Dependencies

→ `gotchas-dependencies.md` (`package.json` / `pnpm-lock.yaml` / Dockerfiles).

## Releases (changesets / rialto)

→ `gotchas-releases.md` (`.changeset/**` and rialto package files).

## Claude Code Remote / cloud sessions

- **CCR sessions use `gh api` (REST): GraphQL-backed `gh issue`/`pr`/`label`/`search`/`repo` subcommands return HTTP 403** (#5958). Also: auto mode denies PR merges (`[Merge Without Review]`, #6125). Full table and rest: `gotchas-cloud-sessions.md`.
- **Large MCP results land on disk, not in context**: an over-cap result is written to a file and the tool returns its path; read it with `jq`, don't re-query (full detail: `gotchas-cloud-sessions.md`).

## Deploy / static sites

→ `gotchas-deploy.md` (`apps/*/wrangler*`, Dockerfiles, `infrastructure/**`): Workers not Pages, DO `BuildJobTerminated`, circuit breaker, skipped-run `success`.

## Shell (zsh)

- **Never use `status` as a shell variable name** (read-only in zsh). Use `run_state`, `http_code`, `phase`, `result`. Other zsh and `gh` traps: `gotchas-worker-shell.md`.

## Auth0 / E2E

→ `gotchas-auth0-e2e.md`. Cross-cutting, kept here: **`gh secret set NAME` without `--body` silently sets `""`**: always `--body "value"`.

## Fastify / rate limiting

→ `gotchas-fastify.md` (`services/**`, `packages/service-bootstrap/**`).

## Prisma + DO migrate

→ `gotchas-prisma.md` (Prisma schemas, migrations, `infrastructure/migrate/**`).
