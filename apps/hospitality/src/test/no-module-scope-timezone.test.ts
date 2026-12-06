import { describe, expect, it } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * A module-scope `process.env.TZ = "..."` is never undone. Today that is invisible: the
 * default pool gives every test file its own worker, so the mutation dies with the
 * process. Under a per-worker pool (`domPool: "vmThreads"`, the lever ADR-036 wants for
 * this suite's 390 jsdom builds) test files share a worker, and the first file to set TZ
 * decides the zone for every file after it in that worker — including the files that set
 * none and read the runner's UTC. Those neighbours would then pass or fail on the luck of
 * the scheduling order, which is why a shared worker cannot be turned on while the
 * pattern is here.
 *
 * `withTimeZone()` keeps each file's zone its own. This guard keeps the pattern from
 * coming back, so the pool stays reachable (#10009).
 */
const MODULE_SCOPE_TZ = /^process\.env\.TZ\s*=/m;

const TEST_FILE_GLOBS = [
  "src/**/*.test.ts",
  "src/**/*.test.tsx",
  "e2e/fixtures/**/*.test.ts",
  "e2e/journeys/**/*.test.ts",
];

function scannedFiles(): string[] {
  return TEST_FILE_GLOBS.flatMap((pattern) => globSync(pattern, { cwd: appRoot }));
}

describe("no test file sets process.env.TZ at module scope", () => {
  it("every timezone-sensitive test file scopes its zone with withTimeZone()", () => {
    const offenders = scannedFiles()
      .filter((relative) => MODULE_SCOPE_TZ.test(readFileSync(join(appRoot, relative), "utf8")))
      .sort();

    expect(offenders).toEqual([]);
  });

  // An aggregate floor alone would survive one glob being dropped or mistyped: the other
  // three still return 600-odd paths, and a reintroduced mutation in the silent glob's
  // files would go unseen. Assert each glob separately, then the floor.
  it.each(TEST_FILE_GLOBS)("scans the files matched by %s", (pattern) => {
    expect(globSync(pattern, { cwd: appRoot }).length).toBeGreaterThan(0);
  });

  it("finds the test files it is meant to scan", () => {
    expect(scannedFiles().length).toBeGreaterThan(300);
  });
});
