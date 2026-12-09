// #10009: rialto-visual.yml runs `Visual Regression (Storybook)` (job p50
// ~150s) plus its publisher on every dispatch whose diff touches
// `packages/rialto/src/**`. A diff of rialto vitest tests alone un-skipped it,
// and the suite never loads one: it drives the BUILT Storybook through
// Playwright and compares pixels, and vite never bundles a test file. Root
// `turbo.json` says the same in machine-readable form -- its `build` task
// negates `src/**/*.test.ts` and `src/**/*.test.tsx` from its inputs.
//
// Measured 2026-12-09 by replaying the 200 newest dispatches of each arm
// through the repo's own `githubPathPatternToRegExp` with last-match-wins:
// 7 of 200 `push` (20.98 d) and 5 of 200 `pull_request` (10.38 d) removed,
// ZERO widened on either arm, 4 billed runner-min per removed run
// (`Visual Regression (Storybook)` ~150s + the publisher ~12s).
//
// Fourth and fifth copies of the same root cause: #11527 fixed
// `rialto-web-e2e.yml` and #11546 `preview-deploy.yml` with these two exact
// patterns, and #11496 / #11475 / #11446 fixed its hospitality-test twin.
// `ci.yml`'s `Test (Node 22, rest)` still runs every rialto vitest test on
// every push and pull request, so the protection they are is untouched.
//
// `packages/rialto/src/test/visual/**` is re-included AFTER the negations and
// so wins, because `packages/rialto/src/test/visual/visual.spec.ts` IS the
// suite this workflow executes and the vitest tests of its fixtures
// (`story-url.test.ts`, `noise-floor-coverage.test.ts`) live beside it
// (#9834). `.spec.ts` is never negated: one file carries that extension under
// `packages/rialto/src` and it is the suite itself.
//
// The negated extensions are the ones that exist: `git ls-files
// packages/rialto/src | grep -oE '\.(test|spec)\.[a-z]+$'` reads 104
// `.test.ts`, 185 `.test.tsx` and 1 `.spec.ts`. No pattern is written for a
// class that does not exist, because it buys nothing and a new extension then
// over-fires, which is the safe direction (#11475 review, #11546 rule 341).
//
// This file is also the compensating control for
// `scripts/check-workflow-paths-coverage.mjs`, which lists any workflow using
// a `!` pattern as "negation patterns are not modeled" and stops verifying its
// filter against its exercised surface.
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { githubPathPatternToRegExp } from "../check-workflow-paths-coverage.mjs";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/rialto-visual.yml", import.meta.url), "utf8")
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

const ARMS = [
  ["push", () => workflow.on.push.paths],
  ["pull_request", () => workflow.on.pull_request.paths],
];

describe.each(ARMS)("rialto-visual.yml %s paths (#10009)", (_arm, paths) => {
  const fires = (path) => firesFor(paths(), path);

  it("still fires on every rialto file the Storybook build renders", () => {
    for (const path of [
      "packages/rialto/src/index.ts",
      "packages/rialto/src/components/IconButton/IconButton.tsx",
      "packages/rialto/src/components/IconButton/IconButton.module.css",
      "packages/rialto/src/components/Button/Button.stories.tsx",
      "packages/rialto/src/tokens/colors.css",
      "packages/rialto/.storybook/preview.ts",
      "packages/rialto/playwright.visual.config.ts",
      "packages/rialto/package.json",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("keeps the src/test/visual carve-out, whatever a file under it is named", () => {
    for (const path of [
      "packages/rialto/src/test/visual/visual.spec.ts",
      "packages/rialto/src/test/visual/story-url.ts",
      "packages/rialto/src/test/visual/story-url.test.ts",
      "packages/rialto/src/test/visual/noise-floor-coverage.test.ts",
      "packages/rialto/src/test/visual/noise-floor-perturbation.css",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("does not fire for a diff of rialto vitest tests alone", () => {
    // The twelve real dispatches this narrowing removes, by shape.
    for (const path of [
      "packages/rialto/src/components/IconButton/IconButton.test.tsx",
      "packages/rialto/src/components/NavigationMenu/NavigationMenu.test.tsx",
      "packages/rialto/src/components/Alert/Alert.test.tsx",
      "packages/rialto/src/components/chat-element-catalog-metas.test.ts",
      "packages/rialto/src/test/motion/hud-no-matchmedia.test.tsx",
      "packages/rialto/src/showcase/App.test.tsx",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("leaves every other tree outside the trigger", () => {
    for (const path of [
      "apps/hospitality/src/pages/TimelinePage.tsx",
      "services/reservations/src/routes/booking.ts",
      "docs/features/ui-quality-loop/architecture.md",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });
});

describe("rialto-visual.yml trigger arms (#10009)", () => {
  it("keeps the two arms identical, so neither can drift from the other", () => {
    expect(workflow.on.push.paths).toEqual(workflow.on.pull_request.paths);
  });

  it("negates the vitest class before it re-includes the visual suite's own tree", () => {
    for (const [, paths] of ARMS) {
      const list = paths();
      const lastNegation = Math.max(
        list.indexOf("!packages/rialto/src/**/*.test.ts"),
        list.indexOf("!packages/rialto/src/**/*.test.tsx")
      );
      expect(lastNegation).toBeGreaterThan(list.indexOf("packages/rialto/src/**"));
      expect(list.indexOf("packages/rialto/src/test/visual/**")).toBeGreaterThan(lastNegation);
    }
  });
});
