// #10009: deploy-static.yml triggers on the bare prefixes `apps/marketing/**`,
// `apps/hospitality/**`, `apps/rialto-web/**` and `packages/rialto/**`, so a
// push to `main` whose only diff is Playwright specs or vitest tests started a
// runner, rebuilt an app and deployed a Worker byte-for-byte the one already
// live. Same root cause and same negated classes as #11546 on
// `preview-deploy.yml` (pinned by `preview-deploy-trigger-paths.test.mjs`) —
// a sixth, independent copy of that trigger list, in the workflow that deploys
// PRODUCTION rather than a preview.
//
// This workflow BUILDS AND DEPLOYS; it runs no tests. Re-verified against the
// built output 2026-12-19 first-hand rather than carried from #11546's note:
// deleting every file of the negated classes and rebuilding leaves `dist/`
// byte-identical (one sha256 over every non-map file, same file count)
//   - hospitality  185 e2e + 723 app tests + 330 rialto src tests deleted
//                  -> 52f787ce…a39578 over 290 files, unchanged
//   - rialto-web   same classes deleted
//                  -> f0bf8443…09ff9a over 469 files, unchanged
// `dist/` is vite's output; `tsc -b` in the app's `build` script emits no
// deploy artifact, which the identity above demonstrates (the second build ran
// `vite build` alone).
//
// Measured 2026-12-19 by replaying the 313 `push` dispatches in the 7 days to
// 2026-12-19 (6.98 d, 44.9 runs/day) against each run's head commit:
//   - 44 of 313 have an app/package-relevant diff that is ENTIRELY these
//     classes (30 specs alone, 12 app vitest tests alone, 2 mixed)
//   - those runs bill 5.00 billed min/run, 19 of 19 priced (Detect Changes 7-14s
//     + one Deploy 76-103s + Post-Deploy Verification 2-5s + Report Deploy
//     Health 6-11s), so 6.30 runs/day × 5.00 = 31.5 billed min/day
// Spread over the whole window, so this is a rate and not one burst.
//
// A WIDER negation was measured on the same sample and deliberately NOT taken:
// `packages/*/src/**/*.test.ts(x)` beyond rialto removes 0 further runs of 313,
// so it buys nothing while widening what a new extension can un-fire.
//
// No protection is dropped. `ci.yml` runs `pnpm turbo run lint typecheck`
// unconditionally on every push and turbo's typecheck inputs cover `src/**` and
// `e2e/**`, so a type error in either class still fails CI on the same inputs.
// The specs still execute where they always did: hospitality in `e2e.yml` and
// `e2e-screenshots.yml`, rialto-web in `rialto-web-e2e.yml`, marketing in
// `apps-visual.yml`. deploy-static has never run one. `report-health`'s KV
// write is unaffected: on a run it no longer starts there is no deploy to
// report, exactly as its own `deploy_result=skipped` arm already no-ops.
//
// This file is also the compensating control for
// `scripts/check-workflow-paths-coverage.mjs`, which stops verifying a filter
// against its exercised surface once the filter uses a `!` pattern.
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { githubPathPatternToRegExp } from "../check-workflow-paths-coverage.mjs";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/deploy-static.yml", import.meta.url), "utf8")
);

/** GitHub semantics: the LAST pattern that matches decides, negation included. */
function firesFor(paths, path) {
  let out = false;
  for (const pattern of paths) {
    const negated = pattern.startsWith("!");
    if (githubPathPatternToRegExp(negated ? pattern.slice(1) : pattern).test(path)) out = !negated;
  }
  return out;
}

const NEGATIONS = [
  "!apps/**/e2e/**",
  "!apps/**/*.test.ts",
  "!apps/**/*.test.tsx",
  "!packages/rialto/src/**/*.test.ts",
  "!packages/rialto/src/**/*.test.tsx",
];

const paths = () => workflow.on.push.paths;
const fires = (path) => firesFor(paths(), path);

