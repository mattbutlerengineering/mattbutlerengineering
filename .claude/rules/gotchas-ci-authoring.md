---
paths:
  - ".github/**"
  - "scripts/**"
  - "turbo.json"
  - "plugins/acmm/**"
---

# Known gotchas: authoring CI workflows and gates

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **merge-queue auto-merge / tier-label race** (#5983, #6199): pinned by `merge-queue-tier-race.test.mjs`.
- **GitHub Actions' default shell has no `pipefail`** (`bash -e {0}`): any `run:` block whose exit code matters opens with `set -o pipefail` (#4505; reference: `preview-deploy.yml`). `check-pipe-to-shell-pipefail.mjs` covers only downloader-to-shell pipes.
- **A verify step that writes before it checks cannot fail.** llms `--check` compared against the file `pnpm regen` had just rewritten (the llms generator is since retired; `runCheck()` in `scripts/regen.mjs` is now a plain git-diff check, so it only sees drift already in the tree). When adding a "verify X is in sync" step, make it order-independent.
- **Node is pinned via `.nvmrc`** — `nvm use`; mismatched Node can drift generated artifacts in Integrity (#3570; matrix pinned by `ci-node-matrix.test.mjs`).
- **Architecture Audit builds only `pnpm build --filter @mbe/cli...`** — never bare `pnpm build`.
- **ACMM scanner checks existence, not contents** — audit substance separately.
- **Visual/E2E jobs must build the app's whole workspace closure, not just rialto** — `@mbe/types` and `@mbe/api-client` resolve `default` to `dist/` (#7042). Prefer `pnpm build --filter '<app>^...'`; pin the closure in a test (`^...` exits 0 having built nothing on an empty closure). Symptom misleads: `users-api never became healthy`; real `ERR_MODULE_NOT_FOUND` is lower in the log.
- **"Was this PR reverted" comes only from `findRevertPr()` + `classifyRevertState()`** in `scripts/revert-rca.mjs` — never a revert-sha passed at proposal time (#3590).
- **Rate sensors must scope to the branch and exclude `skipped`/`cancelled` from the denominator** (#4538, #4685, fixed #4687). Triage tell: a big negative `pass_rate_pct` with `failed: 0` is not a regression.
- **`main`-health watching is three explicit lists in `scheduled-workflow-health.mjs`** (`MAIN_PUSH_WORKFLOW_FILES`, `DEPLOY_WORKFLOW_FILES`, `findScheduledWorkflows()`; #7601, #8394, #8376): completeness pinned by `scheduled-workflow-health.test.mjs`. A missing `ci-fix: <workflow> has failed N consecutive runs` issue is not proof it is green.
- **A gate that grades the automation must not read a signal the automation itself emits.** The L6 human-touch-ratio gate counted the repo's own `Co-Authored-By: Claude` trailer as a human touch: 97.5% measured vs 5.0% once excluded (#5638). Predicate: `prHasHumanTouchedCommit()` in `plugins/acmm/scripts/pr-outcomes.js`.

## Moved from gotchas.md

- **No Playwright spec may be silently skipped by CI** (#3955, #8723): pinned by `apps/rialto-web/e2e/workflow-coverage.test.ts`.
- **Turbo's local cache must stay per-checkout** (#3786, #3593): pinned by `turbo-cache-dir.test.mjs`.
