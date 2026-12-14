---
id: ADR-060
title: React Hooks and Accessibility Lint Rules Are Errors, With Existing Debt Suppressed
status: active
date: 2026-12-13
---

# ADR-060: React Hooks and Accessibility Lint Rules Are Errors, With Existing Debt Suppressed

## Context

`packages/config/eslint/react.js` set three React Compiler rules to `warn`: `react-hooks/set-state-in-effect`, `react-hooks/purity` and `react-hooks/component-hook-factories`. The plugin's own recommended preset has them at `error`, so the repo had loosened them. Warnings are not read in CI, so new violations slipped in unseen. The `jsx-a11y` recommended rules are already errors; nothing pinned them. Tracker #12009, split from #12025.

## Decision

- The three rules above are `error` in the shared React config. The config comment links this ADR.
- Existing violations are recorded as ESLint bulk suppressions in the owning app's `eslint-suppressions.json` (per-file, per-rule counts), the mechanism [ADR-056](./ADR-056-e2e-specs-follow-playwright-best-practices-enforced-by-lint.md) set up. A new violation, or one more in a suppressed file, fails `pnpm lint`. Counts only shrink: after a fix run `pnpm exec eslint . --prune-suppressions`. Never use `--suppress-all` to get a new violation through.
- `scripts/__tests__/react-lint-rules.test.mjs` pins the levels: it fails if any listed rule is downgraded or removed, if any `jsx-a11y` recommended rule that is on stops being `error`, and if a fresh fixture file in `apps/hospitality` does not fail lint.
- Burn-down is filed as one issue per package with remaining suppressions; fixing violations is out of scope here.

## Consequences

- New hook purity and effect-state bugs fail at lint, not in review.
- The suppression file is a visible debt list.
- Any further relaxation of these rules needs a new ADR.

## Alternatives Considered

- Keep `warn`: rejected, nobody reads warnings and the count grew unnoticed.
- Fix every violation first: rejected, widens the change and blocks the ratchet.
- A custom allowlist JSON: rejected, ESLint bulk suppressions already track per-file counts and prune.

## See Also

- #12058, #12025, #12009, ADR-056 (#11938)
