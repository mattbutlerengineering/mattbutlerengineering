import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * #6497: root `tasks.test.inputs` was `src/**`, `package.json`, `vitest.config.ts`,
 * so packages whose tests live outside `src/` (infrastructure/worker's root
 * `*.test.js` + `vitest.config.mjs`, infrastructure/pulumi, packages/config,
 * packages/rialto/scripts, plugins/acmm) replayed a cached pass after their
 * tests or code changed. This reads turbo's own resolved input set per `test`
 * task (dry-run, nothing executes) and asserts every git-tracked test file of
 * the package is in it.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\//;

/**
 * Test-file patterns a package's `test` task deliberately does NOT hash,
 * keyed by package directory and matched against the package-relative path.
 *
 * `apps/hospitality/e2e/*.spec.ts` are PLAYWRIGHT specs. They are run by
 * `test:e2e` from `e2e.yml`, which turbo does not cache, and the vitest config
 * includes no `.spec.ts` glob at all — so leaving them out of the `test` hash
 * cannot replay a stale pass of a test the task would otherwise have run,
 * which is the #6497 failure this file exists to catch. They were in the hash
 * only because two file sweeps READ them, and both now live in
 * `scripts/check-hospitality-e2e-specs.mjs`, which repo-audit runs uncached
 * (#10180, refs #10009). Keeping them hashed cost 452 s of replayed vitest per
 * spec edit, measured on job 154955340097.
 *
 * The two cases below keep this entry honest: it must match real tracked files
 * (never a vacuous exemption) and the vitest config must still declare no
 * `.spec.ts` glob, so a package that starts running specs under vitest reddens
 * here instead of caching a stale pass.
 */
const PLAYWRIGHT_ONLY = {
  "apps/gen": /^e2e\/(.*\.spec\.ts|a11y\.test\.ts)$/,
  "apps/hospitality": /^e2e\/(.*\.spec\.ts|a11y\.test\.ts)$/,
  "apps/marketing": /^e2e\/(.*\.spec\.ts|a11y\.test\.ts)$/,
  "apps/rialto-web": /^e2e\/(.*\.spec\.ts|a11y\.test\.ts)$/,
};

function run(cmd, args) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  return execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    env,
    maxBuffer: 256 * 1024 * 1024,
  });
}

const { tasks } = JSON.parse(
  run(resolve(ROOT, "node_modules/.bin/turbo"), ["run", "test", "--dry-run=json"])
);
const tracked = run("git", ["ls-files", "-z"]).split("\0").filter(Boolean);

const testTasks = tasks.filter(
  (t) => t.task === "test" && t.directory && t.directory !== "." && t.command !== "<NONEXISTENT>"
);

describe("turbo `test` task inputs cover each package's tracked test files", () => {
  it("finds the known out-of-src packages (the probe itself works)", () => {
    const dirs = testTasks.map((t) => t.directory);
    expect(dirs).toEqual(
      expect.arrayContaining(["infrastructure/worker", "packages/config", "packages/rialto"])
    );
  });

  it.each(testTasks.map((t) => [t.directory, t]))("%s", (dir, task) => {
    const inputs = new Set(Object.keys(task.inputs));
    const exempt = PLAYWRIGHT_ONLY[dir];
    const missing = tracked
      .filter((f) => f.startsWith(`${dir}/`) && TEST_FILE.test(f))
      .map((f) => f.slice(dir.length + 1))
      .filter((f) => !inputs.has(f) && !(exempt && exempt.test(f)));
    expect(missing).toEqual([]);
  });

  it.each(Object.entries(PLAYWRIGHT_ONLY))(
    "%s's Playwright-only exemption matches tracked specs and no vitest glob",
    (dir, pattern) => {
      const matched = tracked
        .filter((f) => f.startsWith(`${dir}/`))
        .map((f) => f.slice(dir.length + 1))
        .filter((f) => pattern.test(f));
      expect(matched.length).toBeGreaterThan(0);

      const config = readFileSync(resolve(ROOT, dir, "vitest.config.ts"), "utf8");
      const includeBlock = /\binclude\s*:\s*\[([\s\S]*?)\]/.exec(config)?.[1] ?? "";
      const globs = [...includeBlock.matchAll(/"([^"]*\.(?:test|spec)\.[^"]*)"/g)].map((m) => m[1]);
      expect(globs.filter((g) => g.includes(".spec.") || g === "e2e/a11y.test.ts")).toEqual([]);
    }
  );
});
