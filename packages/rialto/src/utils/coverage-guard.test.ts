import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Utils modules that shipped without a dedicated test file before this guard was
 * added. New files are not exempt — add a sibling `.test.ts` instead of growing
 * this list (#file-validation-coverage).
 */
const BASELINE_UNTESTED = new Set(["focus-after-removal.ts"]);

describe("src/utils coverage guard", () => {
  it("every utils module has a sibling test file", () => {
    const utilsDir = dirname(fileURLToPath(import.meta.url));
    const entries = readdirSync(utilsDir);
    const sourceFiles = entries.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const testFiles = new Set(entries.filter((f) => f.endsWith(".test.ts")));

    const missing = sourceFiles.filter(
      (f) => !BASELINE_UNTESTED.has(f) && !testFiles.has(f.replace(/\.ts$/, ".test.ts"))
    );

    expect(
      missing,
      `utils modules missing a sibling test file: ${missing.join(", ")}`
    ).toHaveLength(0);
  });
});
