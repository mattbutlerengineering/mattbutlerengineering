// #10009: apps-visual.yml runs `Visual Regression (hospitality)` (job p50 207s,
// tail to 860s) plus its publisher on every dispatch whose diff touches
// `apps/hospitality/**`. A diff of vitest tests alone un-skipped it, and the
// suite never loads one: it drives the built app through Playwright and
// compares pixels.
//
// Measured 2026-12-08 by replaying the 100 newest dispatches of each arm
// through the current and the shipped pattern lists: 7 of 100 `pull_request`
// (1.3 d) and 6 of 100 `push` (2.6 d) removed, 40.0 runner-min/day in all,
// ZERO widened on either arm.
//
// Same reasoning as #11475's `e2e-screenshots.yml` narrowing and #11446's
// `scripts/e2e-changed-suites.mjs` narrowing, neither of which this workflow
// shares: a vitest test file is read by vitest alone — the app compiles through
// vite, which never bundles one — so it cannot move a pixel. `ci.yml`'s
// `Test (Node 22, hospitality)` job still runs every one of those tests on
// every push, so the protection they are is untouched.
//
// The negated extensions are the ones that exist under `apps/hospitality` and
// that its `vitest.config.ts` collects: `src/**/*.test.{ts,tsx}` plus the
// `scripts/**/*.test.mjs` and root `*.test.ts` files. `git ls-files
// apps/hospitality | grep -oE '\.(test|spec)\.[a-z]+$'` reads 294 `.test.ts`,
// 343 `.test.tsx`, 4 `.test.mjs`, 78 `.spec.ts` (Playwright, under `e2e/`) and
// one `.test.json` fixture. No pattern is written for `.test.mts` or
// `.test.json`, because a file class that does not exist buys nothing and a new
// extension then over-fires, which is the safe direction (#11475 review).
//
// `apps/hospitality/e2e/**` is re-included after the negations and so wins,
// because `apps/hospitality/e2e/visual.spec.ts` IS the suite this workflow
// executes and the vitest tests OF its fixtures live beside it (#9834).
// Marketing is deliberately NOT narrowed: the same replay read its selections
// 52 → 52, so there is no saving to take there.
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
  readFileSync(new URL("../../.github/workflows/apps-visual.yml", import.meta.url), "utf8")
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

describe.each(ARMS)("apps-visual.yml %s paths (#10009)", (_arm, paths) => {
  const fires = (path) => firesFor(paths(), path);

  it("still fires on every hospitality file the visual suite can render", () => {
    for (const path of [
      "apps/hospitality/src/pages/TimelinePage.tsx",
      "apps/hospitality/src/components/availability/CompareServices.tsx",
      "apps/hospitality/src/components/form-chat/FilledField.tsx",
      "apps/hospitality/src/components/form-chat/FilledField.module.css",
      "apps/hospitality/src/components/ChatPanel/ChatPanel.module.css",
      "apps/hospitality/src/utils/seating.ts",
      "apps/hospitality/package.json",
      "apps/hospitality/playwright.visual.config.ts",
      "apps/hospitality/public/favicon.svg",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("keeps the e2e/ carve-out, whatever a file under it is named", () => {
    for (const path of [
      "apps/hospitality/e2e/visual.spec.ts",
      "apps/hospitality/e2e/chat-visual.spec.ts",
      "apps/hospitality/e2e/fixtures/seed.test.ts",
      "apps/hospitality/e2e/a11y.test.ts",
      "apps/hospitality/e2e/README.md",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("does not fire for a diff of hospitality vitest tests or markdown alone", () => {
    for (const path of [
      // The thirteen real dispatches this narrowing removes, by shape.
      "apps/hospitality/src/pages/TimelinePage.test.tsx",
      "apps/hospitality/src/components/availability/CompareServices.test.tsx",
      "apps/hospitality/src/components/availability/WeekChanges.test.tsx",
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

  it("does not fire for a diff of rialto vitest tests alone", () => {
    // The four real `push` dispatches this narrowing removes, by shape: each
    // selected `packages/rialto/src/**` with one vitest test file and nothing
    // else. A rialto vitest test is read by vitest alone -- root `turbo.json`
    // negates `src/**/*.test.ts{,x}` from the `build` task's inputs, and vite
    // never bundles one -- so it cannot move a hospitality or marketing pixel.
    // `ci.yml`'s `Test (Node 22, rest)` still runs every one of them on every
    // push and pull request, so the protection they are is untouched.
    for (const path of [
      "packages/rialto/src/components/IconButton/IconButton.test.tsx",
      "packages/rialto/src/components/NavigationMenu/NavigationMenu.test.tsx",
      "packages/rialto/src/test/motion/hud-no-matchmedia.test.tsx",
      "packages/rialto/src/components/chat-element-catalog-metas.test.ts",
      "packages/rialto/src/showcase/App.test.tsx",
      // This workflow renders the two APPS, never rialto's own Storybook
      // suite, so the vitest tests beside that suite are negated here too --
      // unlike rialto-visual.yml, which executes it and re-includes them.
      "packages/rialto/src/test/visual/story-url.test.ts",
      "packages/rialto/src/test/visual/noise-floor-coverage.test.ts",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });

  it("still fires on every rialto source file the apps bundle", () => {
    for (const path of [
      "packages/rialto/src/index.ts",
      "packages/rialto/src/components/IconButton/IconButton.tsx",
      "packages/rialto/src/components/IconButton/IconButton.module.css",
      "packages/rialto/src/components/Button/Button.stories.tsx",
      "packages/rialto/src/test/visual/story-url.ts",
      // `.spec.ts` is the Playwright class, not the vitest one: untouched.
      "packages/rialto/src/test/visual/visual.spec.ts",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("leaves the marketing and rialto gates exactly as they were", () => {
    for (const path of [
      "apps/marketing/src/pages/home.tsx",
      // Deliberately still fires: the replay found no marketing-test-only
      // dispatch to save, so marketing's gate is untouched.
      "apps/marketing/src/pages/home.test.tsx",
      "packages/rialto/src/index.ts",
      "scripts/ui-quality/routes.mjs",
      "scripts/visual-baselines.mjs",
      // The publisher and the pure modules it runs (#11498).
      "scripts/publish-visual-diffs.mjs",
      "scripts/visual-diff-comment.mjs",
      "scripts/visual-diff-report.mjs",
      "scripts/visual-diff-refs.mjs",
      ".github/workflows/apps-visual.yml",
    ]) {
      expect(fires(path), path).toBe(true);
    }
  });

  it("leaves every other tree outside the trigger", () => {
    for (const path of [
      "services/reservations/src/routes/booking.ts",
      "packages/rialto/package.json",
      "docs/features/availability-hub/architecture.md",
    ]) {
      expect(fires(path), path).toBe(false);
    }
  });
});

describe("apps-visual.yml trigger arms (#10009)", () => {
  it("keeps the two arms identical, so neither can drift from the other", () => {
    expect(workflow.on.push.paths).toEqual(workflow.on.pull_request.paths);
  });

  it("publishes baselines only from main", () => {
    expect(workflow.on.push.branches).toEqual(["main"]);
  });
});
