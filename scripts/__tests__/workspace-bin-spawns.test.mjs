import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

/**
 * No probe in this suite may reach a workspace CLI through `pnpm exec`.
 *
 * `pnpm exec <tool>` boots the pnpm CLI — a whole second Node process — only
 * to walk up to the nearest `node_modules/.bin` and re-exec the tool from
 * there. Measured on this checkout (2026-12-15, mbe-dev-speed):
 * `pnpm exec eslint …` 1404ms against 796ms for the same eslint run directly,
 * and `pnpm exec playwright test --list …` 1850ms against 1270ms — about
 * 0.6s of pure wrapper per spawn, with byte-identical output. The suite paid
 * it 17 times, inside `Test (Node 22, rest)`'s only cache-missing task.
 *
 * `resolveWorkspaceBin` does that same upward walk in-process, so the spawn
 * keeps `pnpm exec`'s resolution semantics without its boot.
 */
const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TESTS_DIR, "..", "..");

/**
 * A spawn of the real `pnpm` with `exec`, in argv form.
 *
 * Keyed on the spawn call, not on the argv, because a call site may build its
 * argument list in a variable. Still narrow enough to be exact:
 * `release-version.test.mjs` writes a `pnpm` *stub* into
 * a sandbox PATH and must keep doing so, and `ensure-workspace-build.test.mjs`
 * asserts on a mocked `run("pnpm", …)` that never spawns. Neither is a real
 * `pnpm exec`, and neither matches this.
 */
const PNPM_EXEC_SPAWN =
  /(?:execFileSync|execFileAsync|execSync|spawnSync|spawn|execFile)\(\s*"pnpm"\s*,/;

const testFiles = readdirSync(TESTS_DIR)
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => ({ name, source: readFileSync(join(TESTS_DIR, name), "utf8") }));

describe("workspace CLI probes skip the pnpm exec wrapper", () => {
  it("finds the suite's own test files (the probe itself works)", () => {
    expect(testFiles.length).toBeGreaterThan(100);
  });

  it("no test spawns a workspace CLI through `pnpm exec`", () => {
    const offenders = testFiles
      .filter(({ source }) => PNPM_EXEC_SPAWN.test(source))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });
});

describe("resolveWorkspaceBin", () => {
  it("resolves a root-hoisted CLI from a nested package, as `pnpm exec` would", () => {
    const bin = resolveWorkspaceBin("eslint", join(ROOT, "packages/availability"));
    expect(bin).toBe(join(ROOT, "node_modules/.bin/eslint"));
    expect(existsSync(bin)).toBe(true);
  });

  it("prefers a nearer node_modules/.bin over the root one", () => {
    // `packages/availability` has its own `.bin/vitest`; the root has one too.
    const bin = resolveWorkspaceBin("vitest", join(ROOT, "packages/availability"));
    expect(bin).toBe(join(ROOT, "packages/availability/node_modules/.bin/vitest"));
  });

  it("throws naming the tool and the directory when nothing provides it", () => {
    expect(() => resolveWorkspaceBin("no-such-cli", join(ROOT, "packages/availability"))).toThrow(
      /no-such-cli.*packages\/availability/s
    );
  });
});
