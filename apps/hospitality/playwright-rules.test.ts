// #11913: Playwright best practices, enforced rather than remembered.
//
// Lints a fixture string as if it were an e2e spec, using the app's real
// eslint.config.js, so removing a rule or scoping it away from `e2e/**` fails
// here. Existing violations are recorded in `eslint-suppressions.json` (ESLint
// bulk suppressions: per-file, per-rule counts that may only shrink), which a
// fixture at a fresh path never matches, so any NEW violation still errors.
import { ESLint } from "eslint";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import config from "./playwright.config.js";

// Type-aware rules need the path inside the tsconfig.e2e.json program, and
// typescript-eslint caches that file list, so files created at test time are
// not found in CI. The committed placeholder gives a real path; each test
// supplies its own text for it in memory.
const FIXTURE_PATH = join(import.meta.dirname, "e2e/__rule-fixture__.ts");

// With CI=true typescript-estree infers a "single run": it builds the program
// from the file on disk (the empty placeholder) once and caches it, so the
// in-memory text no longer matches the program and the type checker crashes
// or reports nothing. Opt out so the supplied text is what gets checked.
// Reuse one ESLint instance across all cases so config loading and the
// tsconfig.e2e.json program are initialized once instead of per call.
const eslint = new ESLint({
  cwd: import.meta.dirname,
  overrideConfig: {
    languageOptions: { parserOptions: { disallowAutomaticSingleRunInference: true } },
  },
});

async function ruleIds(source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: FIXTURE_PATH });
  return (result?.messages ?? [])
    .map((m) => m.ruleId ?? `parse-error: ${m.message}`)
    .filter((id) => id !== "@typescript-eslint/no-unused-vars");
}

const HEADER = `import { test, expect } from "@playwright/test";\n`;
const wrap = (body: string) => `${HEADER}test("x", async ({ page }) => {\n${body}\n});\n`;

describe("playwright config", () => {
  // Retries are 0, so `on-first-retry` would never record (#12341).
  it("keeps a trace for a failed test", () => {
    expect(config.use?.trace).toBe("retain-on-failure");
  });
});

// A vitest-only file under e2e/ that Playwright's default testMatch also collects crashes every
// `playwright test --list` caller (the `rest` leg's @mbe/scripts test task loads it, vitest's
// `describe` throws "Cannot read properties of undefined (reading 'config')") (#12452).
describe("vitest-only e2e files stay out of Playwright", () => {
  const vitestSource = readFileSync(join(import.meta.dirname, "vitest.config.ts"), "utf8");
  const named = [...vitestSource.matchAll(/"e2e\/([\w-]+\.test\.ts)"/g)].map((m) => m[1]!);
  const ignored = (config.testIgnore ?? []) as string[];

  it("finds the file-level e2e entries in vitest.config.ts", () => {
    expect(named.length).toBeGreaterThan(0);
  });

  it.each(named)("testIgnore names e2e/%s", (file) => {
    expect(ignored).toContain(`**/${file}`);
  });
});

describe("e2e lint rules reject new violations", () => {
  // #12647: the first type-aware lint builds the whole tsconfig.e2e.json program (~4s idle, far
  // more under CI load with shared workers). Pay it here, under a hook timeout sized for it,
  // so no individual assertion carries the cold start.
  beforeAll(async () => {
    await ruleIds(wrap(`await expect(page.getByRole("button")).toBeVisible();`));
  }, 120_000);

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

  // #12725/#12774: shipped, then had to be re-fixed, because "paragraph" has
  // no accessible name for { name } to filter on.
  it("getByRole on a nameless role filtered by name", async () => {
    expect(await ruleIds(wrap(`page.getByRole("paragraph", { name: "Cancelled" });`))).toContain(
      "mbe-local/no-nameless-role-filter"
    );
  });

  it("accepts filtering a nameless role by text instead", async () => {
    expect(
      await ruleIds(wrap(`page.getByRole("paragraph").filter({ hasText: "Cancelled" });`))
    ).toEqual([]);
  });
});

// #12487: a DOM `label.click()` inside `evaluate` skips Playwright's actionability checks, the same
// bypass as `force: true`. Choice helpers must click through a locator.
describe("choose-radio helpers", () => {
  it("click through a locator, never a synthetic DOM click", () => {
    const source = readFileSync(join(import.meta.dirname, "e2e/helpers/choose-radio.ts"), "utf8");
    expect(source).not.toMatch(/\.evaluate\(/);
    expect(source).not.toMatch(/force:\s*true/);
  });
});
