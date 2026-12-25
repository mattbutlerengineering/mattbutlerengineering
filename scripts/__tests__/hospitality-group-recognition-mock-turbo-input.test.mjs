import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * `apps/hospitality/e2e/fixtures/group-recognition-mock.test.ts` guards the
 * hidden group-recognition mock body shared by `e2e/visual.spec.ts` and
 * `e2e/locale-sweep.spec.ts`. Turbo's `test` / `test:coverage` /
 * `test:coverage:shard1` / `test:coverage:shard2` inputs exclude `.spec.ts`
 * files, so the mock body lives in the hashed non-spec module
 * `apps/hospitality/e2e/fixtures/group-recognition-mock.ts` (#13859). A change
 * to that module must move all four hashes or CI could replay a cached pass.
 *
 * Mirrors the A/B/A dry-run hash probe pattern from
 * `scripts/__tests__/hospitality-ui-quality-fixtures-turbo-input.test.mjs`,
 * holding `withTurboProbeLock` across baseline, mutation, and restore (#12229).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const WATCHED_FILE = "apps/hospitality/e2e/fixtures/group-recognition-mock.ts";
const TASKS = ["test", "test:coverage", "test:coverage:shard1", "test:coverage:shard2"];
const SCRIPTS_TASKS = ["test", "test:coverage"];
const SPEC_FILES = [
  "apps/hospitality/e2e/visual.spec.ts",
  "apps/hospitality/e2e/locale-sweep.spec.ts",
];

function dryRun(pkg, taskNames) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", ...taskNames, `--filter=${pkg}`, "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  return (task) => {
    const found = tasks.find((t) => t.taskId === `${pkg}#${task}`);
    if (!found) throw new Error(`dry-run has no task ${pkg}#${task}`);
    return found;
  };
}

const dryRunTask = (pkg, task) => dryRun(pkg, [task])(task);

function hospitalityTaskHashes() {
  const taskOf = dryRun("@mbe/hospitality", TASKS);
  return Object.fromEntries(TASKS.map((task) => [task, taskOf(task).hash]));
}

function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-input-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/** Appending a `//` comment keeps the module valid TypeScript for concurrent runs. */
function appendProbe(target, fn) {
  const original = readFileSync(target);
  let result;
  let fnError;
  const tag = `turbo-input-hash-probe ${process.pid}-${Date.now()}`;
  try {
    atomicWrite(target, Buffer.concat([original, Buffer.from(`\n// ${tag}\n`)]));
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
    const mutated = appendProbe(join(ROOT, WATCHED_FILE), hospitalityTaskHashes);
    const restored = hospitalityTaskHashes();
    return { baseline, mutated, restored };
  });
  return snapshot;
}

describe("@mbe/hospitality test tasks see the shared group-recognition mock module", () => {
  it.each(TASKS)(
    "moves the %s hash when the mock module changes and restores cleanly",
    { timeout: 120_000 },
    (task) => {
      const { baseline, mutated, restored } = probes();
      expect(mutated[task], `${WATCHED_FILE} did not move @mbe/hospitality#${task}`).not.toBe(
        baseline[task]
      );
      expect(restored).toEqual(baseline);
    }
  );
});

// The specs themselves are not hospitality test inputs, so their wiring is
// guarded by hospitality-guest-mock-wiring.test.mjs in @mbe/scripts. Reads the
// dry-run input list rather than mutating a spec: that package hashes all of
// apps/**, where concurrent lanes write caches that would move an A/B/A hash.
describe("@mbe/scripts test tasks hash the specs whose guest mocks they guard", () => {
  it.each(SCRIPTS_TASKS)("lists both specs as %s inputs", { timeout: 120_000 }, (task) => {
    const inputs = Object.keys(dryRunTask("@mbe/scripts", task).inputs);

    expect(inputs).toEqual(expect.arrayContaining(SPEC_FILES.map((file) => `../${file}`)));
  });
});
