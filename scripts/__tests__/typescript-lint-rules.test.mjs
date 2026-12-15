// #12074 / ADR-067: type-aware promise rules are errors in the base ESLint
// preset. Existing violations live in per-package eslint-suppressions.json
// (bulk suppressions, counts only shrink); a new violation fails lint.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "../../packages/config/eslint/base.js";
import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";
import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const severity = (value) => {
  const level = Array.isArray(value) ? value[0] : value;
  return { 0: "off", 1: "warn", 2: "error" }[level] ?? level;
};

const PROMISE_RULES = [
  "@typescript-eslint/no-floating-promises",
  "@typescript-eslint/no-misused-promises",
];

// Config objects that apply to production source files (`**/src/**/*.ts`).
const srcBlocks = config.filter((c) => c.files?.includes("**/src/**/*.ts"));
const effectiveRules = srcBlocks.reduce((acc, c) => ({ ...acc, ...(c.rules ?? {}) }), {});

describe("type-aware promise rule levels (ADR-067)", () => {
  it.each(PROMISE_RULES)("%s is an error for src files", (rule) => {
    expect(severity(effectiveRules[rule])).toBe("error");
  });

  it("src files are parsed with the project service", () => {
    const parsed = srcBlocks.some((c) => c.languageOptions?.parserOptions?.projectService);
    expect(parsed).toBe(true);
  });

  it("the config links ADR-067", () => {
    const src = readFileSync(
      join(import.meta.dirname, "../../packages/config/eslint/base.js"),
      "utf8"
    );
    expect(src).toContain("ADR-067");
  });
});

describe("a new floating promise fails lint in a real package", () => {
  const cwd = join(import.meta.dirname, "../../packages/availability");
  const rel = "src/__promise-rule-fixture__.ts";
  const flaggedLine = "Promise.resolve(1);";
  const source = (count) => `export function fixture() {\n${`  ${flaggedLine}\n`.repeat(count)}}\n`;
  const run = (suppressions) =>
    spawnSync(
      resolveWorkspaceBin("eslint", cwd),
      [rel, "--suppressions-location", suppressions, "-f", "json"],
      { cwd, encoding: "utf8" }
    );
  const errorCount = (suppressions) =>
    JSON.parse(run(suppressions).stdout)[0].messages.filter(
      (m) => m.ruleId === "@typescript-eslint/no-floating-promises" && m.severity === 2
    ).length;

  // Under the turbo probe lock for the whole window the fixture exists: `rel`
  // lives in a real package's tracked `src/`, and turbo folds a dependency's
  // task hash into its dependents, so this write moves `@mbe/agent-service#test`,
  // `@mbe/hospitality#test` and `@mbe/reservations-service#test` too (measured
  // 2026-12-15). A docs-hash probe in `turbo-task-inputs.test.mjs` that reads
  // its baseline and its mutated hash under its OWN lock then sees a move it
  // did not cause and fails an invariant that is perfectly intact (#12229).
  it("flags a floating promise at a fresh path, and beyond the recorded count in a suppressed file", () => {
    const dir = mkdtempSync(join(tmpdir(), "promise-rule-"));
    const file = join(cwd, rel);
    const suppressions = join(dir, "eslint-suppressions.json");
    withTurboProbeLock(() => {
      try {
        writeFileSync(file, source(1));
        writeFileSync(suppressions, "{}");
        expect(errorCount(suppressions)).toBe(1);

        writeFileSync(
          suppressions,
          JSON.stringify({ [rel]: { "@typescript-eslint/no-floating-promises": { count: 1 } } })
        );
        expect(errorCount(suppressions)).toBe(0);

        writeFileSync(file, source(2));
        // ESLint reports every violation of the rule once the count is exceeded.
        expect(errorCount(suppressions)).toBeGreaterThan(0);
      } finally {
        rmSync(file, { force: true });
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }, 120000);
});
