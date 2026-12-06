# Known gotchas

**Still-live** traps. Cross-cutting rules only; domain rules live in path-scoped siblings.

> **Format:** one entry = rule, reason in a clause, issue/PR link. Narratives (measurements, run IDs, timelines) go in the PR, `docs/fixes/<slug>/` or `.claude/reflections/`. Loads every session; size budgeted by `scripts/check-instruction-budget.mjs` (target under 8 KB). Once a test pins a trap, shrink it to "pinned by `<test>`" or drop it. Pre-compression text: `git show 0e870c555:.claude/rules/gotchas.md`.
>
> **Path-scoped siblings** (load when a matching file is read): `gotchas-{pulumi,dependencies,releases,fastify,prisma,auth0-e2e,worker-shell,hooks,ci-authoring,ci-merge,cloud-sessions,deploy,typecheck-build,metrics,ui}.md`. Where each lives: hooks and pre-commit → `hooks`; tsconfig, pre-push, CLI build → `typecheck-build`; merge, CI-run, baseline, lockfile traps → `ci-merge`; `gh` GraphQL blocked in cloud routines, auto-mode merge denial → `cloud-sessions`; Cloudflare, DigitalOcean, circuit breaker → `deploy`; worker Bash classifier, worktree reaping, zsh → `worker-shell`.
>
> **Adding entries:** after an autonomous loop, run `/idea-to-prod:knowledge-base`'s harvest (`kb.py harvest <main checkout root> --days N`; a worktree path finds no transcripts) to propose bullets for human review.

## Typecheck / build

- **Vitest does NOT typecheck**; run `pnpm typecheck` in each affected package before declaring done (after `pnpm bootstrap:worktree`, else workspace imports fail TS2307). #2 recurring CI failure. Details: `gotchas-typecheck-build.md`.
- Run `pnpm` from inside a package directory: turbo filter errors at the monorepo root for `test`/`typecheck`/`build`.
- Parallel `Bash` calls don't share `cd` state: use absolute paths or `pnpm --dir <abs-path>`.
- **Worktree agents must run `pnpm bootstrap:worktree` first** (frozen install + missing workspace `dist/`; no-op when done). `isolation: "worktree"` has no `node_modules`; #1 recurring CI failure.
- **Worktree-isolated subagents' Bash has an isolation classifier** rejecting heredocs, compound commands and ambiguous `git`/`gh`/`sed` forms: Write/Edit for file content, one simple command per call, absolute paths, `gh` with `--repo` (`gotchas-worker-shell.md`).

## CI / merge (cross-cutting)

- **GH Actions is paid; batch PRs, one commit per fix** (#10188): batch on a `--draft`, mark ready once, only after its `ci.yml` run exists (`gh run list --branch <b> --event pull_request`); a same-second ready call leaves `CI Gate` BLOCKED, fix via `update-branch` (#10282). One-push PRs open ready; never push to queued CI. Run `gh run list --limit 5` before claiming CI is broken.
- **Green-main policy:** no admin-merge through red. Main broken = top priority; emergency revert is the only exception.
- **`CI Gate` is the only required check on `main`; `main` is NOT `strict`**; a `BEHIND` PR is mergeable. Never read `fail=0 pend=0` as green without `CI Gate` = `SUCCESS`. Merge mechanics, `--auto`, token and `gate-missing` traps: `gotchas-ci-merge.md`.
- **Squash subject comes from the PR title, and a just-edited title may be missed.** Always `gh pr merge <N> --squash --subject "<subject> (#<N>)" --delete-branch`. Retitle when review changes a PR's mechanism. `gh pr edit` is broken here: use `gh api -X PATCH repos/.../pulls/<N> -f title=…`.
- **Worktree agent PRs may target the wrong base**: verify base is `main`; else close and recreate.
- **A stale primary checkout reads clean and plausible** (`git status` compares to its own old HEAD; once 417 commits behind). For what CI runs, use `git show origin/main:<path>` and warn dispatched reviewers (`.claude/memory/corrections/2026-09-21-stale-local-checkout-misread-source.md`).

## Shell (zsh)

- **Never use `status` as a shell variable name** (read-only in zsh). Use `run_state`, `http_code`, `phase`, `result`.

## Domain pointers

- Pulumi (`gotchas-pulumi.md`). Cross-cutting, kept here: **pin every tool a deploy workflow uses to an exact version, with a test** (`scripts/__tests__/pulumi-cli-pin.test.mjs`).
- Auth0 / E2E (`gotchas-auth0-e2e.md`). Cross-cutting, kept here: **`gh secret set NAME` without `--body` silently sets `""`**: always `--body "value"`.
- Dependencies (`gotchas-dependencies.md`), releases (`gotchas-releases.md`), Fastify (`gotchas-fastify.md`), Prisma (`gotchas-prisma.md`), metrics (`gotchas-metrics.md`), Cloud/CCR (`gotchas-cloud-sessions.md`), deploy (`gotchas-deploy.md`).
