import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const APP = "apps/marketing";
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");

function buildHash() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  const out = execFileSync(
    TURBO_BIN,
    ["run", "build", "--filter=@mbe/marketing", "--dry-run=json"],
    { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  return JSON.parse(out).tasks.find((t) => t.taskId === "@mbe/marketing#build").hash;
}

/** Hash with `rel` holding each of `contents` (null = absent), then restore it. */
function hashesFor(rel, contents) {
  const target = join(ROOT, rel);
  return withTurboProbeLock(() => {
    const original = existsSync(target) ? readFileSync(target) : null;
    const put = (content) => {
      if (content === null) return rmSync(target, { force: true });
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    };
    try {
      return contents.map((content) => {
        put(content);
        return buildHash();
      });
    } finally {
      put(original);
    }
  });
}

describe("@mbe/marketing#build turbo inputs (#13843)", () => {
  it(
    "moves when the deploy-written repo stats change, so a same-SHA redeploy cannot replay old ones",
    { timeout: 120_000 },
    () => {
      const [absent, first, second] = hashesFor(`${APP}/src/data/generated/repo-stats.json`, [
        null,
        '{"mergedPrs":1}\n',
        '{"mergedPrs":2}\n',
      ]);
      expect(first).not.toBe(absent);
      expect(second).not.toBe(first);
    }
  );

  it("moves when a frozen visual fixture changes", { timeout: 120_000 }, () => {
    const [absent, present] = hashesFor(
      `${APP}/e2e/fixtures/visual/turbo-probe-${process.pid}.json`,
      [null, "{}\n"]
    );
    expect(present).not.toBe(absent);
  });

  it.each([
    `e2e/turbo-probe-${process.pid}.spec.ts`,
    `e2e/turbo-probe-${process.pid}.css`,
    `e2e/fixtures/turbo-probe-${process.pid}.json`,
  ])("ignores %s, which no build reads", { timeout: 120_000 }, (file) => {
    const [absent, present] = hashesFor(`${APP}/${file}`, [null, "{}\n"]);
    expect(present).toBe(absent);
  });

  // The package list replaces the root's instead of extending it (a root
  // exclusion cannot be re-included), so a new root input has to be copied over.
  it("keeps every root build input except the blanket e2e exclusion", () => {
    const inputs = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8")).tasks.build.inputs;
    const own = inputs(`${APP}/turbo.json`);
    expect(inputs("turbo.json").filter((input) => !own.includes(input))).toEqual(["!e2e/**"]);
  });
});
