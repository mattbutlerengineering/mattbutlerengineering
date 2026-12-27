# Turborepo Remote Cache

This document describes Turborepo caching for this repository.

## Overview

Turborepo caches task artifacts so repeated work can be skipped:

- **Faster CI builds**: Reuse results from earlier jobs/runs when inputs match
- **Shared local caching**: Developers can opt into Vercel Remote Cache for local-to-CI cache reuse
- **Reduced compute costs**: Less time running redundant builds

## CI caching (default)

CI does **not** use Vercel Remote Cache. Turbo caching in GitHub Actions is provided by [`rharkor/caching-for-turbo`](https://github.com/rharkor/caching-for-turbo), a local proxy backed by GitHub Actions cache.

- Workflow step: `uses: rharkor/caching-for-turbo@...` (pinned SHA) in jobs that run `turbo` tasks.
- It exports local proxy values (`TURBO_API`/`TURBO_TOKEN`/`TURBO_TEAM`, fixed non-secret values such as `turbogha` on `localhost`) for the rest of the job.
- No Vercel account or repository `TURBO_TOKEN` secret is required for CI caching.
- CI does not run `turbo login --token` or `turbo link --team`.

Source of truth: `.github/workflows/ci.yml` (see the "Cache for Turbo" step) and other workflow files that include the same action.

### The `.turbo/cache` snapshot

CI also carries `.turbo/cache` between jobs with `actions/cache` ([ADR-079](adr/ADR-079-turbo-ci-caching-change-detection-and-eviction.md)):

- In `ci.yml`, `prepare` is the only writer, and it saves only on `main`. It prunes the directory with `scripts/prune-turbo-cache.mjs` before saving.
- `static-checks`, `build` and the `test` legs use `actions/cache/restore` and never save.
- Every other workflow with a `pull_request` trigger (`adr-check`, `preview-deploy`, `revert-watchdog`, `rialto-web-e2e`, `pulumi-preview`) restores only, on `main` too. Pinned by `scripts/__tests__/turbo-cache-roles.test.mjs`.
- `apps-visual`, `deploy-static`, `e2e`, `e2e-screenshots`, `nightly-compliance` and `pulumi-up` have no `pull_request` trigger and still use `actions/cache`, so they can save. A run dispatched on a PR branch (`e2e`, `apps-visual`) saves under that branch.
- `pulumi-preview`, `lighthouse`, `storybook`, `mutation-testing` and `visual-noise-floor` start the remote cache proxy and restore the snapshot read-only, with the same two steps inline. They are not a local composite action because zizmor requires the `$/` form for one and actionlint 1.7.12 rejects that form.

App builds are replayed by turbo because their inputs are complete ([ADR-077](adr/ADR-077-turbo-cache-purity-and-task-input-correctness.md)). `build-storybook` inputs are not, so `storybook.yml` builds the deployed site off turbo.

## Local cache limits

`turbo.json` keeps the cache in each checkout (`cacheDir: ".turbo/cache"`, so Git worktrees do not share it) and bounds it with `cacheMaxAge: "14d"` and `cacheMaxSize: "2GB"`.

## Optional local Vercel Remote Cache

If you want local builds to read/write a Vercel Remote Cache, configure it explicitly on your machine. This is optional and separate from CI.

### Prerequisites

1. A Vercel account/team with Remote Cache access.
2. A Vercel API token with access to that team.

### Local setup

```bash
# Login to Vercel (interactive) or provide a token locally
npx turbo login

# Link this repo to your Vercel team
npx turbo link --team <your-team-slug>

# Verify remote caching is enabled
npx turbo remote cache status
```

To use a token non-interactively on your own machine, export `TURBO_TOKEN`/`TURBO_TEAM` in your shell session or local env tooling. Do not add these as CI requirements for this repo's default cache path.

## CI behavior

Without local Vercel setup:

- Local runs use Turborepo's local cache only.
- CI still uses `rharkor/caching-for-turbo` when the workflow includes that step.

With optional local Vercel Remote Cache configured:

- Local `turbo` runs can upload/download artifacts to Vercel Remote Cache.
- CI behavior is unchanged; CI continues to use the GitHub Actions cache proxy.

## Viewing local remote cache artifacts

When linked to Vercel Remote Cache locally:

```bash
# Check remote cache status
npx turbo remote cache status

# List cached artifacts
npx turbo remote cache ls
```

## Troubleshooting

### "Invalid token" errors (local Vercel setup)

1. Verify the token you provided to `turbo login` is valid.
2. Ensure the token has access to the selected team.
3. Re-run `npx turbo link --team <your-team-slug>`.

### Cache misses

Expected when:

- First run for a cache namespace
- Cache entries were evicted
- Task inputs/configuration changed

### Local cache conflicts

If local and remote caches conflict:

```bash
# Clear local turbo cache
rm -rf .turbo/cache
```
