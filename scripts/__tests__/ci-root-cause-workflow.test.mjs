/** Pins `.github/workflows/ci-root-cause.yml` to what ADR-082 needs from it. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = () => readFileSync(resolve(ROOT, ".github/workflows/ci-root-cause.yml"), "utf8");

describe("ci-root-cause.yml wiring", () => {
  it("re-runs when the body or labels change", () => {
    for (const type of ["opened", "synchronize", "reopened", "edited", "labeled", "unlabeled"]) {
      expect(read()).toMatch(new RegExp(`types: \\[[^\\]]*\\b${type}\\b`));
    }
  });

  it("runs the checker and never writes", () => {
    expect(read()).toContain('node scripts/check-ci-root-cause.mjs --pr "$PR_NUMBER"');
    expect(read()).not.toMatch(/:\s*write\b/);
  });
});
