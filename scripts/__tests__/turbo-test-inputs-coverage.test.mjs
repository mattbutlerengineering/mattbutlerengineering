import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * #6497 / ADR-077 rule 8: root `tasks.test.inputs` used to miss tests outside
 * `src/` (infrastructure/worker, infrastructure/pulumi, packages/config,
 * packages/rialto/scripts, plugins/acmm), and `lint`/`typecheck` allowlists
 * missed `evals/**`, `pwa/**`, `vite.config.ts`, `scripts/**`, and
 * `eslint-suppressions.json`. This reads turbo's own resolved input set per
 * `test`, `lint`, and `typecheck` task (dry-run, nothing executes) and asserts
 * every tracked file the task covers is in it.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\//;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const LINT_JS_ONLY_DIRS = new Set(["scripts"]);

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
  run(resolve(ROOT, "node_modules/.bin/turbo"), [
    "run",
    "test",
    "lint",
    "typecheck",
    "--dry-run=json",
  ])
);
const tracked = run("git", ["ls-files", "-z"]).split("\0").filter(Boolean);

const tasksFor = (name) =>
  tasks.filter(
    (t) => t.task === name && t.directory && t.directory !== "." && t.command !== "<NONEXISTENT>"
  );

const testTasks = tasksFor("test");
const lintTasks = tasksFor("lint");
const typecheckTasks = tasksFor("typecheck");
const taskById = new Map(tasks.map((t) => [t.taskId, t]));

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

describe("turbo `lint` task inputs cover tracked sources, configs, and suppressions (ADR-077)", () => {
  it("finds the known out-of-src and ADR-077 rule 3 packages (the probe itself works)", () => {
    const dirs = lintTasks.map((t) => t.directory);
    expect(dirs).toEqual(
      expect.arrayContaining([
        "infrastructure/worker",
        "infrastructure/pulumi",
        "plugins/acmm",
        "services/agent",
        "apps/marketing",
        "packages/rialto",
        "scripts",
      ])
    );
  });

  it.each(lintTasks.map((t) => [t.directory, t]))("%s", (dir, task) => {
    const inputs = new Set(Object.keys(task.inputs));
    const sourcePattern = LINT_JS_ONLY_DIRS.has(dir) ? /\.[cm]?js$/ : SOURCE_FILE;
    const required = tracked
      .filter(
        (f) =>
          f.startsWith(`${dir}/`) &&
          !f.includes("/generated/") &&
          (sourcePattern.test(f) ||
            f === `${dir}/eslint.config.js` ||
            f === `${dir}/eslint-suppressions.json` ||
            f === `${dir}/package.json`)
      )
      .map((f) => f.slice(dir.length + 1));
    expect(required.filter((f) => !inputs.has(f))).toEqual([]);
  });

  it("hashes every tracked eslint-suppressions.json in its package lint task", () => {
    const suppressions = tracked.filter((f) => f.endsWith("/eslint-suppressions.json"));
    expect(suppressions.length).toBeGreaterThanOrEqual(8);
    const missing = suppressions.filter((file) => {
      const dir = dirname(file);
      const task = lintTasks.find((t) => t.directory === dir);
      return !task || !Object.hasOwn(task.inputs ?? {}, "eslint-suppressions.json");
    });
    expect(missing).toEqual([]);
  });

  it("hashes services/agent evals/** in @mbe/agent-service#lint", () => {
    const inputs = new Set(Object.keys(taskById.get("@mbe/agent-service#lint")?.inputs ?? {}));
    const evalFiles = tracked
      .filter((f) => f.startsWith("services/agent/evals/") && !f.endsWith(".md"))
      .map((f) => f.slice("services/agent/".length));
    expect(evalFiles.length).toBeGreaterThan(0);
    expect(evalFiles.filter((f) => !inputs.has(f))).toEqual([]);
  });
});

describe("turbo `typecheck` task inputs cover tracked sources, tsconfigs, and evals (ADR-077)", () => {
  it("finds the known ADR-077 rule 3 packages (the probe itself works)", () => {
    const dirs = typecheckTasks.map((t) => t.directory);
    expect(dirs).toEqual(
      expect.arrayContaining([
        "services/agent",
        "apps/marketing",
        "apps/hospitality",
        "apps/rialto-web",
        "apps/gen",
        "packages/rialto",
      ])
    );
  });

  it.each(typecheckTasks.map((t) => [t.directory, t]))("%s", (dir, task) => {
    const inputs = new Set(Object.keys(task.inputs));
    const required = tracked
      .filter((f) => {
        if (!f.startsWith(`${dir}/`) || f.includes("/generated/")) return false;
        const rel = f.slice(dir.length + 1);
        return SOURCE_FILE.test(rel) || /^tsconfig.*\.json$/.test(rel) || rel === "package.json";
      })
      .map((f) => f.slice(dir.length + 1));
    expect(required.filter((f) => !inputs.has(f))).toEqual([]);
  });

  it("hashes services/agent evals/** in @mbe/agent-service#typecheck", () => {
    const inputs = new Set(Object.keys(taskById.get("@mbe/agent-service#typecheck")?.inputs ?? {}));
    const evalFiles = tracked
      .filter((f) => f.startsWith("services/agent/evals/") && !f.endsWith(".md"))
      .map((f) => f.slice("services/agent/".length));
    expect(evalFiles.length).toBeGreaterThan(0);
    expect(evalFiles.filter((f) => !inputs.has(f))).toEqual([]);
  });
});
