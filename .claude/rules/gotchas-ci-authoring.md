---
paths:
  - ".github/**"
  - "scripts/**"
  - "turbo.json"
  - "plugins/acmm/**"
---

# Known gotchas: authoring CI workflows and gates

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **`merge-queue.yml` must never enable auto-merge before a `tier:*` label lands, and disables only on an explicit `needs-review`** (#5983, #6199). `decideAutoMergeAction` in `scripts/merge-queue-eligibility.mjs` fails closed; pinned by `merge-queue-tier-race.test.mjs`.
- **GitHub Actions' default shell has no `pipefail`** (`bash -e {0}`) — `check | tee log` reports `tee`'s status. Any `run:` block whose exit code matters opens with `set -o pipefail` (#4505; reference: `preview-deploy.yml`).
- **A verify step that writes before it checks cannot fail.** llms `--check` compared against the file `pnpm regen` had just rewritten (the llms generator is since retired; `runCheck()` in `scripts/regen.mjs` is now a plain git-diff check, so it only sees drift already in the tree). When adding a "verify X is in sync" step, make it order-independent.
- **Node 22 is pinned via `.nvmrc`** — `nvm use`; mismatched Node can drift generated artifacts in Integrity. Node 20 was retired (#3570); never re-add a matrix that diverges by `github.event_name`.
- **Architecture Audit builds only `pnpm build --filter @mbe/cli...`** — never bare `pnpm build`.
- **ACMM scanner checks existence, not contents** — audit substance separately.
- **Visual/E2E jobs must build the app's whole workspace closure, not just rialto** — `@mbe/types` and `@mbe/api-client` resolve `default` to `dist/` (#7042). Prefer `pnpm build --filter '<app>^...'`; pin the closure in a test (`^...` exits 0 having built nothing on an empty closure). Symptom misleads: `users-api never became healthy`; real `ERR_MODULE_NOT_FOUND` is lower in the log.
- **"Was this PR reverted" comes only from `findRevertPr()` + `classifyRevertState()`** in `scripts/revert-rca.mjs` — never a revert-sha passed at proposal time (#3590).
- **Rate sensors must scope to the branch and exclude `skipped`/`cancelled` from the denominator** (#4538, #4685, fixed #4687). Triage tell: a big negative `pass_rate_pct` with `failed: 0` is not a regression.
- **`main`-health watching is three explicit lists in `scheduled-workflow-health.mjs`; both the push and deploy arms are pinned for completeness.** `MAIN_PUSH_WORKFLOW_FILES`, `DEPLOY_WORKFLOW_FILES`, `findScheduledWorkflows()`. One in none stays red unseen (`rialto-web-e2e.yml`, 28 runs, #7601). A push-to-main workflow must be watched or given a reason in `MAIN_PUSH_WATCH_EXEMPT_FILES` (`findUnwatchedMainPushWorkflows()`); a workflow that performs a deploy likewise in `DEPLOY_WATCH_EXEMPT_FILES` (`findUnwatchedDeployWorkflows()`, #8394). Deploy membership is content-based (the deploy _command_), not trigger-based. Renamed entries: pinned by the real-repo existence tests. A timed-out run is `cancelled`, counted only for `CANCELLED_IS_FAILURE_WORKFLOW_FILES` (#8376). A missing `ci-fix: <workflow> has failed N consecutive runs` issue is not proof it is green.
- **A gate that grades the automation must not read a signal the automation itself emits.** The L6 human-touch-ratio gate counted the repo's own `Co-Authored-By: Claude` trailer as a human touch: 97.5% measured vs 5.0% once excluded (#5638). Predicate: `prHasHumanTouchedCommit()` in `plugins/acmm/scripts/pr-outcomes.js`.

## Moved from gotchas.md

- **No Playwright spec may be silently skipped by CI** (#3955). `rialto-web-e2e.yml` computes its functional list (all `e2e/*.spec.ts` but visual + csp; fails if empty) instead of naming specs (#8723); pinned by `apps/rialto-web/e2e/workflow-coverage.test.ts`. A workflow naming specs must list all.
- **Turbo's local cache must stay per-checkout** — keep `"cacheDir": ".turbo/cache"` in `turbo.json`, or worktrees replay each other's build output (#3786, #3593).
