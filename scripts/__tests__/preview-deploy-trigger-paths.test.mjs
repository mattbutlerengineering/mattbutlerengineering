// #10009: preview-deploy.yml triggers on the bare prefixes `apps/**`,
// `packages/rialto/**` and `packages/rialto-catalog/**`, so a diff of nothing
// but Playwright specs or vitest tests started a runner, built an app and
// deployed a preview Worker that is byte-for-byte the one already there.
//
// This workflow BUILDS AND DEPLOYS; it runs no tests. Verified against the
// built output 2026-12-09 rather than argued: for each of the three apps it
// deploys, deleting every file of the negated classes and rebuilding leaves
// `dist/` byte-identical (same sha256 over all non-map files, same file count)
//   - hospitality  840 files deleted -> identical (266 files)
//   - marketing    380 files deleted -> identical (65 files)
//   - rialto-web   105 e2e files     -> identical (414 files)
//                  115 src tests     -> identical (414 files)
//
// Measured 2026-12-09 by replaying the 900 newest `pull_request` dispatches
// (898 evaluated, 10.47 d, 86.0 runs/day) through this repo's own
// `githubPathPatternToRegExp` with last-match-wins. Each class on the same
// sample, priced at the removed runs' real job durations:
//   - e2e specs          132 removed, 0 widened, 73 deploys, 367 billed min
//                        => 35.1 billed min/day, on 11 of 11 days
//   - vitest tests        37 removed, 0 widened, 19 deploys, 115 billed min
//                        => 11.0 billed min/day, on 6 days
//   - both               173 removed, 0 widened, 94 deploys, 492 billed min
//                        => 47.0 billed min/day (21.4 wall), on 11 of 11 days
// Spread over every day of the window, so this is a rate and not one burst
// (the burst lesson of #11475/#11496).
//
// `apps/**/*.md` was measured on the same sample and is DELIBERATELY NOT
// negated: 0 of 898 dispatches, so a pattern for it buys nothing while a new
// extension then over-fires, which is the safe direction.
//
// Same root cause as #11527 (`rialto-web-e2e.yml`), #11496 (`apps-visual.yml`),
// #11475 (`e2e-screenshots.yml`) and #11446 (`scripts/e2e-changed-suites.mjs`),
// none of whose trigger lists this workflow shares — a fifth, independent copy.
//
// No protection is dropped. `ci.yml` runs `pnpm turbo run lint typecheck`
// unconditionally on every push, and turbo's `typecheck` inputs include both
// `src/**` and `e2e/**`, so a type error in either class still fails CI on the
// same inputs. The specs themselves still execute where they always did:
// hospitality in `e2e.yml`, rialto-web in `rialto-web-e2e.yml`, marketing in
// `apps-visual.yml` / `e2e-screenshots.yml`. preview-deploy never ran one.
//
// This file is also the compensating control for
// `scripts/check-workflow-paths-coverage.mjs`, which stops verifying a filter
// against its exercised surface once the filter uses a `!` pattern and lists it
// as "negation patterns are not modeled" (exit stays 0).
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { githubPathPatternToRegExp } from "../check-workflow-paths-coverage.mjs";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/preview-deploy.yml", import.meta.url), "utf8")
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

const INCLUDES = ["apps/**", "packages/rialto/**", "packages/rialto-catalog/**"];

const paths = () => workflow.on.pull_request.paths;
const fires = (path) => firesFor(paths(), path);

describe("preview-deploy.yml pull_request paths (#10009)", () => {
  it("still fires on every app source file that changes a built preview", () => {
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

  it("still fires on the rialto packages the apps bundle", () => {
    for (const path of [
      "packages/rialto/src/components/IconButton/IconButton.tsx",
      "packages/rialto/src/components/Alert/index.ts",
      "packages/rialto/src/tokens/motion.ts",
      "packages/rialto/package.json",
      "packages/rialto/.storybook/main.ts",
      "packages/rialto-catalog/src/index.ts",
      // A helper under src/test that is NOT a test file: the build can reach it.
      "packages/rialto/src/test/contrast.ts",
      "packages/rialto/src/test/match-media.ts",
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
      "apps/gen/e2e/smoke.spec.ts",
      "apps/shell/e2e/shell.spec.ts",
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
      "apps/rialto-web/src/data/page-registry.test.ts",
      "apps/rialto-web/src/components/CookieConsent/CookieConsent.test.tsx",
      "packages/rialto/src/components/IconButton/IconButton.test.tsx",
      "packages/rialto/src/components/Alert/Alert.test.tsx",
      "packages/rialto/src/test/token-contrast.test.ts",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("still fires on the classes left deliberately un-negated", () => {
    for (const path of [
      // 0 of 898 replayed dispatches: no rate to take, and a pattern here
      // would only risk over-firing on a new extension.
      "apps/hospitality/docs/ARCHITECTURE.md",
      "apps/rialto-web/README.md",
      // rialto-catalog has no negation of its own.
      "packages/rialto-catalog/src/generated-schemas.ts",
      // Not under apps/**: rialto's own stories and visual spec.
      "packages/rialto/src/components/Alert/Alert.stories.tsx",
      "packages/rialto/src/test/visual/visual.spec.ts",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("leaves every other tree outside the trigger", () => {
    for (const path of [
      "services/reservations/src/routes/booking.ts",
      "packages/types/src/index.ts",
      "scripts/dev-speed-report.mjs",
      "docs/features/availability-hub/architecture.md",
      ".github/workflows/preview-deploy.yml",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("carries every negation after the include it overrides, so it wins", () => {
    const list = paths();
    const lastInclude = Math.max(...INCLUDES.map((i) => list.indexOf(i)));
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

  it("keeps the closed event, so a deployed preview is still torn down", () => {
    expect(workflow.on.pull_request.types).toEqual(["closed"]);
  });

  it("defers preview deploys to workflow_dispatch while keeping pull_request closed cleanup", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["pull_request", "workflow_dispatch"]);
    expect(workflow.on.workflow_dispatch.inputs).toMatchObject({
      pr_number: { required: false, type: "string", default: "" },
      head_sha: { required: false, type: "string", default: "" },
    });
  });
});
