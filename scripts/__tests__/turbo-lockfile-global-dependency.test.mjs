import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * `pnpm-lock.yaml` must NOT be a root `turbo.json` `globalDependencies` entry.
 *
 * The defect this pins, measured on 2026-11-30 (#10009): every one of the 28
 * `test:coverage` tasks in CI's `Test (Node 22, rest)` leg was a cache MISS on
 * two independent runs — the PR run `46487831124` and `main`'s own push run
 * `46487982771` — while all 20 `build`/`db:generate` tasks in the same runs
 * HIT. `build` hits are intra-run (the `prepare` job builds the library
 * packages and saves the `github.sha`-keyed `.turbo/cache` entry the test legs
 * restore), so a `test:coverage` entry can only ever come from an earlier
 * commit's run. None did: across the consecutive `main` push runs
 * `46481301188` and `46487982771`, ZERO tasks missed twice under the same
 * hash, i.e. every task hash rotated on every commit. The commit between those
 * two runs is `03c6d735` ("chore(deps): bump the dev-deps group"), which
 * changed `pnpm-lock.yaml` — so every entry the earlier run saved was already
 * dead when the later one read it.
 *
 * The cause is the `globalDependencies` entry. It hashes the lockfile's BYTES
 * into the global hash, so any commit touching `pnpm-lock.yaml` rotates every
 * task hash in the workspace — and this repo merges dependency bumps several
 * times a day (#10720, #10721, #10722, #10723, #10727, #10728 inside twelve
 * commits), so no `test:coverage` entry ever survives long enough to be read.
 * `turbo-task-inputs.test.mjs` recorded the symptom ("measured 0/29
 * `test:coverage` cache hits on `main`") without naming this cause.
 *
 * Removing the entry loses NOTHING, because turbo hashes the lockfile's
 * SEMANTICS on its own, on both axes, and the second and third tests below
 * pin exactly that:
 *   - root-importer dependency changes land in
 *     `globalCacheInputs.hashOfExternalDependencies`, which is global, so a
 *     shared tool bump (vitest, typescript) still rotates every task; and
 *   - a package's own dependency changes land in that package's per-task
 *     `hashOfExternalDependencies`, so a bump for one package rotates that
 *     package and leaves the rest cacheable.
 * Only the lockfile's textual bytes stop being hashed, and a byte that moves
 * no resolved version changes no test's behaviour. Re-adding the entry makes
 * the first test fail; weakening turbo's semantic hashing makes the second or
 * third fail.
 *
 * These tests probe the REAL hashing pipeline (`turbo --dry-run=json`), never
 * turbo.json's text, and mutate the lockfile under the shared probe lock with
 * a byte-checked restore, exactly as `turbo-task-inputs.test.mjs` does.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const LOCKFILE = join(ROOT, "pnpm-lock.yaml");

/** A package with its own external deps, one that does not depend on it, and scripts. */
const PROBED = "@mbe/sentry";
const UNRELATED = "@mbe/types";
const SCRIPTS = "@mbe/scripts";

function dryRun() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache, even if CI has one configured.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    [
      "run",
      "test:coverage",
      `--filter=${PROBED}`,
      `--filter=${UNRELATED}`,
      `--filter=${SCRIPTS}`,
      "--dry-run=json",
    ],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const parsed = JSON.parse(stdout);
  const hashOf = (pkg) => {
    const task = parsed.tasks.find((t) => t.package === pkg && t.task === "test:coverage");
    if (!task) throw new Error(`dry-run has no ${pkg}#test:coverage`);
    return task.hash;
  };
  return {
    probed: hashOf(PROBED),
    unrelated: hashOf(UNRELATED),
    scripts: hashOf(SCRIPTS),
    probedInputs: Object.keys(
      parsed.tasks.find((t) => t.package === PROBED && t.task === "test:coverage")?.inputs ?? {}
    ),
    globalFiles: Object.keys(parsed.globalCacheInputs.files),
    globalEnvConfigured: parsed.globalCacheInputs.environmentVariables?.configured ?? [],
    hashOfExternalDependencies: parsed.globalCacheInputs.hashOfExternalDependencies,
  };
}

/**
 * Paths build/test tooling writes into at runtime — all gitignored, all hashed
 * anyway when an explicit glob matches them (#4644). Kept identical in spirit
 * to `turbo-task-inputs.test.mjs`'s constant of the same name, which pins this
 * property for TASK inputs; this file pins it for the GLOBAL inputs.
 */
const RUNTIME_WRITTEN_PATH =
  /(^|\/)(\.turbo|node_modules|coverage|test-results|dist|playwright-report|storybook-static)\//;

/** A log file inside `packages/config/.turbo/`, as turbo streams one per task. */
const CONFIG_TURBO_DIR = join(ROOT, "packages/config/.turbo");
const CONFIG_TASK_LOG = join(CONFIG_TURBO_DIR, `turbo-probe-${process.pid}.log`);

/** Documentation inside `packages/config/**`, read by no test as a fixture. */
const CONFIG_DOC = join(ROOT, "packages/config/CLAUDE.md");

/**
 * Run `fn` with a turbo task log present under `packages/config/.turbo/`.
 *
 * This is what turbo itself does to the tree the moment `@mbe/config#lint`
 * runs, so the probe reproduces the mid-job state rather than simulating it.
 *
 * Teardown removes ONLY the planted file, never the directory, even when this
 * probe created it. Removing the directory would delete a concurrently
 * running task's own log: CI's `rest` leg runs
 * `turbo test:coverage --concurrency=2` over both `@mbe/config` and
 * `@mbe/scripts`, `packages/config/.turbo` does not exist on a fresh runner,
 * and turbo streams `packages/config/.turbo/turbo-test:coverage.log` into it
 * while this probe holds it -- a log that task's cache artifact archives, so
 * the save would read a path this teardown had unlinked. That is the hazard
 * #10752 fixed for `packages/config/coverage/`, one directory over. An
 * orphaned empty `.turbo/` is gitignored and turbo reuses it.
 */
function withConfigTaskLog(fn) {
  mkdirSync(CONFIG_TURBO_DIR, { recursive: true });
  try {
    writeFileSync(CONFIG_TASK_LOG, `cache miss, executing ${Date.now()}\n`);
    return fn();
  } finally {
    rmSync(CONFIG_TASK_LOG, { force: true });
  }
}

function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-lockfile-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/**
 * Apply `mutate` to the lockfile's text, run `fn`, restore byte-identically.
 * Caller must already hold `withTurboProbeLock`.
 *
 * The restore is asserted, not assumed: a probe that left the lockfile edited
 * would poison every later hash read in this checkout.
 */
function mutateLockfile(mutate, fn) {
  const original = readFileSync(LOCKFILE);
  const mutated = mutate(original.toString("utf8"));
  if (mutated === original.toString("utf8")) {
    throw new Error("lockfile probe mutation changed nothing");
  }
  let result;
  let fnError;
  try {
    atomicWrite(LOCKFILE, mutated);
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    atomicWrite(LOCKFILE, original);
  }
  if (!readFileSync(LOCKFILE).equals(original)) {
    // Restore failure outranks any assertion error from `fn`: a dirty
    // `pnpm-lock.yaml` poisons every later hash read in the checkout. The
    // outranked error rides along as `cause` rather than being swallowed,
    // exactly as `appendProbe` in `turbo-task-inputs.test.mjs` does.
    throw new Error("failed to restore pnpm-lock.yaml byte-identically", {
      cause: fnError,
    });
  }
  if (fnError) throw fnError;
  return result;
}

/**
 * Append a line to `packages/config/CLAUDE.md`, run `fn`, restore byte-identically.
 * Caller must already hold `withTurboProbeLock`.
 */
function mutateConfigDoc(fn) {
  const original = readFileSync(CONFIG_DOC);
  const mutated = `${original.toString("utf8")}\n<!-- turbo config-doc probe -->\n`;
  let result;
  let fnError;
  try {
    atomicWrite(CONFIG_DOC, mutated);
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    atomicWrite(CONFIG_DOC, original);
  }
  if (!readFileSync(CONFIG_DOC).equals(original)) {
    throw new Error("failed to restore packages/config/CLAUDE.md byte-identically", {
      cause: fnError,
    });
  }
  if (fnError) throw fnError;
  return result;
}

/** Bump the resolved version of the first dependency of one importer block. */
function bumpImporterDependency(text, importer) {
  const start = text.indexOf(`\n  ${importer}:\n`);
  if (start === -1) throw new Error(`lockfile has no importer ${importer}`);
  const versionAt = text.indexOf("\n        version: ", start);
  if (versionAt === -1) {
    throw new Error(`importer ${importer} has no resolved version line`);
  }
  const lineEnd = text.indexOf("\n", versionAt + 1);
  const line = text.slice(versionAt + 1, lineEnd);
  // Prefix the version with a digit no real version starts with, so the string
  // is a different resolution without having to know the current one.
  const bumped = line.replace(/version: /, "version: 9");
  return text.slice(0, versionAt + 1) + bumped + text.slice(lineEnd);
}

/**
 * Baseline, every lockfile/config mutation, and the final A/B/A restore read —
 * all inside ONE `withTurboProbeLock` acquisition.
 *
 * Shares one baseline across all 11 tests (cutting 16 dry-runs + 15 locks down
 * to 8 dry-runs + 1 lock) AND closes the cross-lock race (#12229) where a
 * parallel worker mutating a tracked file could land between a separate
 * `before` lock and a mutation lock.
 */
let probeSnapshot;
function getProbeSnapshot() {
  if (probeSnapshot) return probeSnapshot;
  probeSnapshot = withTurboProbeLock(() => {
    const baseline = dryRun();
    const inertLockfile = mutateLockfile((text) => `${text}\n# turbo lockfile probe\n`, dryRun);
    const rootBump = mutateLockfile((text) => bumpImporterDependency(text, "."), dryRun);
    const sentryBump = mutateLockfile(
      (text) => bumpImporterDependency(text, "packages/sentry"),
      dryRun
    );
    const resolutionOnly = mutateLockfile((text) => {
      // Check the raw result BEFORE adding the needle's length: a missing
      // needle gives -1, and -1 + 11 is 10, so an `at <= 0` guard never
      // fires and the insertion lands inside the lockfileVersion header —
      // corrupting the file while the test still passes, because any byte
      // change moves the hash. Same shape as `bumpImporterDependency`.
      const found = text.indexOf("\npackages:\n");
      if (found === -1) throw new Error("lockfile has no packages: section");
      const at = found + "\npackages:\n".length;
      return (
        text.slice(0, at) +
        "\n  fast-uri@3.1.0:\n    resolution: {integrity: sha512-probe==}\n" +
        text.slice(at)
      );
    }, dryRun);
    const withTaskLog = withConfigTaskLog(dryRun);
    const withConfigDoc = mutateConfigDoc(dryRun);
    const restored = dryRun();
    return {
      baseline,
      inertLockfile,
      rootBump,
      sentryBump,
      resolutionOnly,
      withTaskLog,
      withConfigDoc,
      restored,
    };
  });
  return probeSnapshot;
}

describe("pnpm-lock.yaml is not a turbo globalDependencies entry", () => {
  it("is absent from the resolved global file inputs", () => {
    expect(getProbeSnapshot().baseline.globalFiles).not.toContain("pnpm-lock.yaml");
  });

  it(
    "leaves every task hash untouched on a semantically inert lockfile edit",
    { timeout: 120_000 },
    () => {
      const { baseline, inertLockfile } = getProbeSnapshot();
      expect(inertLockfile.probed).toBe(baseline.probed);
      expect(inertLockfile.unrelated).toBe(baseline.unrelated);
    }
  );

  it(
    "still rotates every task hash on a root-importer dependency change",
    { timeout: 120_000 },
    () => {
      const { baseline, rootBump, restored } = getProbeSnapshot();
      expect(rootBump.hashOfExternalDependencies).not.toBe(baseline.hashOfExternalDependencies);
      expect(rootBump.probed).not.toBe(baseline.probed);
      expect(rootBump.unrelated).not.toBe(baseline.unrelated);
      // A/B/A, for the same reason as above: all three assertions here are
      // one-sided inequalities, so ambient churn would satisfy them.
      expect(restored.probed).toBe(baseline.probed);
    }
  );

  it("rotates only the package whose own dependency changed", { timeout: 120_000 }, () => {
    const { baseline, sentryBump } = getProbeSnapshot();
    expect(sentryBump.probed).not.toBe(baseline.probed);
    expect(sentryBump.unrelated).toBe(baseline.unrelated);
  });
});

/**
 * The exception that makes the change above safe, and the hole it opened
 * before this suite caught it.
 *
 * `@mbe/scripts` holds four CVE-floor guards that read `pnpm-lock.yaml` as
 * DATA: `fast-uri-override-floor.test.mjs`,
 * `minimatch-glob-override-floor.test.mjs`,
 * `http-cache-semantics-override.test.mjs` and
 * `opentelemetry-api-override-pin.test.mjs`. Each greps the lockfile text for
 * a resolution below its CVE floor. Removing the global entry took away the
 * only input that hashed the lockfile into their task, and turbo's per-package
 * `hashOfExternalDependencies` does NOT close the gap: it covers only that
 * package's own dependency closure, and these guards assert about OTHER
 * packages' resolutions.
 *
 * `scripts/turbo.json` now lists `$TURBO_ROOT$/pnpm-lock.yaml` in `test` and
 * `test:coverage` inputs, which restores the guard for the one package that
 * needs it and leaves the other 27 `test:coverage` tasks cacheable.
 */
describe("the packages that read the lockfile as data still rehash on it", () => {
  it(
    "@mbe/scripts#test:coverage rotates on a lockfile-only resolution change",
    { timeout: 120_000 },
    () => {
      const { baseline, resolutionOnly, restored } = getProbeSnapshot();
      expect(resolutionOnly.scripts).not.toBe(baseline.scripts);
      // A/B/A: after the byte-checked restore the hash must return to the
      // baseline, which proves the move came from the probe and not from
      // ambient churn.
      expect(restored.scripts).toBe(baseline.scripts);
    }
  );
});

/**
 * Patch CONTENT must be hashed by something.
 */
describe("patch content is a global hash input", () => {
  it("resolves patches/** into the global file inputs", () => {
    const files = getProbeSnapshot().baseline.globalFiles;
    expect(files.some((f) => f.startsWith("patches/"))).toBe(true);
  });
});

/**
 * The global hash may not depend on a file that tooling writes at runtime.
 */
describe("the global hash inputs contain no runtime-written path", () => {
  it("resolves no runtime-written path into the global file inputs", () => {
    // Probed with a task log PRESENT. Read against whatever the tree happens
    // to hold, this assertion passes on a checkout where no turbo task has
    // run yet — exactly the state a fresh CI job starts in — so it would have
    // been green before the fix and pinned nothing.
    const offenders = getProbeSnapshot().withTaskLog.globalFiles.filter((p) =>
      RUNTIME_WRITTEN_PATH.test(p)
    );
    expect(offenders).toEqual([]);
  });

  it("scopes packages/config out of globalFiles and into task inputs (ADR-077)", () => {
    const { globalFiles, probedInputs } = getProbeSnapshot().baseline;
    expect(globalFiles.filter((f) => f.startsWith("packages/config/"))).toEqual([]);
    expect(probedInputs).toContain("../config/vitest/base.js");
  });

  it("does not hash TURBO_TOKEN or TURBO_TEAM into globalCacheInputs (ADR-077)", () => {
    const configured = getProbeSnapshot().baseline.globalEnvConfigured;
    const joined = JSON.stringify(configured);
    expect(joined).not.toContain("TURBO_TOKEN");
    expect(joined).not.toContain("TURBO_TEAM");
  });

  it(
    "leaves every task hash untouched when a turbo task log appears mid-run",
    { timeout: 120_000 },
    () => {
      const { baseline, withTaskLog } = getProbeSnapshot();
      expect(withTaskLog.globalFiles).toEqual(baseline.globalFiles);
      expect(withTaskLog.probed).toBe(baseline.probed);
      expect(withTaskLog.unrelated).toBe(baseline.unrelated);
    }
  );
});

/**
 * `packages/config/**`'s own documentation carries no runtime behaviour.
 */
describe("packages/config's documentation is not a global hash input", () => {
  it("resolves no markdown file under packages/config into the global file inputs", () => {
    const files = getProbeSnapshot().baseline.globalFiles;
    expect(files.filter((p) => p.startsWith("packages/config/") && p.endsWith(".md"))).toEqual([]);
  });

  it(
    "leaves every task hash untouched on a packages/config doc-only edit",
    { timeout: 120_000 },
    () => {
      const { baseline, withConfigDoc, restored } = getProbeSnapshot();
      expect(withConfigDoc.probed).toBe(baseline.probed);
      expect(withConfigDoc.unrelated).toBe(baseline.unrelated);
      // A/B/A, for the same reason as the lockfile probes above.
      expect(restored.probed).toBe(baseline.probed);
    }
  );
});
