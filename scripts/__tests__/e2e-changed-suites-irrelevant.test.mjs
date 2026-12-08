import { describe, expect, it } from "vitest";

import {
  E2E_IRRELEVANT_PATTERNS,
  isE2eIrrelevant,
  suitesForPaths,
} from "../e2e-changed-suites.mjs";

/**
 * #10009: `e2e.yml`'s gate un-skipped the three Hospitality E2E shards (3 x
 * 19.4 min p50, n=102 shard jobs over 0.68 d) for a diff whose only path under
 * the suite's trees was a vitest unit test or a markdown file. 9 of the 35
 * hospitality-triggering dispatches in the 0.64 d to 2026-12-08T15:00Z were
 * exactly that, every one of them a `services/reservations/src/**\/*.test.ts`
 * (plus one `services/reservations/docs/reference.md`).
 *
 * Such a file cannot change what the suite executes: the services are built by
 * `tsconfig.build.json`, which excludes `src/**\/*.test.ts`, and the apps are
 * built by vite, which never bundles a test file. Only vitest reads them, in
 * `ci.yml`'s own Test jobs.
 *
 * Narrowing a gate is the dangerous direction (the gate is deliberately wide,
 * #9834), so the carve-out below is the floor of the claim: anything inside a
 * directory named `e2e` keeps its suite, whatever it is named, because the
 * Playwright specs, their fixtures and the vitest tests OF those fixtures all
 * live there.
 */
describe("E2E-irrelevant paths do not un-skip a suite", () => {
  it("skips hospitality for a services unit test and a doc, the measured case", () => {
    expect(
      suitesForPaths([
        "services/reservations/src/routes/reservations.test.ts",
        "services/reservations/docs/reference.md",
      ])
    ).toEqual({ hospitality: false, marketing: false, gen: false });
  });

  it.each([
    "services/reservations/src/services/deposit.test.ts",
    "apps/hospitality/src/pages/TimelinePage.test.tsx",
    "apps/hospitality/playwright-workers.test.ts",
    "packages/rialto/src/components/Button/__tests__/Button.spec.tsx",
    "packages/database/README.md",
  ])("%s alone runs no suite", (path) => {
    expect(isE2eIrrelevant(path)).toBe(true);
    expect(Object.values(suitesForPaths([path])).some(Boolean)).toBe(false);
  });

  it.each([
    "apps/hospitality/e2e/fixtures/local-day.test.ts",
    "apps/hospitality/e2e/workflow-coverage.test.ts",
    "apps/hospitality/e2e/reservations.spec.ts",
    "apps/hospitality/e2e/README.md",
  ])("%s still runs hospitality: anything under e2e/ is never ignored", (path) => {
    expect(isE2eIrrelevant(path)).toBe(false);
    expect(suitesForPaths([path]).hospitality).toBe(true);
  });

  it.each([
    "services/reservations/src/routes/reservations.ts",
    "apps/hospitality/src/pages/TimelinePage.tsx",
    "apps/hospitality/vitest.config.ts",
    "apps/hospitality/package.json",
    "packages/database/src/client.ts",
    "services/reservations/src/test/factories.ts",
  ])("%s still runs hospitality", (path) => {
    expect(isE2eIrrelevant(path)).toBe(false);
    expect(suitesForPaths([path]).hospitality).toBe(true);
  });

  it("one relevant path in the diff is enough to keep the suite", () => {
    expect(
      suitesForPaths([
        "services/reservations/src/routes/reservations.test.ts",
        "services/reservations/src/routes/reservations.ts",
      ]).hospitality
    ).toBe(true);
  });

  it("ignores only test files and markdown, never a source extension", () => {
    expect(E2E_IRRELEVANT_PATTERNS).toHaveLength(3);
    expect(isE2eIrrelevant("apps/hospitality/src/testing.ts")).toBe(false);
    expect(isE2eIrrelevant("apps/hospitality/src/a.test.ts.bak")).toBe(false);
    expect(isE2eIrrelevant("apps/hospitality/src/markdown.tsx")).toBe(false);
  });
});
