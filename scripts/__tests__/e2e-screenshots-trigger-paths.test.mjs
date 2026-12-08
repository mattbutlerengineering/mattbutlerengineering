// #10009: e2e-screenshots.yml runs the whole hospitality suite unsharded on one
// runner, p50 34.8 min post-#11260, on every push to main under
// `apps/hospitality/**`. Measured 2026-12-08 over the 100 newest push
// dispatches (7.43 d): 7 of them carried no hospitality file other than a
// vitest test, and all 7 executed — 0.94 dispatches/day of a 34.8-minute job
// bought nothing, because the suite never loads one.
//
// Same reasoning as #11446's `scripts/e2e-changed-suites.mjs` narrowing, which
// this trigger does not share: a vitest test file is read by vitest alone (the
// app compiles through vite, which never bundles one), and markdown is never
// served, imported or executed. `ci.yml`'s Test jobs still run every one of
// those tests on every push, so the protection they are is untouched.
//
// The negated extensions are the ones that exist under `apps/hospitality` and
// that its `vitest.config.ts` collects: `src/**/*.test.{ts,tsx}` and
// `scripts/**/*.test.mjs`. There is no `.test.mts` file, so no pattern is
// written for one; a new extension over-fires, which is the safe direction.
//
// `apps/hospitality/e2e/**` is re-included LAST and so wins, because the
// Playwright specs this workflow executes and the vitest tests OF their
// fixtures both live there (#9834: narrowing a gate is the direction this one
// deliberately does not fail in).
//
// This file is also the compensating control for
// `scripts/check-workflow-paths-coverage.mjs`, which lists any workflow using a
// `!` pattern as "negation patterns are not modeled" and stops verifying its
// filter against its exercised surface.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { githubPathPatternToRegExp } from "../check-workflow-paths-coverage.mjs";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/e2e-screenshots.yml", import.meta.url), "utf8")
);
const paths = workflow.on.push.paths;

/** GitHub semantics: the LAST pattern that matches decides, negation included. */
function fires(path) {
  let out = false;
  for (const pattern of paths) {
    const negated = pattern.startsWith("!");
    if (githubPathPatternToRegExp(negated ? pattern.slice(1) : pattern).test(path)) out = !negated;
  }
  return out;
}

describe("e2e-screenshots.yml push paths (#10009)", () => {
  it("still fires on every hospitality file the suite actually loads", () => {
    for (const path of [
      "apps/hospitality/src/pages/TimelinePage.tsx",
      "apps/hospitality/src/utils/seating.ts",
      "apps/hospitality/src/components/ChatPanel/ChatPanel.module.css",
      "apps/hospitality/package.json",
      "apps/hospitality/playwright.config.ts",
      "apps/hospitality/public/favicon.svg",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("keeps the e2e/ carve-out, whatever a file under it is named", () => {
    for (const path of [
      "apps/hospitality/e2e/hospitality.spec.ts",
      "apps/hospitality/e2e/fixtures/seed.test.ts",
      "apps/hospitality/e2e/a11y.test.ts",
      "apps/hospitality/e2e/README.md",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("does not fire for a diff of vitest tests or markdown alone", () => {
    for (const path of [
      // The seven real dispatches this narrowing removes, by shape.
      "apps/hospitality/src/pages/TimelinePage.test.tsx",
      "apps/hospitality/src/components/availability/CompareServices.test.tsx",
      "apps/hospitality/src/components/LocalePicker/LocalePicker.test.tsx",
      "apps/hospitality/src/utils/seating.test.ts",
      "apps/hospitality/playwright-workers.test.ts",
      "apps/hospitality/scripts/check-chunk-coverage.test.mjs",
      "apps/hospitality/docs/RUNBOOK.md",
      "apps/hospitality/README.md",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("leaves every other tree outside the trigger", () => {
    for (const path of ["apps/marketing/src/pages/home.tsx", "packages/rialto/src/index.ts"]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("stays a push-to-main trigger with no pull_request arm (#8723)", () => {
    expect(workflow.on.push.branches).toEqual(["main"]);
    expect(workflow.on.pull_request).toBeUndefined();
  });
});
