import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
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

/** A package with its own external deps, and one that does not depend on it. */
const PROBED = "@mbe/sentry";
const UNRELATED = "@mbe/types";

function dryRun() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache, even if CI has one configured.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test:coverage", `--filter=${PROBED}`, `--filter=${UNRELATED}`, "--dry-run=json"],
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
    globalFiles: Object.keys(parsed.globalCacheInputs.files),
    hashOfExternalDependencies: parsed.globalCacheInputs.hashOfExternalDependencies,
  };
}

function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-lockfile-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/**
 * Apply `mutate` to the lockfile's text, run `fn`, restore byte-identically.
 *
 * The restore is asserted, not assumed: a probe that left the lockfile edited
 * would poison every later hash read in this checkout.
 */
function withMutatedLockfile(mutate, fn) {
  return withTurboProbeLock(() => {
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
    expect(readFileSync(LOCKFILE).equals(original)).toBe(true);
    if (fnError) throw fnError;
    return result;
  });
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

describe("pnpm-lock.yaml is not a turbo globalDependencies entry", () => {
  it("is absent from the resolved global file inputs", () => {
    expect(withTurboProbeLock(dryRun).globalFiles).not.toContain("pnpm-lock.yaml");
  });

  it("leaves every task hash untouched on a semantically inert lockfile edit", () => {
    const before = withTurboProbeLock(dryRun);
    const after = withMutatedLockfile(
      (text) => `${text}\n# turbo lockfile probe\n`,
      () => dryRun()
    );
    expect(after.probed).toBe(before.probed);
    expect(after.unrelated).toBe(before.unrelated);
  });

  it("still rotates every task hash on a root-importer dependency change", () => {
    const before = withTurboProbeLock(dryRun);
    const after = withMutatedLockfile(
      (text) => bumpImporterDependency(text, "."),
      () => dryRun()
    );
    expect(after.hashOfExternalDependencies).not.toBe(before.hashOfExternalDependencies);
    expect(after.probed).not.toBe(before.probed);
    expect(after.unrelated).not.toBe(before.unrelated);
  });

  it("rotates only the package whose own dependency changed", () => {
    const before = withTurboProbeLock(dryRun);
    const after = withMutatedLockfile(
      (text) => bumpImporterDependency(text, "packages/sentry"),
      () => dryRun()
    );
    expect(after.probed).not.toBe(before.probed);
    expect(after.unrelated).toBe(before.unrelated);
  });
});
