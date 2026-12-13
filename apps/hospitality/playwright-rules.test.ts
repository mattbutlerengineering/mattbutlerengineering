// #11913: Playwright best practices, enforced rather than remembered.
//
// Lints a fixture string as if it were an e2e spec, using the app's real
// eslint.config.js, so removing a rule or scoping it away from `e2e/**` fails
// here. Existing violations are recorded in `eslint-suppressions.json` (ESLint
// bulk suppressions: per-file, per-rule counts that may only shrink), which a
// fixture at a fresh path never matches, so any NEW violation still errors.
import { ESLint } from "eslint";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import config from "./playwright.config.js";

// Type-aware rules need the file inside the tsconfig.e2e.json program, so the
// fixture is written to disk (a name Playwright does not collect) and removed.
// Each call uses a NEW path: typescript-eslint caches its program per process,
// and rewriting one path with different text left the cached program stale, so
// the type checker crashed in CI (#11938).
let fixtureCount = 0;

async function ruleIds(source: string): Promise<string[]> {
  fixtureCount += 1;
  const fixturePath = join(import.meta.dirname, `e2e/__rule-fixture-${fixtureCount}__.ts`);
  writeFileSync(fixturePath, source);
  try {
    const eslint = new ESLint({ cwd: import.meta.dirname });
    const [result] = await eslint.lintText(source, { filePath: fixturePath });
    return (result?.messages ?? [])
      .map((m) => m.ruleId ?? `parse-error: ${m.message}`)
      .filter((id) => id !== "@typescript-eslint/no-unused-vars");
  } finally {
    rmSync(fixturePath, { force: true });
  }
}

const HEADER = `import { test, expect } from "@playwright/test";\n`;
const wrap = (body: string) => `${HEADER}test("x", async ({ page }) => {\n${body}\n});\n`;

describe("playwright config", () => {
  it("records a trace on the first retry", () => {
    expect(config.use?.trace).toBe("on-first-retry");
  });
});

describe("e2e lint rules reject new violations", () => {
  it("fixed sleeps", async () => {
    expect(await ruleIds(wrap(`await page.waitForTimeout(500);`))).toContain(
      "playwright/no-wait-for-timeout"
    );
  });

  it("CSS locators", async () => {
    expect(await ruleIds(wrap(`await expect(page.locator(".card")).toBeVisible();`))).toContain(
      "playwright/no-raw-locators"
    );
  });

  it("missing await on a Playwright call", async () => {
    expect(await ruleIds(wrap(`page.getByRole("button").click();`))).toContain(
      "@typescript-eslint/no-floating-promises"
    );
  });

  it("focused tests", async () => {
    const src = `${HEADER}test.only("x", async () => {});\n`;
    expect(await ruleIds(src)).toContain("playwright/no-focused-test");
  });

  it("accepts a clean spec", async () => {
    const clean = wrap(`await expect(page.getByRole("button", { name: "Save" })).toBeVisible();`);
    expect(await ruleIds(clean)).toEqual([]);
  });
});
