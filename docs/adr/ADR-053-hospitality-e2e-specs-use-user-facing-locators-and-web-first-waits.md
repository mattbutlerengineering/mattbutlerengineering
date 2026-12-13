---
id: ADR-053
title: Hospitality E2E Specs Use User-Facing Locators and Web-First Waits
status: provisional
date: 2026-12-12
---

# ADR-053: Hospitality E2E Specs Use User-Facing Locators and Web-First Waits

Tracked in #11913. Source: [Playwright best practices](https://playwright.dev/docs/best-practices).

## Context

`apps/hospitality/e2e` has about 100 files. An audit on 2026-12-12 found:

- 46 `waitForTimeout` calls, which wait a fixed time instead of a condition.
- 23 `.locator()` calls with CSS selectors tied to DOM structure.
- 305 `exact: true` matches. One of them failed PR #11906: a `required` field's label carries a marker, so `getByLabel("Email", { exact: true })` matched nothing and the fill timed out.
- No `trace` setting, with `screenshot` and `video` off, so a CI failure leaves only error text.
- No lint rule for a missing `await` or for Playwright misuse.

Nothing checks these today, so each spec author decides alone.

## Decision

In `apps/hospitality/e2e/**`:

1. **Locators are user-facing:** `getByRole`, `getByLabel`, `getByText`, then `getByTestId`. CSS and XPath are a last resort and carry a comment saying why.
2. **Waits are web-first:** `await expect(locator).toBeVisible()` and the other auto-retrying assertions. No `waitForTimeout`. No `expect(await locator.isVisible()).toBe(true)`.
3. **`exact: true` only when two labels really collide.** A `required` field's label has a marker, so default substring matching is the norm for form fields.
4. **Each test is independent:** it sets up its own data or mock, and does not rely on another test's order.
5. **Outside services are stubbed** with `page.route`; specs never call a third-party site.
6. **Every `await` is present:** `@typescript-eslint/no-floating-promises` and `eslint-plugin-playwright` run on the spec files.
7. **CI keeps a trace on the first retry** (`trace: 'on-first-retry'`) and uploads it when a test fails. Videos and screenshots stay off.

Existing violations go in an allowlist that only shrinks, as in ADR-050. New code may not add to it.

## Consequences

- A fixed sleep cannot hide a race, so flake drops over time.
- A failed CI run gives a trace to open, not a guess.
- Rules 1 to 3 and 6 are enforceable by lint. Rules 4, 5 and 7 are review and config checks. Until the lint rule and allowlist land (#11913), this ADR is `provisional` and nothing enforces it.
- Burning down the allowlist costs many small PRs. The paid CI budget makes batching them necessary.

## Alternatives

- **Guidance only, no lint.** Rejected: ADR-050 shows rules without a check drift.
- **Ban `exact: true` outright.** Rejected: some labels do collide, such as "Table 1" and "Table 10".
- **Record traces on every run.** Rejected: Playwright advises against `trace: 'on'`, and it adds runtime and storage.
