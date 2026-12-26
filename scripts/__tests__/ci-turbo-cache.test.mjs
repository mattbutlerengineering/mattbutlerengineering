import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");
const PARSED = loadWorkflow("ci.yml");

/**
 * Local turbo cache reuse for CI (#4504), plus real remote caching (#3388).
 *
 * `turbo.json` pins `cacheDir: ".turbo/cache"` (#3786); #4504 added an
 * `actions/cache` step that restores/saves that whole directory in each
 * turbo-orchestrated job, keyed on the `pnpm-lock.yaml` hash. That key dates
 * from when the lockfile was a turbo `globalDependencies` entry, i.e. the
 * change that invalidated every task; it is no longer one (#10009). The
 * measurement that key was waiting on is done. How much of `.turbo/cache`
 * survives a lockfile change depends on what moved, measured by perturbing
 * `pnpm-lock.yaml` and diffing `turbo ... --dry=json` hashes over 165 tasks:
 * a leaf package (`apps/marketing`'s own dep) rotates 6 and leaves ~96%
 * valid; a shared internal package (`packages/types`) rotates 61, ~63%; a
 * repo-wide toolchain bump (eslint) rotates 130, ~21%. Even the worst beats
 * the key, which discarded 100%. The lockfile-scoped restore-key stays FIRST, so
 * same-lockfile runs are unaffected; a lockfile-independent fallback is
 * appended for the runs that would otherwise start cold. Staleness is
 * impossible either way: turbo replays an entry only when the task hash
 * matches, and the perturbation shows the affected package's hash rotating.
 * That step stays as a cheap same-run bulk restore.
 *
 * #3388 activated real per-task remote caching (`turbo.json`'s
 * `remoteCache.enabled: true`) via `rharkor/caching-for-turbo` — a
 * GitHub-Actions-cache-backed proxy that needs no Vercel account or
 * `TURBO_TOKEN` secret. This replaced the old, permanently-inert
 * `TURBO_TOKEN`/`TURBO_TEAM` (Vercel) wiring: the `prepare` job's
 * `if: env.TURBO_TOKEN != ''`-guarded `turbo login`/`turbo link` steps are
 * gone, along with the per-step `TURBO_TOKEN`/`TURBO_TEAM` env overrides
 * that would otherwise clobber the values the new action exports.
 *
 * Job/step structure is asserted on the parsed workflow
 * (scripts/lib/workflow.mjs, #6393). The few checks about YAML comments (a
 * parser drops them) and file-wide absences stay raw-text checks on WORKFLOW.
 */
function jobOf(jobName) {
  const job = getJob(PARSED, jobName);
  if (!job) throw new Error(`ci.yml has no top-level \`${jobName}:\` job`);
  return job;
}

/**
 * The single step that mounts `.turbo/cache`, so `key:`/`restore-keys:`
 * assertions can't accidentally match the unrelated "Restore Prisma clients"
 * step's `key:` sitting in the same job.
 */
function turboCacheStep(job) {
  return job.steps.find((s) => String(s.with.path ?? "").includes(".turbo/cache"));
}

const CACHE_JOBS = ["prepare", "build", "test", "static-checks"];

