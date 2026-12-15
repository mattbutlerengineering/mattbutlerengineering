---
id: ADR-067
title: Type-Aware Promise Lint Rules Are Errors in the Base Preset, With Existing Debt Suppressed
status: active
date: 2026-12-14
---

# ADR-067: Type-Aware Promise Lint Rules Are Errors in the Base Preset, With Existing Debt Suppressed

## Context

`@typescript-eslint/no-floating-promises` and `no-misused-promises` were on only for the `node` preset (services and node packages) and hospitality `e2e/**`. Packages on the `base` and `react` presets had no type-aware rule, so an unawaited promise or an async function passed where a void callback is expected failed silently at runtime and passed lint. The typescript-practices evaluation (`docs/evaluations/2026-12-13-typescript-practices.md`) listed this as the first gap. Tracker #12026, split into #12074.

The issue reserved ADR-060 for this decision. ADR-060 was taken on main by the React hooks and a11y lint ADR, and ADR-061 to ADR-065 are taken too, so this is the next free number, ADR-067.

## Decision

- Both rules are `error` in `packages/config/eslint/base.js` for `**/src/**/*.ts` (generated code excluded), parsed with `parserOptions.projectService`. The `node` and `react` presets extend `base`, so every package and service gets them. The config comment links this ADR.
- Existing violations are recorded as ESLint bulk suppressions in the owning package's `eslint-suppressions.json` (per-file, per-rule counts), the mechanism [ADR-056](./ADR-056-e2e-specs-follow-playwright-best-practices-enforced-by-lint.md) set up and [ADR-060](./ADR-060-react-hooks-and-a11y-lint-rules-are-errors-with-suppressed-debt.md) reused. A new violation, or one more in a suppressed file, fails `pnpm lint`. Counts only shrink: after a fix run `pnpm exec eslint . --prune-suppressions`. Never use `--suppress-all` to get a new violation through.
- `scripts/__tests__/typescript-lint-rules.test.mjs` pins the levels (fails if a rule is downgraded or removed, or the project service is dropped), and lints a fixture in a real package: a fresh floating promise fails, and so does one beyond the recorded count in a suppressed file.
- Burn-down is one issue per package with remaining suppressions. Fixing violations is out of scope here.

## Escape hatches

`scripts/check-ts-escape-hatches.mjs` (#12075, in `pnpm repo-audit`) is a per-file ratchet on `@ts-ignore`, `@ts-expect-error` with no description, `as any` and `: any` in production code under `services/*/src`, `packages/*/src` and `apps/*/src` (tests and `.d.ts` excluded). The issue also reserved ADR-060 for this; it extends this ADR instead, as one type-safety decision.

- Recorded debt lives in `scripts/ts-escape-hatches-allowlist.json` (per file, per kind, count). A new escape hatch in a clean file, or one beyond the recorded count, fails with file, line and kind.
- Counts only shrink. The check also fails when a count fell below its record; `node scripts/check-ts-escape-hatches.mjs --update` rewrites the list and prints the delta, and refuses to grow an existing list.
- A scan of zero files fails, so a moved directory cannot pass vacuously.
- It runs next to, not instead of, the global `anyType` count in `metrics/ai-antipattern-baselines.json`.
- Burn-down of existing entries is out of scope; a described `@ts-expect-error` stays allowed.

## Consequences

- New floating and misused promises fail at lint, not in review or production.
- Type-aware lint costs extra wall time in packages that had none; the PR records before and after.
- Any further relaxation of these rules needs a new ADR.

## Alternatives Considered

- Keep the rules in the node preset only: rejected, the frontend and shared packages are where the gap is.
- Enable `recommendedTypeChecked` wholesale: rejected, it widens the change far past two rules; other type-aware rules get their own ratchet.
- Fix every violation first: rejected, widens the change and blocks the ratchet.
- A custom allowlist JSON: rejected, ESLint bulk suppressions already track per-file counts and prune.

## See Also

- #12074, #12026, #12073, ADR-056 (#11938), ADR-060
