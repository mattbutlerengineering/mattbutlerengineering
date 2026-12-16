---
id: ADR-056
title: E2E Specs Follow Playwright Best Practices, Enforced by Lint
status: active
date: 2026-12-13
---

# ADR-056: E2E Specs Follow Playwright Best Practices, Enforced by Lint

## Context

[Playwright best practices](https://playwright.dev/docs/best-practices) were applied by memory in `apps/hospitality/e2e`. The audit in #11913 found 46 fixed sleeps, 23 CSS locators, 305 `exact: true` matches (one broke PR #11906) and no trace on CI failure. Rules that live in a reviewer's head drift.

## Decision

Spec rules are lint rules, pinned by `apps/hospitality/playwright-rules.test.ts`:

- No `waitForTimeout`: use web-first assertions (`playwright/no-wait-for-timeout`). A negative assertion ("nothing took focus") first awaits the response or visible outcome that starts the reaction, then `waitForPageIdle` (`e2e/pages/page-idle.ts`: frames with no DOM change or finite animation). A timer longer than that window runs on `page.clock`.
- User-facing locators (`getByRole`, `getByLabel`, `getByText`, `getByTestId`) over CSS/XPath (`playwright/no-raw-locators`).
- No `networkidle`, no `not.toBeVisible()` where `toBeHidden()` fits, no `page.pause()`, no focused or skipped tests, valid `expect` calls.
- Every Playwright promise is awaited (`playwright/missing-playwright-await`, `@typescript-eslint/no-floating-promises`).
- `trace: "retain-on-failure"` in `playwright.config.ts`. Retries are 0, so `on-first-retry` would record nothing; a failing test leaves a trace in `e2e/test-results/`, which `.github/workflows/e2e.yml` uploads on failure (`Upload failure artifacts`).
- Page objects (Owner decision, 2026-12-13): one class per page or flow under `apps/hospitality/e2e/pages/` holds the locators and actions (sign in, submit the event request). Specs call them and keep their own assertions. Add or extend one when a spec's `waitForTimeout` or CSS locators are burned down, and move the per-spec copies of a flow into it.

Existing violations are recorded as ESLint bulk suppressions in `apps/hospitality/eslint-suppressions.json`: per-file, per-rule counts. A new violation, or one more in a file, fails `pnpm lint`. After fixing some, run `pnpm exec eslint e2e/ --prune-suppressions` so the count only shrinks; never regenerate with `--suppress-all` to make a new violation pass.

`exact: true` is not linted: it is right when a substring really collides and wrong when a `required` marker is in the label. Review it per spec rather than ban it.

## Consequences

- New specs cannot add sleeps or CSS locators; old ones are burned down file by file.
- The suppression file is a visible debt list.
- Type-aware lint of `e2e/` adds a few seconds to `pnpm lint`.

## Alternatives Considered

- Fix all existing violations at once: rejected, specs need the real backend and Auth0 to verify.
- A custom allowlist JSON like `design-consistency-allowlist.json`: ESLint bulk suppressions already give per-file counts and prune support.

## See Also

- #11913, #11906