describe("ci.yml turbo caching (local + remote)", () => {
  for (const job of CACHE_JOBS) {
    const step = turboCacheStep(jobOf(job));

    // ADR-079: every job restores; only prepare saves, in a separate step.
    it(`${job} job restores .turbo/cache without an implicit post-job save`, () => {
      expect(step).toBeDefined();
      expect(step.uses).toMatch(/^actions\/cache\/restore@/);
      expect(step.with.path).toMatch(/\.turbo\/cache/);
    });

    it(`${job} job's cache key includes the pnpm-lock.yaml hash and sha`, () => {
      const keyLine = step?.with.key;
      expect(keyLine).toBeDefined();
      expect(keyLine).toMatch(/turbo/);
      expect(keyLine).toMatch(/hashFiles\(\s*['"]pnpm-lock\.yaml['"]\s*\)/);
      expect(keyLine).toMatch(/github\.sha/);
    });

    it(`${job} job's restore-keys let a PR reuse a prior run's cache`, () => {
      expect(step?.with["restore-keys"]).toBeDefined();
    });

    it(`${job} job's restore-keys fall back past the lockfile generation (#10009)`, () => {
      const restoreKeys = String(step?.with["restore-keys"] ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);

      // The same-lockfile lineage must stay FIRST: actions/cache tries
      // restore-keys in order and takes the newest match, so this preserves
      // today's behaviour for every run whose lockfile is unchanged.
      expect(restoreKeys[0]).toMatch(/hashFiles\(\s*['"]pnpm-lock\.yaml['"]\s*\)/);

      // ...and a lockfile-independent fallback must follow it. Without one, a
      // lockfile commit matches no key at all and the job starts from an empty
      // .turbo/cache even though most task hashes are unchanged (159 of 165
      // for a leaf-package bump, 35 of 165 for a repo-wide toolchain one).
      // Measured cost over 2026-11-30..12-07, summing the five turbo jobs'
      // runner-seconds per run: the 9 runs first to use their lockfile blob
      // averaged 1442.9s against 719.1s for the other 376 — +723.8s each,
      // +6514s, 15.1 runner-min/day.
      expect(restoreKeys.length).toBeGreaterThanOrEqual(2);
      const fallback = restoreKeys[restoreKeys.length - 1];
      expect(fallback).not.toMatch(/hashFiles/);
      expect(fallback).toMatch(/turbo/);
    });
  }

  it("prepare prunes .turbo/cache after building library packages so the saved tarball stays bounded", () => {
    const prepareJob = jobOf("prepare");
    const buildIdx = prepareJob.steps.findIndex((s) => s.name === "Build library packages");
    const pruneIdx = prepareJob.steps.findIndex((s) =>
      String(s.run ?? "").includes("scripts/prune-turbo-cache.mjs")
    );
    expect(buildIdx).toBeGreaterThan(-1);
    expect(pruneIdx).toBeGreaterThan(buildIdx);
    expect(prepareJob.steps[pruneIdx].if).toBe("steps.filter.outputs.has_code == 'true'");
  });

  it("prepare saves the pruned snapshot on main only (#14050)", () => {
    // A save per PR push minted ~10 GB a day and LRU-evicted the per-task
    // `turbogha_*` entries lint and typecheck depend on.
    const { steps } = jobOf("prepare");
    const pruneIdx = steps.findIndex((s) =>
      String(s.run ?? "").includes("scripts/prune-turbo-cache.mjs")
    );
    const saveIdx = steps.findIndex((s) => String(s.uses ?? "").startsWith("actions/cache/save@"));
    expect(pruneIdx).toBeGreaterThan(-1);
    expect(saveIdx).toBeGreaterThan(pruneIdx);
    expect(steps[saveIdx].if).toBe(
      "steps.filter.outputs.has_code == 'true' && github.ref == 'refs/heads/main'"
    );
    expect(steps[saveIdx].with.path).toBe(".turbo/cache");
    expect(steps[saveIdx].with.key).toBe(turboCacheStep(jobOf("prepare")).with.key);
  });

  it("removes the dead Vercel TURBO_TOKEN login/link guards", () => {
    // #3388 replaced the always-inert (TURBO_TOKEN secret never set)
    // Vercel-token remote-cache path with rharkor/caching-for-turbo below.
    // The old guarded steps must not come back — they'd sit dead again,
    // and if `prepare` ever reacquired a raw TURBO_TOKEN/TURBO_TEAM job env
    // it would clobber the fixed values the new action exports.
    expect(WORKFLOW).not.toMatch(/if: env\.TURBO_TOKEN != ''/);
    expect(WORKFLOW).not.toMatch(/turbo login --token/);
    expect(WORKFLOW).not.toMatch(/turbo link --team/);
  });

  const REMOTE_CACHE_JOBS = ["static-checks", "build", "test"];

  for (const job of REMOTE_CACHE_JOBS) {
    it(`${job} job runs the pinned GitHub-Actions-backed turbo remote cache action`, () => {
      const uses = jobOf(job).steps.map((s) => s.uses ?? "");
      expect(uses.some((u) => /^rharkor\/caching-for-turbo@[0-9a-f]{40}$/.test(u))).toBe(true);
    });
  }

  it("annotates every rharkor/caching-for-turbo pin with a trailing version comment", () => {
    // Raw-text check: a YAML parser drops comments.
    const uses = WORKFLOW.split("\n").filter((l) => /uses:\s*rharkor\/caching-for-turbo@/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s*#/);
  });

  it("pins rharkor/caching-for-turbo to the same commit SHA everywhere it's used", () => {
    const pins = [...WORKFLOW.matchAll(/uses:\s*rharkor\/caching-for-turbo@([0-9a-f]{40})/g)].map(
      (m) => m[1]
    );
    expect(pins.length).toBeGreaterThanOrEqual(REMOTE_CACHE_JOBS.length);
    expect(new Set(pins).size).toBe(1);
  });
});
