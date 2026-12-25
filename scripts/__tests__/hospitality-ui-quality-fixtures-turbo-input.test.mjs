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
 * Other suites `JSON.parse` `WATCHED_FILE` without taking the probe lock (e.g.
 * `ui-quality-ledger.test.mjs`), so the probe appends only a newline: the bytes
 * change, the parsed JSON does not. The `//` comment that
 * `edge-worker-turbo-inputs.test.mjs` appends would be a `SyntaxError` here.
 */
function appendWhitespaceProbe(target, fn) {
  const original = readFileSync(target);
  let result;
  let fnError;
  try {
    atomicWrite(target, Buffer.concat([original, Buffer.from("\n")]));
    result = { hashes: fn(), original, probed: readFileSync(target) };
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
    const mutated = appendWhitespaceProbe(join(ROOT, WATCHED_FILE), hospitalityTaskHashes);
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
      expect(
        mutated.hashes[task],
        `fixtures change did not move @mbe/hospitality#${task}`
      ).not.toBe(baseline[task]);
      expect(restored).toEqual(baseline);
    }
  );

  it("probes by appending only whitespace, so concurrent readers see the same JSON", () => {
    const { original, probed } = probes().mutated;
    expect(probed.subarray(0, original.length).equals(original)).toBe(true);
    expect(probed.subarray(original.length).toString("utf8")).toMatch(/^\s+$/);
    expect(JSON.parse(probed.toString("utf8"))).toEqual(JSON.parse(original.toString("utf8")));
  });
});
