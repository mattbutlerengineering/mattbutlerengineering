// #10009: rialto-web-e2e.yml runs `Functional (rialto-web)` (job mean 412 s) and
// `Visual Regression (rialto-web)` (mean 217 s) plus a publisher on every
// dispatch whose diff touches `packages/rialto/src/**`. A diff of rialto's
// vitest tests alone un-skipped all of it, and neither suite can read one: both
// drive the BUILT rialto-web app through Playwright, and rialto's library build
// takes explicit entries (`viteEntryMap()` over `src/components/<Name>/index.ts`
// plus the root barrels), so no test module is ever an entry.
//
// Verified against the built output 2026-12-09, not argued: after
// `pnpm --dir packages/rialto build`, `dist/` holds no `*test*` artifact, no
// dist module imports a `.test` module, and a string unique to
// `IconButton.test.tsx` / `Alert.test.tsx` appears in 0 dist files.
//
// Measured 2026-12-09 by replaying the 150 newest dispatches of each arm
// through the current and the shipped pattern lists, using this repo's own
// `githubPathPatternToRegExp` with last-match-wins: 6 of 150 `pull_request`
// (9.90 d) and 6 of 150 `push` (15.39 d) removed, ZERO widened on either arm.
// Priced at the removed runs' real job durations rather than a median: 149
// billed minutes over those 12 runs = 12.4 billed min/day (10.7 wall min/day).
// The twelve sit on four separate days (11-26, 11-28, 12-05, 12-06), so this is
// a rate and not one burst.
//
// Same root cause as #11496 (`apps-visual.yml`), #11475
// (`e2e-screenshots.yml`) and #11446 (`scripts/e2e-changed-suites.mjs`), none of
// which this workflow shares — it is a fourth, independent copy of the same
// bare-prefix trigger. `ci.yml`'s `Test (Node 22, rest)` still runs every one of
// those rialto tests on every push, so the protection they are is untouched.
//
// The negated extensions are exactly the class rialto's own `vitest.config.ts`
// collects under `src` (`src/**/*.test.{ts,tsx}`), and exactly the extensions
// the tree holds there: 104 `.test.ts` and 185 `.test.tsx`. No pattern is
// written for the single `src/test/visual/visual.spec.ts`, nor for the 113
// `*.stories.tsx`: the replay found their only dispatches were one PR inside one
// burst, and a pattern for a class with no measured traffic buys nothing while a
// new extension then over-fires, which is the safe direction (#11475 review).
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
  readFileSync(new URL("../../.github/workflows/rialto-web-e2e.yml", import.meta.url), "utf8")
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

const NEGATIONS = ["!packages/rialto/src/**/*.test.ts", "!packages/rialto/src/**/*.test.tsx"];

const ARMS = [
  ["push", () => workflow.on.push.paths],
  ["pull_request", () => workflow.on.pull_request.paths],
];

describe.each(ARMS)("rialto-web-e2e.yml %s paths (#10009)", (_arm, paths) => {
  const fires = (path) => firesFor(paths(), path);

  it("still fires on every rialto source file the suites render", () => {
    for (const path of [
      "packages/rialto/src/components/IconButton/IconButton.tsx",
      "packages/rialto/src/components/Alert/index.ts",
      "packages/rialto/src/components/NavigationMenu/NavigationMenu.module.css",
      "packages/rialto/src/tokens/motion.ts",
      "packages/rialto/src/lib-entry.ts",
      // Not a test file, despite living under src/test: a helper the suites'
      // dependency graph can reach.
      "packages/rialto/src/test/contrast.ts",
      "packages/rialto/src/test/match-media.ts",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("still fires on rialto-web's own app and e2e trees, which ARE the suites", () => {
    for (const path of [
      "apps/rialto-web/src/pages/examples/CheckoutExamplePage.tsx",
      "apps/rialto-web/e2e/visual.spec.ts",
      "apps/rialto-web/e2e/csp.spec.ts",
      "apps/rialto-web/e2e/workflow-coverage.test.ts",
      "apps/rialto-web/playwright.config.ts",
      "apps/rialto-web/package.json",
      // Deliberately still fires: the replay found rialto-web's own src tests
      // removed only four dispatches, all of ONE file inside one 1.3 h burst,
      // so there is no rate there to take (#11475's burst lesson).
      "apps/rialto-web/src/pages/examples/CheckoutExamplePage.test.tsx",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("still fires on the CSP policy the csp.spec.ts steps exist to guard", () => {
    for (const path of ["infrastructure/worker/csp.js", "infrastructure/worker/index.js"]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("does not fire for a diff of rialto vitest tests alone", () => {
    for (const path of [
      // The twelve real dispatches this narrowing removes, by shape.
      "packages/rialto/src/components/IconButton/IconButton.test.tsx",
      "packages/rialto/src/components/NavigationMenu/NavigationMenu.test.tsx",
      "packages/rialto/src/components/Alert/Alert.test.tsx",
      "packages/rialto/src/components/chat-element-catalog-metas.test.ts",
      "packages/rialto/src/test/motion/hud-no-matchmedia.test.tsx",
      "packages/rialto/src/test/token-contrast.test.ts",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("still fires on the classes left deliberately un-negated", () => {
    for (const path of [
      // One file, no measured dispatch of its own: rialto-visual.yml owns it.
      "packages/rialto/src/test/visual/visual.spec.ts",
      // 113 files, whose only removals were one PR in one burst.
      "packages/rialto/src/components/Alert/Alert.stories.tsx",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("leaves every other tree outside the trigger", () => {
    for (const path of [
      "services/reservations/src/routes/booking.ts",
      "apps/hospitality/src/pages/TimelinePage.tsx",
      // rialto's manifest is outside src/ and was never a trigger.
      "packages/rialto/package.json",
      "packages/rialto/.storybook/main.ts",
      "docs/features/availability-hub/architecture.md",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("carries the negations after the include they override, so they win", () => {
    const list = paths();
    for (const negation of NEGATIONS) {
      expect(list, negation).toContain(negation);
      expect(list.indexOf(negation)).toBeGreaterThan(list.indexOf("packages/rialto/src/**"));
    }
  });
});

describe("rialto-web-e2e.yml trigger arms (#10009)", () => {
  it("narrows both arms identically, so neither can drift from the other", () => {
    for (const negation of NEGATIONS) {
      expect(workflow.on.push.paths).toContain(negation);
      expect(workflow.on.pull_request.paths).toContain(negation);
    }
  });

  it("keeps the pull_request-only paths the publisher needs", () => {
    for (const path of [
      "scripts/publish-visual-diffs.mjs",
      "scripts/visual-baselines.mjs",
      ".github/workflows/rialto-web-e2e.yml",
    ]) {
      expect(firesFor(workflow.on.pull_request.paths, path), path).toBe(true);
      expect(firesFor(workflow.on.push.paths, path), path).toBe(false);
    }
  });

  it("publishes baselines only from main", () => {
    expect(workflow.on.push.branches).toEqual(["main"]);
  });
});
