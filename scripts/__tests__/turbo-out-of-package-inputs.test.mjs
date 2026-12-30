import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * #6567: turbo hashes only the package's own files (plus declared inputs).
 * rialto-web imports scripts/ui-quality/derive-path.mjs; marketing's contract
 * test imports scripts/build-sensor-report.mjs. An edit to those files alone
 * replayed a cached green build/test. This reads turbo's resolved inputs
 * (dry-run) and asserts every file a package's source or test imports from
 * OUTSIDE the package (relative specifier, or a "scripts/…" literal resolved
 * from the repo root), plus everything those files import relatively in turn,
 * is in the relevant task's input set.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PACKAGES = ["apps/rialto-web", "apps/marketing"];
const VITEST_INCLUDE = /\binclude:\s*\[([^\]]*)\]/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const REL_IMPORT = /(?:from|import\()\s*["'](\.{1,2}\/[^"']+?)(?:\?[a-z]+)?["']/g;
const SCRIPT_LITERAL = /["'](scripts\/[A-Za-z0-9_./-]+\.m?[jt]s)["']/g;

function turboInputs(task) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const out = execFileSync(
    resolve(ROOT, "node_modules/.bin/turbo"),
    ["run", task, "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 }
  );
  return JSON.parse(out).tasks.filter((t) => t.task === task);
}

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

/**
 * apps/rialto-web/src/undefined-tokens.test.ts walks every
 * packages/rialto/src/**\/*.{css,ts,tsx} file at runtime via a path resolved
 * from __dirname, not a static import specifier or a "scripts/…" literal, so
 * REL_IMPORT/SCRIPT_LITERAL above cannot see it. Its turbo inputs are
 * declared and guarded directly (apps/rialto-web/turbo.json,
 * scripts/__tests__/rialto-token-test-turbo-inputs.test.mjs); list them here
 * only so the over-approximation check below does not flag them as unreached.
 */
const DIRECTORY_READS = {
  "apps/rialto-web": tracked.filter(
    (f) => f.startsWith("packages/rialto/src/") && /\.(css|tsx?)$/.test(f)
  ),
};

const relImports = (file, text) =>
  [...text.matchAll(REL_IMPORT)].map((m) => relative(ROOT, resolve(ROOT, dirname(file), m[1])));

/**
 * Repo-relative files outside `dir` that `file` imports, followed transitively:
 * an out-of-package file's own relative imports must be hashed too (e.g.
 * build-sensor-report.mjs -> sensors-registry.mjs -> … -> lib/fitness-check.mjs).
 */
function outsideImports(dir, file) {
  const text = readFileSync(resolve(ROOT, file), "utf8");
  const isOutside = (f) => !f.startsWith(`${dir}/`) && tracked.includes(f);
  const literals = [...text.matchAll(SCRIPT_LITERAL)].map((m) => m[1]);
  const queue = [...relImports(file, text), ...literals].filter(isOutside);
  const found = new Set();
  while (queue.length > 0) {
    const next = queue.shift();
    if (found.has(next)) continue;
    found.add(next);
    queue.push(...relImports(next, readFileSync(resolve(ROOT, next), "utf8")).filter(isOutside));
  }
  return [...found];
}

/** Turbo reports inputs relative to the package ("../../scripts/x"); make them repo-relative. */
const repoRelative = (dir, inputs) =>
  new Set(Object.keys(inputs).map((k) => relative(ROOT, resolve(ROOT, dir, k))));

/**
 * The directories a package's vitest suite is collected from, derived from its
 * own config rather than assumed. Scanning only `<pkg>/src/` would have left
 * `apps/marketing`'s `pwa/**` and `e2e/workflow-coverage.test.ts` — and most of
 * rialto-web's suite — outside the guarantee, so a scripts import added there
 * would be unhashed and replay a cached green. Each include glob contributes
 * everything under its fixed prefix (`pwa/**\/*.test.ts` -> `pwa/`), because a
 * collected test's in-package helpers can carry the out-of-package import.
 */
function testRoots(dir) {
  const config = tracked.find((f) => f.startsWith(`${dir}/vitest.config.`));
  const match = VITEST_INCLUDE.exec(readFileSync(resolve(ROOT, config), "utf8"));
  const globs = [...match[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  return globs.map((g) => `${dir}/${g.split(/[*{]/)[0]}`);
}

/**
 * An import names `derive-path.mjs`; its hand-written `derive-path.d.mts`
 * sibling is part of that module's contract and belongs in the same hash, but
 * no specifier mentions it, so the scanner above cannot reach it. Count a
 * tracked declaration sibling of a reached module as reached.
 */
const reachable = (imports, dir) =>
  new Set([
    // Every package's vitest.config.ts imports `@mbe/config/vitest/*`: a bare
    // package specifier the relative-import scanner cannot see, but a change
    // there alters how the suite runs, so it belongs in the test hash.
    ...tracked.filter((f) => f.startsWith("packages/config/vitest/")),
    ...(DIRECTORY_READS[dir] ?? []),
    ...[...imports].flatMap((f) => [
      f,
      ...[".d.ts", ".d.mts", ".d.cts"]
        .map((ext) => f.replace(/\.[cm]?[jt]sx?$/, ext))
        .filter((sibling) => sibling !== f && tracked.includes(sibling)),
    ]),
  ]);

const tasksBy = {
  test: turboInputs("test"),
  "test:coverage": turboInputs("test:coverage"),
  build: turboInputs("build"),
};

describe.each(PACKAGES)("%s declares out-of-package imports as turbo inputs", (dir) => {
  const roots = testRoots(dir);
  const files = tracked.filter((f) => roots.some((r) => f.startsWith(r)) && SOURCE_FILE.test(f));
  const testImports = new Set(files.flatMap((f) => outsideImports(dir, f)));
  const buildImports = new Set(
    files.filter((f) => !TEST_FILE.test(f)).flatMap((f) => outsideImports(dir, f))
  );
  const inputsFor = (task) =>
    repoRelative(dir, tasksBy[task].find((t) => t.directory === dir).inputs);

  it("test inputs", () => {
    expect([...testImports].filter((f) => !inputsFor("test").has(f))).toEqual([]);
  });

  /**
   * CI runs `test:coverage`, not `test` (ci.yml's "Run tests with coverage"),
   * so the task that could actually replay a cached green was the one task
   * this guard did not cover.
   */
  it("test:coverage inputs", () => {
    expect([...testImports].filter((f) => !inputsFor("test:coverage").has(f))).toEqual([]);
  });

  it("build inputs", () => {
    expect([...buildImports].filter((f) => !inputsFor("build").has(f))).toEqual([]);
  });

  /**
   * The other direction (#6567 only pinned "no reached file is unhashed"):
   * a wildcard that over-approximates the import graph costs a cache miss on
   * every unrelated edit inside it. `apps/marketing` hashed all 220
   * `scripts/*.mjs` for the 21 its contract test reaches, so editing any
   * other one re-ran the suite. Keep out-of-package inputs to files the graph
   * above actually reaches; the three assertions above are what makes
   * narrowing safe.
   */
  it.each(["test", "test:coverage"])("%s hashes no unreached out-of-package file", (task) => {
    const outside = [...inputsFor(task)].filter((f) => !f.startsWith(`${dir}/`));
    expect(outside.filter((f) => !reachable(testImports, dir).has(f))).toEqual([]);
  });
});

/**
 * The roots come from each package's vitest `include`, so a new include entry
 * widens the scan on its own. The failure mode left is the parse: both configs
 * also carry a `coverage: { include: [...] }`, and `VITEST_INCLUDE` takes the
 * FIRST `include:`, so a reformat that hoisted coverage above it — or a `]`
 * inside the array — would latch onto the wrong one and the scan would narrow
 * in SILENCE, back to `src/` alone.
 *
 * Pin that by naming, per package, a root only the TEST-level include can
 * yield: `coverage.include` lists `src/**` and (for marketing) `pwa/**`, never
 * an exact `*.test.ts` path. Counting the parsed roots against the same regex
 * over the same captured string would be a tautology and can never fail, and a
 * sweep of every `*.test.ts` encodes a false premise, because not all of them
 * are vitest's — `e2e/a11y.test.ts` is Playwright-authored in both packages.
 */
const TEST_ONLY_ROOTS = {
  // The gap reported on this PR: both lie outside `src/`.
  "apps/marketing": ["apps/marketing/pwa/", "apps/marketing/e2e/workflow-coverage.test.ts"],
  // Exact paths, so `coverage.include`'s `src/**` cannot produce either.
  "apps/rialto-web": [
    "apps/rialto-web/route-html.test.ts",
    "apps/rialto-web/e2e/frozen-fonts.test.ts",
  ],
};

it.each(PACKAGES)("%s's scanned roots are parsed from its vitest include", (dir) => {
  const roots = testRoots(dir);
  expect(roots).toContain(`${dir}/src/`);
  for (const root of TEST_ONLY_ROOTS[dir]) expect(roots).toContain(root);
  // Every root must still name something tracked, so a renamed test directory
  // fails here rather than silently scanning nothing.
  expect(roots.filter((r) => !tracked.some((f) => f.startsWith(r)))).toEqual([]);
});

it("the scanner finds the known imports (the probe itself works)", () => {
  const file = "apps/rialto-web/src/data/page-registry.ts";
  expect(outsideImports("apps/rialto-web", file)).toContain("scripts/ui-quality/derive-path.mjs");
  expect(
    outsideImports("apps/marketing", "apps/marketing/src/data/ai-health-reader-contract.test.ts")
  ).toContain("scripts/build-sensor-report.mjs");
});

it("the scanner follows out-of-package imports transitively", () => {
  const found = outsideImports(
    "apps/marketing",
    "apps/marketing/src/data/ai-health-reader-contract.test.ts"
  );
  expect(found).toContain("scripts/lib/fitness-check.mjs");
  expect(found).toContain("plugins/acmm/scripts/agent-pr.js");
});
