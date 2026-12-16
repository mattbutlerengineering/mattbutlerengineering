import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { globSync } from "node:fs";
import { join } from "node:path";

/**
 * Guards the pattern fixed in apps/rialto-web/e2e/hover-card-nav-click.spec.ts
 * (mbe-hourly-fix, dev-speed lens): `await page.waitForTimeout(N)` sandwiched
 * between two textually identical `expect(...).toHaveAttribute(...)` lines on
 * the same locator. The first assertion already proves the state; `expect`
 * auto-retries, so the repeated assertion after the sleep checks nothing new
 * — the sleep is pure dead time (3.5s of a 7s test here), not a flake guard.
 * A real settle-then-check wait asserts something it did NOT already assert
 * (a different attribute, value, or element), so this never fires on one.
 */
function findSpecFiles() {
  return globSync("{apps,services,packages}/*/e2e/**/*.spec.ts", { cwd: process.cwd() });
}

function findRedundantSleepAsserts(source) {
  const lines = source.split("\n");
  const nonBlank = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== "") nonBlank.push({ text: lines[i].trim(), line: i + 1 });
  }
  const hits = [];
  for (let i = 0; i + 2 < nonBlank.length; i++) {
    const [a, b, c] = [nonBlank[i], nonBlank[i + 1], nonBlank[i + 2]];
    const isAssert = (s) => /^await expect\(.+\)\.toHaveAttribute\(.+\);$/.test(s);
    const isSleep = /^await page\.waitForTimeout\(\d+\);$/.test(b.text);
    if (isAssert(a.text) && isSleep && a.text === c.text) {
      hits.push({ line: a.line });
    }
  }
  return hits;
}

describe("e2e specs never sandwich a waitForTimeout between two identical assertions", () => {
  const files = findSpecFiles();

  it("found spec files to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s", (relPath) => {
    const source = readFileSync(join(process.cwd(), relPath), "utf8");
    const hits = findRedundantSleepAsserts(source);
    expect(
      hits,
      `redundant sleep between identical asserts at line(s) ${hits.map((h) => h.line).join(", ")}`
    ).toEqual([]);
  });
});
