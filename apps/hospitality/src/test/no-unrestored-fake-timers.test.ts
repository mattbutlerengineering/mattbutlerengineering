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
  "e2e/ui-quality-feedback-mock.test.ts",
  "e2e/ui-quality-proposal-mock.test.ts",
  "e2e/ui-quality-public-mock-coverage.test.ts",
  "e2e/launch-demo/**/*.test.ts",
];

function scannedFiles(): string[] {
  return TEST_FILE_GLOBS.flatMap((pattern) => globSync(pattern, { cwd: appRoot }));
}

const TEARDOWN_HOOK = /\b(?:afterEach|afterAll)\s*\(/g;

/** Source of each `afterEach(...)`/`afterAll(...)` call, from its `(` to the matching `)`. */
function teardownBodies(source: string): string[] {
  return Array.from(source.matchAll(TEARDOWN_HOOK), (match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < source.length && depth > 0) {
      const char = source[end];
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      end += 1;
    }
    return source.slice(start, end);
  });
}

/**
 * A restore inside an `it` body is skipped when an assertion above it throws, so only a
 * restore inside an `afterEach`/`afterAll` (or a `finally`) counts.
 */
function leaksFakeTimers(source: string): boolean {
  return (
    FAKE_TIMERS.test(source) &&
    !RESTORES_IN_FINALLY.test(source) &&
    !teardownBodies(source).some((body) => RESTORES_TIMERS.test(body))
  );
}

// `try { ... } finally { vi.useRealTimers(); }` runs even when an assertion throws.
const RESTORES_IN_FINALLY = /\bfinally\s*\{[^}]*\bvi\.useRealTimers\s*\(/;

describe("leaksFakeTimers", () => {
  it("flags a restore that sits only inside a test body", () => {
    const source = [
      "beforeEach(() => { vi.useFakeTimers(); });",
      'it("x", () => { expect(a).toBe(b); vi.useRealTimers(); });',
    ].join("\n");
    expect(leaksFakeTimers(source)).toBe(true);
  });

  it("accepts a restore inside afterEach", () => {
    const source = [
      "beforeEach(() => { vi.useFakeTimers(); });",
      "afterEach(() => { vi.useRealTimers(); });",
    ].join("\n");
    expect(leaksFakeTimers(source)).toBe(false);
  });

  it("accepts a restore inside an expression-bodied afterAll", () => {
    const source = "vi.useFakeTimers();\nafterAll(() => vi.useRealTimers());";
    expect(leaksFakeTimers(source)).toBe(false);
  });

  it("accepts a restore inside a finally block", () => {
    const source =
      'it("x", () => { vi.useFakeTimers(); try { run(); } finally { vi.useRealTimers(); } });';
    expect(leaksFakeTimers(source)).toBe(false);
  });

  it("flags fake timers with no restore at all", () => {
    expect(leaksFakeTimers("vi.useFakeTimers();")).toBe(true);
  });

  it("ignores files that never fake timers", () => {
    expect(leaksFakeTimers('it("x", () => {});')).toBe(false);
  });
});

describe("no test file leaves fake timers installed", () => {
  it("every file that fakes timers also restores them in afterEach/afterAll", () => {
    const offenders = scannedFiles()
      .filter((relative) => leaksFakeTimers(readFileSync(join(appRoot, relative), "utf8")))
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
