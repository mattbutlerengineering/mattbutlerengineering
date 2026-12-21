import { beforeAll, describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { discoverWorkspaceGlobs, resolveGlob } from "../dep-graph-discovery.mjs";

/**
 * Every tracked TS/TSX test file in a workspace package must be a root file of
 * at least one tsc project that the package's own `typecheck` script runs.
 *
 * Why: vitest strips types and never checks them, so a test excluded from
 * `tsc` can assert against a mock shape the code no longer has and still pass.
 * Until docs/fixes/test-typecheck-coverage, most library packages excluded
 * `src/**\/*.test.ts` in the same tsconfig.json their `typecheck` script used,
 * and two "fixes" were silently inert: packages/api-client's tsconfig.test.json
 * set `include` but inherited the base `exclude` (covering 0 of 19 tests), and
 * packages/service-bootstrap's test config listed a single file.
 *
 * That is why this guard asks tsc itself (`tsc --showConfig -p <project>`,
 * whose `files` array is the include/exclude/extends resolution tsc will
 * type-check) instead of grepping tsconfig text for "exclude": inherited
 * excludes and `extends` chains are invisible to a grep.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const execFileAsync = promisify(execFile);

const TS_TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|cts)$/;

/**
 * The tsc projects a `typecheck` script runs, in order. Handles `&&`
 * chains (`||`/`;` after a tsc would mask its exit code, so they throw) and env-var prefixes (`NODE_OPTIONS=… tsc --noEmit`). A `tsc` with
 * no `-p`/`--project` runs `tsconfig.json`. Throws on anything it cannot
 * resolve, so an unfamiliar script shape fails loudly instead of passing.
 *
 * @param {string} script
 * @returns {string[]} project paths, relative to the package directory
 */
export function tscProjectsOf(script) {
  const projects = [];
  // Odd indexes are the operators between segments (split keeps the capture group).
  const parts = script.split(/(&&|\|\||;)/);
  for (let i = 0; i < parts.length; i += 2) {
    const tokens = parts[i].trim().split(/\s+/).filter(Boolean);
    const runnerAt = tokens.findIndex(
      (t) => t === "run-typecheck.mjs" || t.endsWith("/run-typecheck.mjs")
    );
    if (runnerAt !== -1) {
      const next = parts[i + 1];
      const hasMore = parts.slice(i + 2).some((part) => part.trim() !== "");
      if (next === "||" || (next === ";" && hasMore)) {
        throw new Error(`tsc failure can be swallowed by "${next}": ${script}`);
      }
      const runnerProjects = tokens.slice(runnerAt + 1).filter((t) => !t.startsWith("-"));
      if (runnerProjects.length === 0) {
        throw new Error(`run-typecheck.mjs without projects: ${script}`);
      }
      projects.push(...runnerProjects);
      continue;
    }
    const tscAt = tokens.findIndex((t) => t === "tsc" || t.endsWith("/tsc"));
    if (tscAt === -1) continue;
    const next = parts[i + 1];
    const hasMore = parts.slice(i + 2).some((part) => part.trim() !== "");
    if (next === "||" || (next === ";" && hasMore)) {
      throw new Error(`tsc failure can be swallowed by "${next}": ${script}`);
    }
    const args = tokens.slice(tscAt + 1);
    if (args.some((a) => a === "-b" || a === "--build")) {
      throw new Error(`tsc --build is not supported by this guard: ${script}`);
    }
    const pAt = args.findIndex((a) => a === "-p" || a === "--project");
    if (pAt !== -1 && !args[pAt + 1]) throw new Error(`-p without a project: ${script}`);
    projects.push(pAt === -1 ? "tsconfig.json" : args[pAt + 1]);
  }
  if (projects.length === 0) throw new Error(`no tsc invocation found in: ${script}`);
  return projects;
}

/** Absolute root files tsc resolves for one project (include/exclude/extends applied). */
async function rootFilesOf(pkgDir, project) {
  const projectPath = resolve(pkgDir, project);
  const configPath =
    existsSync(projectPath) && !projectPath.endsWith(".json")
      ? join(projectPath, "tsconfig.json")
      : projectPath;
  if (!existsSync(configPath)) throw new Error(`${relative(ROOT, configPath)} does not exist`);
  const tsc = resolveTsc(pkgDir);
  const { stdout } = await execFileAsync(
    process.execPath,
    [tsc, "--showConfig", "-p", configPath],
    {
      cwd: pkgDir,
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  const files = JSON.parse(stdout).files ?? [];
  return files.map((f) => resolve(dirname(configPath), f));
}

/** The typescript the package's own `tsc` resolves to, else the scripts package's. */
function resolveTsc(pkgDir) {
  for (const from of [pkgDir, join(ROOT, "scripts")]) {
    try {
      return createRequire(join(from, "package.json")).resolve("typescript/bin/tsc");
    } catch {
      // try the next location
    }
  }
  throw new Error(`no typescript resolvable from ${relative(ROOT, pkgDir)} or scripts/`);
}

function trackedTestFiles(wsDir) {
  const out = execFileSync("git", ["ls-files", "-z", "--", wsDir], { cwd: ROOT, encoding: "utf8" });
  return out.split("\0").filter((f) => TS_TEST_FILE.test(f));
}

/** @returns {Promise<Map<string, { tests: string[], uncovered: string[], error?: string }>>} */
async function measureCoverage() {
  const packages = discoverWorkspaceGlobs(ROOT).flatMap((g) => resolveGlob(g, ROOT));
  const results = new Map();
  await Promise.all(
    packages.map(async ({ wsDir, pkgJsonPath }) => {
      const tests = trackedTestFiles(wsDir);
      if (tests.length === 0) return;
      const script = JSON.parse(readFileSync(pkgJsonPath, "utf8")).scripts?.typecheck;
      if (!script) {
        results.set(wsDir, { tests, uncovered: tests, error: "no typecheck script" });
        return;
      }
      try {
        const pkgDir = join(ROOT, wsDir);
        const covered = new Set(
          (await Promise.all(tscProjectsOf(script).map((p) => rootFilesOf(pkgDir, p)))).flat()
        );
        const uncovered = tests.filter((t) => !covered.has(join(ROOT, t)));
        results.set(wsDir, { tests, uncovered });
      } catch (error) {
        results.set(wsDir, { tests, uncovered: tests, error: String(error.message ?? error) });
      }
    })
  );
  return results;
}

describe("tscProjectsOf", () => {
  it("defaults a bare tsc to tsconfig.json and strips env prefixes", () => {
    expect(tscProjectsOf("NODE_OPTIONS=--max-old-space-size=8192 tsc --noEmit")).toEqual([
      "tsconfig.json",
    ]);
  });

  it("collects every project in a chain", () => {
    expect(tscProjectsOf("tsc --noEmit && tsc --noEmit -p tsconfig.test.json")).toEqual([
      "tsconfig.json",
      "tsconfig.test.json",
    ]);
    expect(tscProjectsOf("tsc --noEmit --project tsconfig.test.json")).toEqual([
      "tsconfig.test.json",
    ]);
  });

  it("rejects a script that lets a tsc failure be swallowed", () => {
    expect(() => tscProjectsOf("tsc --noEmit -p tsconfig.test.json || true")).toThrow(/swallowed/);
    expect(() => tscProjectsOf("tsc --noEmit || echo failed")).toThrow(/swallowed/);
    expect(() => tscProjectsOf("tsc --noEmit; echo done")).toThrow(/swallowed/);
    expect(() => tscProjectsOf("tsc --noEmit && tsc -p a.json || true")).toThrow(/swallowed/);
    expect(tscProjectsOf("tsc --noEmit && echo ok")).toEqual(["tsconfig.json"]);
  });

  it("refuses scripts it cannot resolve rather than passing them", () => {
    expect(() => tscProjectsOf("vitest --typecheck")).toThrow(/no tsc invocation/);
    expect(() => tscProjectsOf("tsc -b")).toThrow(/--build is not supported/);
    expect(() => tscProjectsOf("node ../../scripts/run-typecheck.mjs")).toThrow(
      /run-typecheck\.mjs without projects/
    );
  });

  it("collects every project passed to run-typecheck.mjs and rejects swallowed failures", () => {
    expect(
      tscProjectsOf(
        "NODE_OPTIONS=--max-old-space-size=8192 node ../../scripts/run-typecheck.mjs tsconfig.json tsconfig.e2e.json"
      )
    ).toEqual(["tsconfig.json", "tsconfig.e2e.json"]);
    expect(() =>
      tscProjectsOf("node ../../scripts/run-typecheck.mjs tsconfig.json || true")
    ).toThrow(/swallowed/);
  });
});

describe("every workspace TS test file is type-checked by its package's typecheck script", () => {
  /** @type {Map<string, { tests: string[], uncovered: string[], error?: string }>} */
  let coverage;

  beforeAll(async () => {
    coverage = await measureCoverage();
  }, 120_000);

  it("finds the workspace's test files at all (the probe itself works)", () => {
    expect(coverage.size).toBeGreaterThan(10);
    expect(coverage.get("packages/types")?.uncovered).toEqual([]);
  });

  it("leaves no tracked test file outside every typecheck project", () => {
    const offenders = Object.fromEntries(
      [...coverage]
        .filter(([, r]) => r.uncovered.length > 0)
        .map(([wsDir, r]) => [
          wsDir,
          r.error
            ? `${r.error} (${r.tests.length} tests)`
            : r.uncovered.map((f) => relative(wsDir, f)),
        ])
    );
    expect(offenders).toEqual({});
  });

  it("leaves no tracked TS test file outside every workspace package", () => {
    const owned = [...coverage.keys()];
    const packages = discoverWorkspaceGlobs(ROOT).flatMap((g) => resolveGlob(g, ROOT));
    const dirs = packages.map((p) => p.wsDir);
    const tracked = execFileSync("git", ["ls-files", "-z"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\0")
      .filter((f) => TS_TEST_FILE.test(f) && existsSync(join(ROOT, f)));
    const orphans = tracked.filter((f) => !dirs.some((d) => f.startsWith(`${d}/`)));
    expect(owned.length).toBeGreaterThan(0);
    expect(orphans).toEqual([]);
  });
});
