import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * `@mbe/edge-worker`'s `test` / `test:coverage` turbo hashes must respond to
 * every cross-package file the suite reads or imports, as well as its own
 * package-local files (#13744).
 *
 * Root `turbo.json` gives `test` / `test:coverage` a bare `$TURBO_DEFAULT$`,
 * which hashes only `infrastructure/worker/**`. Without
 * `infrastructure/worker/turbo.json`, a route added to
 * `apps/hospitality/src/main.tsx` (as in #13663) left `@mbe/edge-worker#test`'s
 * hash unchanged, so CI and local turbo runs could serve a stale green while
 * `vitest run hospitality-routes.test.js` failed.
 *
 * Mirrors the A/B/A dry-run hash probe pattern from
 * `scripts/__tests__/turbo-task-inputs.test.mjs`, holding `withTurboProbeLock`
 * across baseline, mutations, and restore (#12229).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");

const WATCHED_FILES = [
  "apps/hospitality/src/main.tsx",
  "apps/gen/src/routes.tsx",
  "apps/marketing/public/sitemap.xml",
  "apps/marketing/src/utils/route-meta-data.ts",
  ".github/workflows/pulumi-up.yml",
  "packages/types/src/schemas/health-system.ts",
  "infrastructure/worker/hospitality-routes.js",
];

function workerTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/edge-worker", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/edge-worker#test"),
    coverage: hashOf("@mbe/edge-worker#test:coverage"),
  };
}

function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-input-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

function probeComment(filePath) {
  const tag = `turbo-input-hash-probe ${process.pid}-${Date.now()}`;
  if (filePath.endsWith(".xml")) return `\n<!-- ${tag} -->\n`;
  if (filePath.endsWith(".yml")) return `\n# ${tag}\n`;
  return `\n// ${tag}\n`;
}

function appendProbe(target, fn) {
  const original = readFileSync(target);
  let result;
  let fnError;
  try {
    atomicWrite(target, Buffer.concat([original, Buffer.from(probeComment(target))]));
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    atomicWrite(target, original);
  }
  if (!readFileSync(target).equals(original)) {
    throw new Error(`failed to restore ${target} byte-identically`, { cause: fnError });
  }
  if (fnError) throw fnError;
  return result;
}

let snapshot;
function workerProbes() {
  snapshot ??= withTurboProbeLock(() => {
    const baseline = workerTestHashes();
    const mutated = new Map();
    for (const rel of WATCHED_FILES) {
      mutated.set(rel, appendProbe(join(ROOT, rel), workerTestHashes));
    }
    const restored = workerTestHashes();
    return { baseline, mutated, restored };
  });
  return snapshot;
}

describe("@mbe/edge-worker test/test:coverage turbo hashes see cross-package and local inputs", () => {
  it.each(WATCHED_FILES)(
    "moves both hashes when %s changes and restores cleanly",
    { timeout: 120_000 },
    (rel) => {
      const { baseline, mutated, restored } = workerProbes();
      const after = mutated.get(rel);
      expect(after.test, `${rel} did not move @mbe/edge-worker#test`).not.toBe(baseline.test);
      expect(after.coverage, `${rel} did not move @mbe/edge-worker#test:coverage`).not.toBe(
        baseline.coverage
      );
      expect(restored).toEqual(baseline);
    }
  );
});
