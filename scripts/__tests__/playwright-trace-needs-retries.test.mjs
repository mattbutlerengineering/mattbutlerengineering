import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * `trace: "on-first-retry"` records only when a test is retried. Every Playwright config here
 * burned its retries down to 0 (ADR-061), so that setting silently records nothing: a failed CI
 * run left only `error-context.md` and no `trace.zip` (#12341). A config with `retries: 0`
 * that wants a trace needs `retain-on-failure`.
 */
describe("Playwright trace mode", () => {
  const configs = execFileSync("git", ["ls-files", "--", "*playwright*.config.ts"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);

  it("finds the Playwright configs", () => {
    expect(configs.length).toBeGreaterThan(5);
  });

  it("never pairs retries: 0 with trace: on-first-retry", () => {
    const offenders = configs.filter((file) => {
      const source = readFileSync(join(ROOT, file), "utf8");
      return /^\s*retries:\s*0\b/m.test(source) && /trace:\s*["']on-first-retry["']/.test(source);
    });
    expect(offenders).toEqual([]);
  });
});
