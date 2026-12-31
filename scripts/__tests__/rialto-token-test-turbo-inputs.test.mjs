import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * apps/rialto-web's src/undefined-tokens.test.ts and apps/hospitality's
 * src/rialto-token-references.test.ts both readFileSync every
 * packages/rialto/src/**\/*.{css,ts,tsx} file at runtime, via a path resolved
 * from __dirname rather than a static import specifier or a "scripts/…"
 * string literal. turbo-out-of-package-inputs.test.mjs's import-graph scanner
 * only follows `from`/`import()` specifiers and "scripts/…" literals, so it
 * cannot see this read. Without packages/rialto/src declared as a turbo input
 * for these packages' test/test:coverage tasks, editing or removing a rialto
 * design token replayed each package's cached green run instead of re-running
 * the test that checks for exactly that.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PACKAGES = ["apps/rialto-web", "apps/hospitality"];
const TASKS = ["test", "test:coverage"];

function turboInputs(task) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const out = execFileSync(
    resolve(ROOT, "node_modules/.bin/turbo"),
    ["run", task, "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 }
  );
  return JSON.parse(out).tasks.filter((t) => t.task === task);
}

const RIALTO_SRC_FILES = execFileSync("git", ["ls-files", "-z", "packages/rialto/src"], {
  cwd: ROOT,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean)
  .filter((f) => /\.(css|tsx?)$/.test(f));

// Sanity check on the fixture itself: if this were ever empty, every
// assertion below would vacuously pass.
if (RIALTO_SRC_FILES.length === 0) {
  throw new Error("packages/rialto/src has no tracked .css/.ts/.tsx files to check against");
}

const tasksBy = Object.fromEntries(TASKS.map((task) => [task, turboInputs(task)]));

describe.each(PACKAGES)("%s's test tasks hash packages/rialto/src", (dir) => {
  it.each(TASKS)("%s inputs include every rialto/src css/ts/tsx file", (task) => {
    const entry = tasksBy[task].find((t) => t.directory === dir);
    const inputs = new Set(
      Object.keys(entry.inputs).map((k) => relative(ROOT, resolve(ROOT, dir, k)))
    );
    const missing = RIALTO_SRC_FILES.filter((f) => !inputs.has(f));
    expect(missing).toEqual([]);
  });
});