describe("deploy-static.yml push paths (#10009)", () => {
  it("still fires on every app source file that changes a deployed site", () => {
    for (const path of [
      "apps/hospitality/src/pages/TimelinePage.tsx",
      "apps/hospitality/src/App.tsx",
      "apps/hospitality/index.html",
      "apps/hospitality/vite.config.ts",
      "apps/hospitality/package.json",
      "apps/marketing/src/pages/HomePage.tsx",
      "apps/marketing/src/styles/global.css",
      "apps/rialto-web/src/pages/examples/CheckoutExamplePage.tsx",
      "apps/rialto-web/src/data/page-registry.ts",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("still fires on every workspace package the three apps bundle", () => {
    for (const path of [
      "packages/rialto/src/components/IconButton/IconButton.tsx",
      "packages/rialto/src/tokens/motion.ts",
      "packages/rialto/package.json",
      // A helper under src/test that is NOT a test file: the build can reach it.
      "packages/rialto/src/test/contrast.ts",
      "packages/rialto-catalog/src/index.ts",
      "packages/auth/src/index.ts",
      "packages/api-client/src/index.ts",
      "packages/types/src/index.ts",
      "packages/cancellation-policy/src/index.ts",
      "packages/availability/src/index.ts",
      "packages/sentry/src/index.ts",
      "packages/site-nav/src/index.ts",
      "scripts/ui-quality/derive-path.mjs",
      ".github/workflows/deploy-static.yml",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("does not fire for a diff of Playwright specs alone", () => {
    for (const path of [
      "apps/hospitality/e2e/auth.spec.ts",
      "apps/hospitality/e2e/availability-close-section.spec.ts",
      "apps/hospitality/e2e/fixtures/venue.ts",
      "apps/hospitality/e2e/workflow-coverage.test.ts",
      "apps/marketing/e2e/screenshots/home.png",
      "apps/rialto-web/e2e/visual.spec.ts",
      "apps/rialto-web/e2e/csp.spec.ts",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("does not fire for a diff of vitest tests alone", () => {
    for (const path of [
      "apps/hospitality/src/App.test.tsx",
      "apps/hospitality/src/pages/AvailabilityPage.test.tsx",
      "apps/hospitality/src/lib/service-day.test.ts",
      "apps/marketing/src/pages/HomePage.test.tsx",
      "apps/rialto-web/src/routes.test.tsx",
      "apps/rialto-web/src/components/CookieConsent/CookieConsent.test.tsx",
      "packages/rialto/src/components/IconButton/IconButton.test.tsx",
      "packages/rialto/src/test/token-contrast.test.ts",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("still fires on the classes left deliberately un-negated", () => {
    for (const path of [
      // Measured at 0 of 313 replayed dispatches, so a pattern buys nothing
      // while a new extension would then over-fire — the unsafe direction.
      "apps/hospitality/docs/ARCHITECTURE.md",
      "apps/rialto-web/README.md",
      "packages/rialto-catalog/src/generated-schemas.ts",
      "packages/types/src/booking.test.ts",
      // Not under apps/**: rialto's own stories and visual spec.
      "packages/rialto/src/components/Alert/Alert.stories.tsx",
      "packages/rialto/src/test/visual/visual.spec.ts",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("leaves every tree the three apps do not bundle outside the trigger", () => {
    for (const path of [
      "services/reservations/src/routes/booking.ts",
      "apps/gen/src/index.ts",
      "scripts/dev-speed-report.mjs",
      "docs/features/availability-hub/architecture.md",
      ".github/workflows/ci.yml",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("carries every negation after the include it overrides, so it wins", () => {
    const list = paths();
    const lastInclude = Math.max(
      ...list.map((p, i) => (p.startsWith("!") ? -1 : i)).filter((i) => i >= 0)
    );
    for (const negation of NEGATIONS) {
      expect(list, negation).toContain(negation);
      expect(list.indexOf(negation), negation).toBeGreaterThan(lastInclude);
    }
  });

  it("spells out both test extensions, because `**.test.ts` misses `.test.tsx`", () => {
    for (const prefix of ["apps/**", "packages/rialto/src/**"]) {
      expect(paths()).toContain(`!${prefix}/*.test.ts`);
      expect(paths()).toContain(`!${prefix}/*.test.tsx`);
    }
  });

  it("keeps workflow_dispatch, so a manual redeploy still deploys all three apps", () => {
    expect(Object.keys(workflow.on)).toContain("workflow_dispatch");
  });
});
