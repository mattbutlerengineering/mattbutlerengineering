import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * `apps/hospitality/e2e/ui-quality-public-mock-coverage.test.ts` reads
 * `scripts/ui-quality/route-fixtures.json` via `readFileSync`, but
 * `apps/hospitality/turbo.json`'s `test` / `test:coverage` /
 * `test:coverage:shard1` / `test:coverage:shard2` tasks used only
 * `$TURBO_DEFAULT$` (package-local files only) with no `$TURBO_ROOT$`
 * entry for that file (#13847 item 1). A PR that edited only the fixtures
 * file left `@mbe/hospitality`'s test hashes unchanged, so turbo (and CI)
 * could replay a cached pass instead of re-running a suite whose outcome
 * can change with that file.
 *
 * Mirrors the A/B/A dry-run hash probe pattern from
 * `scripts/__tests__/edge-worker-turbo-inputs.test.mjs` (#13744, the same
 * defect class in `@mbe/edge-worker`), holding `withTurboProbeLock` across
 * baseline, mutation, and restore (#12229).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const WATCHED_FILE = "scripts/ui-quality/route-fixtures.json";
const TASKS = ["test", "test:coverage", "test:coverage:shard1", "test:coverage:shard2"];

function hospitalityTaskHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", ...TASKS, "--filter=@mbe/hospitality", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (task) => {
    const found = tasks.find((t) => t.taskId === `@mbe/hospitality#${task}`);
    if (!found) throw new Error(`dry-run has no task @mbe/hospitality#${task}`);
    return found.hash;
  };
  return Object.fromEntries(TASKS.map((task) => [task, hashOf(task)]));
}

function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-input-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/**
 * `WATCHED_FILE` is strict JSON with no comment syntax, and
 * `apps/hospitality/e2e/ui-quality-public-mock-coverage.test.ts` (and any
 * other suite that races it under an unfiltered `turbo run test`, e.g.
 * `nightly-compliance.yml`) `JSON.parse`s it at describe-block setup. A
 * trailing `//` comment, valid for every other file the mirrored
 * `edge-worker-turbo-inputs.test.mjs` pattern probes, is invalid here and
 * would throw a `SyntaxError` in a concurrent reader caught mid-mutation.
 * Round-trip through `JSON.parse`/`JSON.stringify` with a throwaway key
 * instead, so the file stays valid JSON for the whole mutation window.
 */
function mutateJsonProbe(target, fn) {
  const original = readFileSync(target);
  const parsed = JSON.parse(original.toString("utf8"));
  const mutated = { ...parsed, __turboInputHashProbe: `${process.pid}-${Date.now()}` };
  let result;
  let fnError;
  try {
    atomicWrite(target, JSON.stringify(mutated, null, 2) + "\n");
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
function probes() {
  snapshot ??= withTurboProbeLock(() => {
    const baseline = hospitalityTaskHashes();
    const mutated = mutateJsonProbe(join(ROOT, WATCHED_FILE), hospitalityTaskHashes);
    const restored = hospitalityTaskHashes();
    return { baseline, mutated, restored };
  });
  return snapshot;
}

describe("@mbe/hospitality test tasks see scripts/ui-quality/route-fixtures.json", () => {
  it.each(TASKS)(
    "moves the %s hash when the fixtures file changes and restores cleanly",
    { timeout: 120_000 },
    (task) => {
      const { baseline, mutated, restored } = probes();
      expect(mutated[task], `fixtures change did not move @mbe/hospitality#${task}`).not.toBe(
        baseline[task]
      );
      expect(restored).toEqual(baseline);
    }
  );
});
