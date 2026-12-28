import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `apps/hospitality/e2e/ui-quality-public-mock-coverage.test.ts` reads
 * `scripts/ui-quality/route-fixtures.json` via `readFileSync`, but
 * `apps/hospitality/turbo.json`'s `test` / `test:coverage` /
 * `test:coverage:shard1` / `test:coverage:shard2` tasks used only
 * `$TURBO_DEFAULT$` (package-local files only) with no `$TURBO_ROOT$`
 * entry for that file (#13847 item 1). A PR that edited only the fixtures
 * file left `@mbe/hospitality`'s test hashes unchanged, so turbo (and CI)
 * could replay a cached pass instead of re-running a suite whose outcome
 * can change with that file. The same test imports
 * `scripts/ui-quality/ledger-audit.mjs` (#13847 item 2), so it is checked too.
 *
 * Reads the dry-run input list instead of editing the watched files and
 * comparing hashes: the pre-push hook runs this suite in parallel with
 * `prettier --check`, which failed on the temporarily edited JSON (#14217).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const WATCHED_FILES = [
  "scripts/ui-quality/route-fixtures.json",
  "scripts/ui-quality/ledger-audit.mjs",
];
const TASKS = ["test", "test:coverage", "test:coverage:shard1", "test:coverage:shard2"];

const identities = () =>
  WATCHED_FILES.map((file) => {
    const { ino, mtimeMs } = statSync(join(ROOT, file));
    return { file, ino, mtimeMs };
  });
const identitiesAtLoad = identities();

let tasks;
function inputsOf(task) {
  if (!tasks) {
    const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
    delete env.TURBO_TOKEN;
    delete env.TURBO_TEAM;
    const stdout = execFileSync(
      TURBO_BIN,
      ["run", ...TASKS, "--filter=@mbe/hospitality", "--dry-run=json"],
      { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
    );
    tasks = JSON.parse(stdout).tasks;
  }
  const found = tasks.find((t) => t.taskId === `@mbe/hospitality#${task}`);
  if (!found) throw new Error(`dry-run has no task @mbe/hospitality#${task}`);
  return Object.keys(found.inputs);
}

describe.each(TASKS)("@mbe/hospitality#%s", (task) => {
  it.each(WATCHED_FILES)("hashes %s", { timeout: 120_000 }, (file) => {
    expect(inputsOf(task)).toContain(`../../${file}`);
  });
});

// Runs last: vitest runs a file's tests in declaration order.
it("leaves the tracked files it checks untouched (#14217)", () => {
  expect(identities()).toEqual(identitiesAtLoad);
});
