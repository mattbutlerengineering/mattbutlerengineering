import { describe, it, expect } from "vitest";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../../scripts/lib/turbo-probe-lock.mjs";

/**
 * `@mbe/edge-worker#test` reads several files OUTSIDE `infrastructure/worker/**`
 * at runtime (`hospitality-routes.test.js` cross-checks `apps/hospitality/src/main.tsx`,
 * `gen-routes.test.js` reads `apps/gen/src/routes.tsx`, `marketing-routes.test.js` and
 * `rialto-routes.test.js` read `apps/marketing/public/sitemap.xml`,
 * `marketing-routes.test.js` also reads `apps/marketing/src/utils/route-meta-data.ts`,
 * and `workerd-smoke.test.js` reads `.github/workflows/pulumi-up.yml`), but this
 * package had no `turbo.json` narrowing its `test` task inputs (#13744). Turbo
 * hashed only this package's own tree, so a route added to `main.tsx` alone left
 * the task hash byte-identical — `main`'s own CI (and anyone's local cached run)
 * could silently serve a stale green for a real route-matcher drift
 * (reproduced on `main`@b3b1c76, before #13743 fixed that specific drift).
 * `infrastructure/worker/turbo.json` fixes it by declaring every cross-package
 * file this suite's own `readFileSync` calls reach as an input.
 *
 * This probes the REAL hashing pipeline (`turbo --dry-run=json`), not
 * `turbo.json`'s text: mutate a watched file (atomic rename, byte-checked
 * restore in `finally`), re-hash, assert the hash moved.
 */

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");

const CROSS_PACKAGE_INPUTS = [
  "apps/hospitality/src/main.tsx",
  "apps/gen/src/routes.tsx",
  "apps/marketing/public/sitemap.xml",
  "apps/marketing/src/utils/route-meta-data.ts",
  ".github/workflows/pulumi-up.yml",
];

function testTaskHash() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "--filter=@mbe/edge-worker", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const task = tasks.find((t) => t.taskId === "@mbe/edge-worker#test");
  if (!task) throw new Error("dry-run has no task @mbe/edge-worker#test");
  return task.hash;
}

/**
 * Append an inert comment to `target` via write-to-temp + rename (so a
 * concurrent reader never observes a partial write), run `fn`, restore the
 * original bytes in `finally` regardless of how `fn` ends.
 */
function appendProbe(target, fn) {
  const original = readFileSync(target);
  const tmp = join(dirname(target), `.turbo-input-probe-${process.pid}`);
  let result;
  let fnError;
  try {
    const comment = target.endsWith(".xml")
      ? `<!-- turbo-input-hash-probe ${process.pid}-${Date.now()} -->\n`
      : `\n// turbo-input-hash-probe ${process.pid}-${Date.now()}\n`;
    writeFileSync(tmp, Buffer.concat([original, Buffer.from(comment)]));
    renameSync(tmp, target);
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    writeFileSync(tmp, original);
    renameSync(tmp, target);
  }
  if (!readFileSync(target).equals(original)) {
    throw new Error(`failed to restore ${target} byte-identically`, { cause: fnError });
  }
  if (fnError) throw fnError;
  return result;
}

/** Baseline and mutated hash, read back to back under ONE lock (#12229 lesson). */
function probeAgainstBaseline(target) {
  return withTurboProbeLock(() => ({
    baseline: testTaskHash(),
    mutated: appendProbe(target, testTaskHash),
  }));
}

describe("@mbe/edge-worker#test turbo inputs (#13744)", () => {
  it.each(CROSS_PACKAGE_INPUTS)("hashes %s as an input", (relativePath) => {
    const { baseline, mutated } = probeAgainstBaseline(join(ROOT, relativePath));
    expect(mutated).not.toBe(baseline);
  });
});
