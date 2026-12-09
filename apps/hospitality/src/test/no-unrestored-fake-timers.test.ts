import { describe, expect, it } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * A `vi.useFakeTimers()` that is never restored outlives its file once test files share a
 * worker. Vitest's non-VM worker resets mocks and config between files but never calls
 * `vi.useRealTimers()` — only the VM pool does — so with `nodeIsolate: false` the faked
 * clock runs on into whichever node-project file the worker takes next.
 *
 * That is not hypothetical here. `e2e/fixtures/auth-helpers.test.ts` faked timers in a
 * `beforeEach` with no restore, and when the shared worker ran it immediately before
 * `src/lib/offline-cache.test.ts`, all 8 of that file's tests timed out: fake-indexeddb
 * schedules its internal work on real timers, the first `openDB()` never settled under the
 * fake clock, and `dbPromise` in `src/lib/offline-cache.ts` memoized the pending promise so
 * the file's own `afterEach(() => vi.useRealTimers())` could not recover it. Reproduced at
 * `--sequence.shuffle.files --sequence.seed=30909`, green again with `--isolate`.
 *
 * File order inside a shared worker is cache- and size-derived, so the pairing that fails
 * changes run to run. This guard keeps the restore mandatory, which is what makes
 * `nodeIsolate: false` safe to keep (#10009).
 */
const FAKE_TIMERS = /\bvi\.useFakeTimers\s*\(/;
const RESTORES_TIMERS = /\bvi\.useRealTimers\s*\(/;

// Wider than the timezone guard's globs: these are the node project's files, every one of
// which shares a worker under `nodeIsolate: false`, and three of them match none of that
// guard's four patterns.
const TEST_FILE_GLOBS = [
  "src/**/*.test.ts",
  "src/**/*.test.tsx",
  "scripts/**/*.test.mjs",
  "vite.manualChunks.test.ts",
  "playwright-workers.test.ts",
  "e2e/fixtures/**/*.test.ts",
  "e2e/journeys/**/*.test.ts",
  "e2e/workflow-coverage.test.ts",
  "e2e/ui-quality-invite-mock.test.ts",
  "e2e/launch-demo/**/*.test.ts",
];

function scannedFiles(): string[] {
  return TEST_FILE_GLOBS.flatMap((pattern) => globSync(pattern, { cwd: appRoot }));
}

describe("no test file leaves fake timers installed", () => {
  it("every file that fakes timers also restores them", () => {
    const offenders = scannedFiles()
      .filter((relative) => {
        const source = readFileSync(join(appRoot, relative), "utf8");
        return FAKE_TIMERS.test(source) && !RESTORES_TIMERS.test(source);
      })
      .sort();

    expect(offenders).toEqual([]);
  });

  // An aggregate floor alone would survive one glob being dropped or mistyped: the other
  // patterns still return hundreds of paths, and a reintroduced leak in the silent glob's
  // files would go unseen. Assert each glob separately, then the floor.
  it.each(TEST_FILE_GLOBS)("scans the files matched by %s", (pattern) => {
    expect(globSync(pattern, { cwd: appRoot }).length).toBeGreaterThan(0);
  });

  it("finds the test files it is meant to scan", () => {
    expect(scannedFiles().length).toBeGreaterThan(300);
  });
});
