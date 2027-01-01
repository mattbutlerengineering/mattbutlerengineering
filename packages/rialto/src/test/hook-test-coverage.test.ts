// @vitest-environment node
/**
 * Hook Test Coverage Guard
 *
 * A component's test is enforced by convention (packages/rialto/CLAUDE.md:
 * one folder per component, `.test.tsx` included) and the coverage-guard
 * test in `src/test/accessibility/focus-management.accessibility.test.tsx`.
 * Nothing played that role for `src/hooks/`: a hook can carry branching
 * a11y/RTL/focus logic and ship with zero tests of its own, silently, even
 * when its consumers' tests never happen to exercise that branch either
 * (useFloatingPortal.ts shipped exactly this way — its two consumers,
 * Combobox and Autocomplete, never assert on its output).
 *
 * This fails when a hook source file in `src/hooks/` has no sibling test
 * file sharing its base name.
 */
import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../hooks");

function baseName(fileName: string): string {
  return fileName.replace(/\.tsx?$/, "");
}

describe("rialto hook test coverage", () => {
  it("every hook in src/hooks has at least one sibling test file", () => {
    const files = readdirSync(HOOKS_DIR);

    const sources = files
      .filter((name) => (name.endsWith(".ts") || name.endsWith(".tsx")) && !name.includes(".test."))
      .filter((name) => name !== "index.ts");

    const testedBases = new Set(
      files
        .filter((name) => name.includes(".test."))
        .map((name) => baseName(name.split(".test.")[0] ?? name))
    );

    const missing = sources.filter((name) => !testedBases.has(baseName(name)));

    expect(
      missing,
      `Hooks with no sibling test file in src/hooks: ${missing.join(", ")}`
    ).toHaveLength(0);
  });
});
