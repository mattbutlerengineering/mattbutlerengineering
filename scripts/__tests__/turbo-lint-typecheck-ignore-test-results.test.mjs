import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * Root `turbo.json`'s `lint`/`typecheck` tasks list `e2e/**` as an input with
 * no negation, unlike `test`/`test:coverage`, which already exclude
 * `e2e/screenshots/**`. Playwright writes `e2e/test-results/.last-run.json`
 * (gitignored) on every local e2e run, in every app, so a dev who runs e2e
 * once and then `pnpm lint`/`pnpm typecheck` gets a cache miss on both tasks
 * for every app with an `e2e/` dir, even though nothing they can see changed.
 * Explicit turbo input globs do not respect .gitignore (see
 * `turbo-task-inputs.test.mjs`), so this does not self-heal.
 *
 * `apps/rialto-web` is the probe app: its tasks extend root's `lint`/
 * `typecheck` inputs via `$TURBO_EXTENDS$` with no exclusion of its own, so a
 * fix to root `turbo.json` alone must clear it here.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const PROBE_DIR = join(ROOT, "apps/rialto-web/e2e/test-results");
const PROBE_FILE = join(PROBE_DIR, ".last-run.json");
const PROBE_FILE_EXISTED = existsSync(PROBE_FILE);

function lintTypecheckInputPaths() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "lint", "typecheck", "--filter=@mbe/rialto-web", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const byTask = {};
  for (const t of tasks) {
    if (t.taskId === "@mbe/rialto-web#lint" || t.taskId === "@mbe/rialto-web#typecheck") {
      byTask[t.taskId] = Object.keys(t.inputs ?? {});
    }
  }
  return byTask;
}

afterEach(() => {
  if (!PROBE_FILE_EXISTED) rmSync(PROBE_FILE, { force: true });
});

describe("app lint/typecheck ignore Playwright's own gitignored test-results output", () => {
  it("never hashes e2e/test-results/.last-run.json into @mbe/rialto-web#lint or #typecheck", () => {
    mkdirSync(PROBE_DIR, { recursive: true });
    writeFileSync(PROBE_FILE, JSON.stringify({ status: "passed" }));

    const byTask = withTurboProbeLock(lintTypecheckInputPaths);

    for (const [taskId, inputs] of Object.entries(byTask)) {
      expect(
        inputs.some((p) => p.includes("test-results")),
        `${taskId}: ${inputs.join(", ")}`
      ).toBe(false);
    }
  });
});
